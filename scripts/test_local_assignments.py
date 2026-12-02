"""Run a synthetic assessment lifecycle against the disposable local Supabase stack."""
import json
import asyncio
import logging
import os
import subprocess
from time import perf_counter
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
from fastapi.testclient import TestClient

from ai_service.app.config import Settings
from ai_service.app.assignment_evidence import AssignmentEvidenceRepository
from ai_service.app.assignment_repository import AssignmentRepository
from ai_service.app.agents.learning import StudentModelingAgent
from ai_service.app.student_profile_repository import StudentProfileRepository
from ai_service.app.learning_analysis import LearningAnalysis
from ai_service.app.main import create_app
from ai_service.app.providers.base import Generation

logging.getLogger("httpx").setLevel(logging.WARNING)


def local_configuration():
    workdir = os.environ.get("PILOT_TEST_SUPABASE_WORKDIR")
    args = ["supabase", "status", "-o", "json"]
    if workdir:
        args.extend(["--workdir", workdir])
    result = subprocess.run(args, capture_output=True, text=True, check=True)
    values = json.loads(result.stdout)
    url = values["API_URL"]
    endpoint = urlsplit(url)
    if endpoint.hostname not in {"127.0.0.1", "localhost", "::1"} or (
        not workdir and endpoint.port != 54321
    ):
        raise RuntimeError("The smoke test requires the loopback Supabase API.")
    return url, values["ANON_KEY"], values["SERVICE_ROLE_KEY"]


def sql(source):
    container = os.environ.get("PILOT_TEST_DB_CONTAINER", "supabase_db_student-agent-ai-local")
    completed = subprocess.run(
        ["docker", "exec", "-i", container,
         "psql", "-XAtq", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        input=source, text=True, encoding="utf-8", capture_output=True,
    )
    if completed.returncode:
        raise RuntimeError("The local fixture SQL failed: " + completed.stderr.strip())
    return completed.stdout.strip()


class SyntheticQuestionProvider:
    name = "groq"

    async def generate(self, *_args):
        return Generation(json.dumps({"questions": [{
            "question": "Which construct repeats a block?", "options": ["Loop", "Return", "Break", "Import"],
            "correctOptionId": "A", "explanation": "A loop repeats a block.", "topicId": "loops",
            "difficulty": "Easy", "evidenceRefs": ["curriculum:loops"],
        }]}), 1, 1, "synthetic-fixture")


def main():
    base, anon, service = local_configuration()
    service_headers = {"apikey": service, "Authorization": "Bearer " + service}
    course, subject, assignment = (str(uuid4()) for _ in range(3))
    actors = []
    with httpx.Client(base_url=base, timeout=10) as transport:
        try:
            tokens = []
            for _ in range(2):
                email = f"phase3-{uuid4().hex}@example.test"
                password = uuid4().hex
                created = transport.post(
                    "/auth/v1/admin/users", headers=service_headers,
                    json={"email": email, "password": password, "email_confirm": True},
                )
                assert created.is_success, ("create local user", created.status_code)
                actors.append(str(UUID(created.json()["id"])))
                session = transport.post(
                    "/auth/v1/token?grant_type=password", headers={"apikey": anon},
                    json={"email": email, "password": password},
                )
                assert session.is_success, ("local sign-in", session.status_code)
                tokens.append(session.json()["access_token"])
            student, other = actors
            sql(f"""
                update public.profiles set is_approved=true where id in ('{student}','{other}');
                insert into public.subjects(id,code,title) values ('{subject}','PH3','Synthetic computing');
                insert into public.courses(id,subject_id,code,title,topics)
                  values ('{course}','{subject}','PH3','Synthetic course','[{{"id":"loops","title":"Loops"}}]');
                insert into public.enrollments(student_id,course_id,status)
                  values ('{student}','{course}','active'), ('{other}','{course}','active');
                insert into public.student_agent_records(legacy_id,owner_id,course_id,record_type,payload)
                  values ('{assignment}','{student}','{course}','practice_assessments',
                    '{{"questions":[{{"answer_index":1}}]}}');
            """)
            settings = Settings(
                _env_file=None, supabase_url=base, supabase_publishable_key=anon,
                SUPABASE_SECRET_KEY=service, embedding_enabled=False, secure_assignments_enabled=True,
            )
            student_headers = {"Authorization": "Bearer " + tokens[0]}
            other_headers = {"Authorization": "Bearer " + tokens[1]}
            direct_headers = {"apikey": anon, **student_headers}
            for response in (
                transport.get("/rest/v1/student_agent_records?select=payload", headers=direct_headers),
                transport.patch(f"/rest/v1/student_agent_records?legacy_id=eq.{assignment}", headers=direct_headers,
                                json={"payload": {}}),
                transport.post("/rest/v1/rpc/secure_assignment", headers=direct_headers,
                               json={"actor": student, "action": "list"}),
                transport.post("/rest/v1/rpc/assignment_learning_evidence", headers=direct_headers,
                               json={"actor": student, "action": "eligible"}),
                transport.post("/rest/v1/rpc/student_assignment_model", headers=direct_headers,
                               json={"actor": student, "operation": "save", "calculation_key": "untrusted"}),
                transport.post("/rest/v1/rpc/learning_analysis_run", headers=direct_headers,
                               json={"actor": student, "operation": "claim", "calculation_key": "untrusted",
                                     "revision_id": "untrusted"}),
                transport.post("/rest/v1/rpc/secure_assignment_history", headers=direct_headers,
                               json={"actor": student, "before_number": None, "page_size": 25,
                                     "subject_id": None, "evidence_status": None}),
                transport.post("/rest/v1/rpc/record_concept_mastery_evidence", headers=direct_headers,
                               json={"target_course_id": course, "target_concept_id": "loops",
                                     "target_concept_title": "Loops", "answer_correct": True,
                                     "target_source_id": "synthetic"}),
            ):
                assert response.status_code in {401, 403, 404}, (
                    "direct PostgREST denial", response.request.url.path, response.status_code, response.json().get("code"),
                )

            prefix = "/api/v1/agents/assignments"
            learning = "/api/v1/agents/learning-analysis"
            detail = f"{prefix}/{assignment}"
            with TestClient(create_app(settings, provider_override=SyntheticQuestionProvider())) as client:
                catalog = client.get(prefix + "/catalog", headers=student_headers)
                assert catalog.status_code == 200 and any(item["courseId"] == course for item in catalog.json())
                created = client.post(prefix, headers=student_headers, json={
                    "requestId": assignment, "courseId": course, "topicIds": ["loops"],
                    "difficulty": "Easy", "questionCount": 1,
                })
                assert created.status_code == 201, ("generate", created.status_code, created.json())
                question = created.json()["questions"][0]
                assert {"correctOptionId", "explanation"}.isdisjoint(question)
                assert client.get(detail, headers=other_headers).status_code == 403
                assert client.post(detail + "/ack", headers=student_headers).status_code == 409
                draft = client.put(detail + "/draft", headers=student_headers,
                                   json={"revision": 0, "responses": {question["id"]: "A"}})
                assert draft.status_code == 200 and draft.json()["status"] == "IN_PROGRESS"
                result = client.post(detail + "/submit", headers=student_headers,
                                     json={"revision": 1, "responses": {question["id"]: "A"}})
                assert result.status_code == 200, ("submit", result.status_code, result.json())
                assert result.json()["analysisStatus"] == "NOT_ELIGIBLE"
                assert result.json()["result"]["accuracy"] == 100
                assert client.get(f"{learning}/{assignment}", headers=student_headers).status_code == 403
                acknowledged = client.post(detail + "/ack", headers=student_headers)
                assert acknowledged.status_code == 200 and acknowledged.json()["analysisStatus"] == "PENDING"
                replay = client.post(detail + "/ack", headers=student_headers).json()
                assert replay["displayedAt"] == acknowledged.json()["displayedAt"]
                assert replay["result"] == acknowledged.json()["result"]
                assert replay["analysisStatus"] == "COMPLETED"
                assert client.get(prefix, headers=other_headers).json() == []
                auto_profile = asyncio.run(StudentProfileRepository(settings, student).snapshot())
                assert auto_profile["status"] == "COMPLETED"
                assert auto_profile["profile"]["performance"]["evidenceCount"] == 1
                overview = client.get(learning, headers=student_headers)
                assert overview.status_code == 200 and overview.json()["status"] == "COMPLETED"
                stages = overview.json()["stages"]
                assert len(stages) == 6 and all(stage["status"] == "COMPLETED" for stage in stages.values())
                assert overview.json()["assignments"][0]["number"] == 1
                started = perf_counter()
                history_page = client.get(learning + "/history", headers=student_headers, params={
                    "limit": 1, "subject": subject, "status": "COMPLETED",
                })
                print(f"Authenticated FastAPI history read: {(perf_counter() - started) * 1000:.1f} ms")
                assert history_page.status_code == 200
                assert [item["id"] for item in history_page.json()["items"]] == [assignment]
                assert history_page.json()["nextBefore"] is None
                assert client.get(learning + "/history", headers=other_headers).json()["items"] == []
                compact = client.get(learning, headers=student_headers, params={"compact": "true"}).json()
                assert compact["status"] == "COMPLETED" and compact["performance"]["accuracy"] == 100
                assert client.get(learning, headers=other_headers).json()["status"] == "NOT_ELIGIBLE"
                assert client.get(f"{learning}/{assignment}", headers=other_headers).status_code == 403
                coordinator = client.post("/api/v1/agents/execute", headers=student_headers,
                                          json={"task_type": "student_modeling"})
                assert coordinator.status_code == 200, ("student modeling", coordinator.status_code)
                assert coordinator.json()["data"]["assignmentProfile"]["performance"]["accuracy"] == 100

                second = uuid4()
                generated = client.post(prefix, headers=student_headers, json={
                    "requestId": str(second), "courseId": course, "topicIds": ["loops"],
                    "difficulty": "Easy", "questionCount": 1,
                })
                assert generated.status_code == 201, ("second assignment", generated.status_code)
                submitted = client.post(f"{prefix}/{second}/submit", headers=student_headers,
                                        json={"revision": 0, "responses": {}})
                assert submitted.status_code == 200

                async def verify_recovery():
                    # Bypass the browser acknowledgement handler to exercise two independent workers.
                    await AssignmentRepository(settings, tokens[0], student).detail(second, "ack")
                    first = AssignmentEvidenceRepository(settings, UUID(student))
                    competing = AssignmentEvidenceRepository(settings, UUID(student))
                    states = await asyncio.gather(first.process(second), competing.process(second))
                    assert set(states) <= {"PROCESSING", "COMPLETED"}
                    rows = await first.get_assignment_evidence(second)
                    assert len(rows) == 1 and rows[0].student_response is None
                    assert rows[0].correct is False and rows[0].obtained_marks == 0
                    assert len(await first.get_topic_evidence(UUID(subject), "loops")) == 2
                    assert len(await first.list_eligible_assignments()) == 2
                    model = StudentModelingAgent.for_assignment_actor(settings, student)
                    competitor = StudentModelingAgent.for_assignment_actor(settings, student)
                    profiles = await asyncio.gather(model.assignment_profile(), competitor.assignment_profile())
                    assert profiles[0] == profiles[1]
                    assert profiles[0]["performance"]["completedAssignments"] == 2
                    assert profiles[0]["performance"]["evidenceCount"] == 2
                    assert (await model.assignment_performance(second))["performance"]["unanswered"] == 1
                    stranger = StudentModelingAgent.for_assignment_actor(settings, other)
                    assert (await stranger.assignment_profile())["performance"]["evidenceCount"] == 0
                    analysis = LearningAnalysis(settings, student)
                    assert (await analysis.overview())["status"] == "PENDING"
                    runs = await asyncio.gather(analysis.process(), LearningAnalysis(settings, student).process())
                    assert "COMPLETED" in runs and set(runs) <= {"PROCESSING", "COMPLETED"}
                    assert (await analysis.individual(second))["performance"]["totalQuestions"] == 1

                asyncio.run(verify_recovery())
                assert client.get(detail, headers=student_headers).json()["result"] == result.json()["result"]

                previous = 2
                for count in (100, 500, 1000):
                    sql(f"""
                      insert into public.student_agent_records(legacy_id,owner_id,course_id,record_type,payload)
                      select gen_random_uuid()::text,r.owner_id,r.course_id,r.record_type,
                        jsonb_set(r.payload,'{{number}}',to_jsonb(n))
                      from public.student_agent_records r cross join generate_series({previous + 1},{count}) n
                      where r.owner_id='{student}' and r.legacy_id='{assignment}'
                        and r.record_type='secure_assignments';
                    """)
                    previous = count
                    started = perf_counter()
                    page = client.get(learning + "/history", headers=student_headers, params={"limit": 25})
                    assert page.status_code == 200
                    elapsed_ms = (perf_counter() - started) * 1000
                    assert [item["number"] for item in page.json()["items"]] == list(range(count, count - 25, -1))
                    assert page.json()["nextBefore"] == count - 24
                    print(f"Authenticated FastAPI history at {count} assignments: {elapsed_ms:.1f} ms per first page")
            print("Local Auth, PostgREST denials, assignment lifecycle and concurrent evidence and profile updates passed.")
        finally:
            for actor in actors:
                transport.delete(f"/auth/v1/admin/users/{actor}", headers=service_headers)
            sql(f"delete from public.courses where id='{course}'; delete from public.subjects where id='{subject}';")


if __name__ == "__main__":
    main()

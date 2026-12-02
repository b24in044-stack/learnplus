import json
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from ai_service.app.agent_registry import AGENT_REGISTRY
from ai_service.app.agents.learning import AssessmentAgent
from ai_service.app.assignment_contracts import AssignmentDetail, AssignmentGenerateRequest, AssignmentSubject
from ai_service.app.auth import AuthenticatedUser
from ai_service.app.config import Settings
from ai_service.app.errors import ForbiddenError, ProviderError, ServiceUnavailableError
from ai_service.app.main import create_app
from ai_service.app.providers.base import Generation

COURSE = uuid4()
SUBJECT = uuid4()
STUDENT = uuid4()
QUESTION = uuid4()
ATTEMPT = uuid4()

SUBJECT_DATA = {
    "courseId": COURSE, "subjectId": SUBJECT, "subject": "Computing", "courseTitle": "Computer Science",
    "topics": [{"id": "loops", "title": "Loops"}],
}
QUESTION_DATA = {
    "question": "Which construct repeats a block?", "options": ["Loop", "Return", "Break", "Import"],
    "correctOptionId": "A", "explanation": "A loop repeats a block.", "topicId": "loops",
    "difficulty": "Easy", "evidenceRefs": ["curriculum:loops"],
}


class Provider:
    name = "groq"

    def __init__(self, questions):
        self.questions = questions
        self.calls = 0

    async def generate(self, _messages, _max_tokens):
        self.calls += 1
        return Generation(json.dumps({"questions": self.questions}), 1, 1, "test-model")


class LearnerRepository:
    async def get_student_data(self, course_id):
        if course_id != str(COURSE):
            raise ForbiddenError("Unknown enrollment")
        return {"progress": []}


def config(**overrides):
    values = {"supabase_url": "http://127.0.0.1:54321", "embedding_enabled": False}
    return Settings(_env_file=None, **(values | overrides))


def request(count=1):
    return AssignmentGenerateRequest(requestId=ATTEMPT, courseId=COURSE, difficulty="Easy", questionCount=count)


@pytest.mark.asyncio
async def test_assignment_generation_assigns_stable_option_ids_and_validates_context():
    provider = Provider([QUESTION_DATA])
    agent = AssessmentAgent(provider, config(), LearnerRepository(), None)
    assignment = await agent.generate_assignment(request(), AssignmentSubject.model_validate(SUBJECT_DATA), {})
    question = assignment["questions"][0]
    assert UUID(question["id"])
    assert [option["id"] for option in question["options"]] == list("ABCD")
    assert question["subjectId"] == str(SUBJECT)
    assert question["maximumMarks"] == 1
    assert provider.calls == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("questions", [
    [{**QUESTION_DATA, "options": ["a", "b", "c"]}],
    [{**QUESTION_DATA, "correctOptionId": "G"}],
    [{**QUESTION_DATA, "difficulty": "Impossible"}],
    [{**QUESTION_DATA, "topicId": "unavailable"}],
    [{**QUESTION_DATA, "evidenceRefs": ["exam:forged"]}],
    [QUESTION_DATA, QUESTION_DATA],
])
async def test_assignment_rejects_invalid_model_content(questions):
    agent = AssessmentAgent(Provider(questions), config(), LearnerRepository(), None)
    with pytest.raises(ProviderError):
        await agent.generate_assignment(request(len(questions)), AssignmentSubject.model_validate(SUBJECT_DATA), {})


async def authenticate(token, _settings):
    assert token == "Bearer verified-local-token"
    return AuthenticatedUser(STUDENT, "student")


HEADERS = {"Authorization": "Bearer verified-local-token"}


def test_new_assignments_fail_closed_by_default_and_for_hosted_urls():
    for settings in (config(), config(secure_assignments_enabled=True, supabase_url="https://example.supabase.co")):
        client = TestClient(create_app(settings, auth_override=authenticate))
        assert client.get("/api/v1/agents/assignments/catalog", headers=HEADERS).status_code == 503
    assert len(AGENT_REGISTRY) == 9


def test_runtime_disables_legacy_practice_mutations():
    client = TestClient(create_app(config(), auth_override=authenticate))
    response = client.post("/api/v1/agents/assessments", headers=HEADERS, json={
        "course_id": str(COURSE), "topic": "Loops", "question_count": 1,
    })
    assert response.status_code == 503


def test_assignment_api_uses_authenticated_actor_and_recovers_publication(monkeypatch):
    from ai_service.app import assignment_routes

    saved = {}
    provider = Provider([QUESTION_DATA])

    class FixtureRepository:
        def __init__(self, _settings, token, actor):
            assert token == "verified-local-token"
            assert actor == str(STUDENT)

        async def catalog(self):
            return [AssignmentSubject.model_validate(SUBJECT_DATA)]

        async def lookup(self, attempt, course, generation):
            assert (attempt, course) == (ATTEMPT, COURSE)
            return saved.get("detail")

        async def resources(self, _course):
            return {}

        async def detail(self, attempt, action="get", content=None, course=None):
            if attempt != ATTEMPT:
                raise ForbiddenError("Unavailable")
            if action == "create":
                saved["detail"] = AssignmentDetail.model_validate({
                    **content, "id": ATTEMPT, "number": 1, "courseId": course, "questionCount": 1,
                    "createdAt": "2026-11-26T12:00:00Z", "status": "GENERATED", "analysisStatus": "NOT_ELIGIBLE",
                    "responses": {}, "revision": 0,
                })
            if action == "submit":
                saved["detail"].status = "SUBMITTED"
                saved["detail"].responses = {UUID(key): value for key, value in content["responses"].items()}
            if action == "publish":
                raise ServiceUnavailableError("Database unavailable")
            return saved["detail"]

    monkeypatch.setattr(assignment_routes, "AssignmentRepository", FixtureRepository)
    client = TestClient(create_app(
        config(secure_assignments_enabled=True, groq_api_key=SecretStr("test")),
        auth_override=authenticate, provider_override=provider, learning_repository_factory=lambda *_: LearnerRepository(),
    ))
    url = "/api/v1/agents/assignments"
    payload = request().model_dump(mode="json")
    created = client.post(url, headers=HEADERS, json=payload)
    assert created.status_code == 201, created.text
    question = created.json()["questions"][0]
    assert {"correctOptionId", "explanation"}.isdisjoint(question)
    assert client.post(url, headers=HEADERS, json=payload).status_code == 201
    assert provider.calls == 1
    assert client.post(url, headers=HEADERS, json={**payload, "studentId": str(uuid4())}).status_code == 422
    assert client.get(f"{url}/{uuid4()}", headers=HEADERS).status_code == 403
    duplicate = '{"revision":0,"responses":{"%s":"A","%s":"B"}}' % (question["id"], question["id"])
    assert client.put(
        f"{url}/{ATTEMPT}/draft", headers={**HEADERS, "Content-Type": "application/json"}, content=duplicate,
    ).status_code == 422
    submitted = client.post(f"{url}/{ATTEMPT}/submit", headers=HEADERS, json={
        "responses": {question["id"]: "A"}, "revision": 0,
    })
    assert submitted.status_code == 503
    resumed = client.get(f"{url}/{ATTEMPT}", headers=HEADERS)
    assert resumed.json()["status"] == "SUBMITTED"
    assert resumed.json()["result"] is None

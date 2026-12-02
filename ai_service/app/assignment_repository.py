import asyncio
from uuid import UUID

import httpx
from postgrest.exceptions import APIError
from pydantic import TypeAdapter, ValidationError

from ai_service.app.assignment_contracts import AssignmentDetail, AssignmentSubject, AssignmentSummary, CurriculumTopic
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.supabase_client import create_admin_supabase_client, create_user_supabase_client, response_data, response_rows


class AssignmentConflict(Exception):
    pass


class AssignmentRepository:
    def __init__(self, settings, token: str, actor: str):
        self._settings = settings
        self._token = token
        self._actor = actor

    def _rpc(self, action, assignment, course, content):
        try:
            client = create_admin_supabase_client(self._settings)
            return response_data(client.rpc("secure_assignment", {
                "actor": self._actor, "action": action, "assignment": str(assignment) if assignment else None,
                "target_course": str(course) if course else None, "content": content or {},
            }).execute())
        except APIError as error:
            if error.code == "42501":
                raise ForbiddenError("The assignment or course is unavailable to this account.") from error
            if error.code == "22023":
                raise ValueError("The assignment request contains an invalid question, option or configuration.") from error
            if error.code == "P0001":
                raise AssignmentConflict("The assignment state changed. Reload it before retrying.") from error
            raise ServiceUnavailableError("The secure assignment database is unavailable.") from error
        except httpx.HTTPError as error:
            raise ServiceUnavailableError("The secure assignment database is unavailable.") from error

    async def _command(self, action, adapter, assignment=None, course=None, content=None):
        data = await asyncio.to_thread(self._rpc, action, assignment, course, content)
        try:
            return adapter.validate_python(data)
        except ValidationError as error:
            raise ServiceUnavailableError("The assignment database returned an invalid response.") from error

    async def catalog(self):
        subjects = await self._command("catalog", TypeAdapter(list[AssignmentSubject]))
        for subject in subjects:
            known = {topic.id for topic in subject.topics}
            for row in subject.courseTopics[:50]:
                if not isinstance(row, dict):
                    continue
                key = row.get("id")
                title = row.get("title") or row.get("name")
                if isinstance(key, str) and isinstance(title, str) and 0 < len(key.strip()) <= 160 and title.strip():
                    key = key.strip()
                    if key not in known:
                        subject.topics.append(CurriculumTopic(id=key, title=title.strip()[:160]))
                        known.add(key)
        return subjects

    async def history(self):
        return await self._command("list", TypeAdapter(list[AssignmentSummary]))

    async def history_page(self, before, limit, subject, status):
        def fetch():
            client = create_admin_supabase_client(self._settings)
            return response_data(client.rpc("secure_assignment_history", {
                "actor": self._actor, "before_number": before, "page_size": limit,
                "subject_id": str(subject) if subject else None, "evidence_status": status,
            }).execute())

        try:
            records = TypeAdapter(list[AssignmentSummary]).validate_python(await asyncio.to_thread(fetch))
        except APIError as error:
            if error.code == "42501":
                raise ForbiddenError("Assignment history is unavailable to this account.") from error
            raise ServiceUnavailableError("Assignment history is unavailable.") from error
        except (httpx.HTTPError, ValidationError) as error:
            raise ServiceUnavailableError("Assignment history is unavailable.") from error
        return {"items": records[:limit], "nextBefore": records[limit - 1].number if len(records) > limit else None}

    async def detail(self, assignment: UUID, action="get", content=None, course=None):
        return await self._command(action, TypeAdapter(AssignmentDetail), assignment, course, content)

    async def lookup(self, assignment: UUID, course: UUID, generation: dict):
        return await self._command(
            "lookup", TypeAdapter(AssignmentDetail | None), assignment, course, {"generation": generation},
        )

    def _resources(self, course: UUID):
        client = create_user_supabase_client(self._settings, self._token)
        sources = {}
        for table, prefix, fields in (
            ("course_materials", "material", "id,title,description,publication_status"),
            ("examination_papers", "exam", "id,title,publication_status"),
        ):
            try:
                query = (client.table(table).select(fields).eq("course_id", str(course))
                         .eq("publication_status", "published").eq("published", True))
                for row in response_rows(query.limit(6).execute()):
                    sources[f"{prefix}:{row['id']}"] = {
                        "title": str(row["title"])[:180], "description": str(row.get("description") or "")[:350],
                    }
            except (APIError, httpx.HTTPError, ServiceUnavailableError):
                # Optional course catalog metadata. No grounding claim is made when unavailable.
                continue
        return sources

    async def resources(self, course: UUID):
        return await asyncio.to_thread(self._resources, course)

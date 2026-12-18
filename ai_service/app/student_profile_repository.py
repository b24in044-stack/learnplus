import asyncio
from uuid import UUID

import httpx
from postgrest.exceptions import APIError

from ai_service.app.config import Settings
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.student_profile import ProfilePolicy
from ai_service.app.supabase_client import create_admin_supabase_client, response_data


class StudentProfileRepository:
    """Read and publish trusted snapshots. Construct only with an authenticated actor."""

    def __init__(self, settings: Settings, actor: UUID | str):
        self.settings = settings
        self.actor = UUID(str(actor))
        self.policy = ProfilePolicy(
            strong_at=settings.profile_strong_accuracy,
            developing_at=settings.profile_developing_accuracy,
            min_questions=settings.profile_min_questions,
            min_assignments=settings.profile_min_assignments,
            trend_change=settings.profile_trend_change,
        )
        self._calculation_key = "v1:" + self.policy.model_dump_json()

    @property
    def calculation_key(self):
        return self._calculation_key

    def _execute(self, operation, parameters, calculation_key=None):
        try:
            client = create_admin_supabase_client(self.settings)
            data = response_data(client.rpc("student_assignment_model", {
                **parameters, "actor": str(self.actor), "operation": operation,
                "calculation_key": calculation_key or self._calculation_key,
            }).execute())
        except APIError as error:
            if error.code == "42501":
                raise ForbiddenError("The student profile is unavailable to this account.") from error
            raise ServiceUnavailableError("The trusted student profile is unavailable.") from error
        except httpx.HTTPError as error:
            raise ServiceUnavailableError("The trusted student profile is unavailable.") from error
        if not isinstance(data, dict):
            raise ServiceUnavailableError("The student profile repository returned an invalid response.")
        return data

    async def snapshot(self, *, calculation_key=None):
        data = await asyncio.to_thread(self._execute, "snapshot", {}, calculation_key) if calculation_key else (
            await asyncio.to_thread(self._execute, "snapshot", {})
        )
        if (
            not isinstance(data.get("revision"), str)
            or data.get("status") not in ("PENDING", "FAILED", "COMPLETED")
            or (data["status"] == "COMPLETED" and not isinstance(data.get("profile"), dict))
        ):
            raise ServiceUnavailableError("The student profile snapshot is invalid.")
        return data

    async def save(self, revision, profile):
        result = await asyncio.to_thread(
            self._execute, "save", {"expected_revision": revision, "calculated_profile": profile},
        )
        if result.get("status") != "STALE" and (
            result.get("status") != "COMPLETED" or not isinstance(result.get("profile"), dict)
        ):
            raise ServiceUnavailableError("The student profile publication response is invalid.")
        return result

    async def mark_failed(self, revision):
        return await asyncio.to_thread(self._execute, "fail", {"expected_revision": revision})

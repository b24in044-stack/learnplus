import asyncio
import logging
from datetime import datetime
from typing import Literal
from uuid import UUID

import httpx
from postgrest.exceptions import APIError
from pydantic import BaseModel, TypeAdapter, ValidationError

from ai_service.app.assignment_contracts import AnalysisStatus
from ai_service.app.assignment_repository import AssignmentConflict
from ai_service.app.config import Settings
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.supabase_client import create_admin_supabase_client, response_data

logger = logging.getLogger(__name__)


class AssignmentEvidence(BaseModel):
    student_id: UUID
    assignment_id: UUID
    assignment_number: int
    course_id: UUID
    subject_id: UUID
    question_id: UUID
    topic_id: str | None
    difficulty: Literal["Easy", "Medium", "Hard"]
    student_response: Literal["A", "B", "C", "D"] | None
    correct: bool
    obtained_marks: int
    maximum_marks: int
    completed_at: datetime
    source: Literal["ai_generated_practice"]
    provenance: Literal["server_graded_ai_practice_v1"]


class EligibleAssignment(BaseModel):
    assignment_id: UUID
    assignment_number: int
    course_id: UUID
    subject_id: UUID
    analysis_status: AnalysisStatus
    retryable: bool


class AssignmentEvidenceRepository:
    """Server-only repository. Web callers bind the actor from verified authentication."""

    def __init__(self, settings: Settings, actor: UUID):
        self._settings = settings
        self._actor = UUID(str(actor))

    def _rpc(self, action, parameters):
        try:
            client = create_admin_supabase_client(self._settings)
            return response_data(client.rpc("assignment_learning_evidence", {
                **parameters, "actor": str(self._actor), "action": action,
            }).execute())
        except APIError as error:
            if error.code == "42501":
                raise ForbiddenError("Assignment evidence is unavailable to this account.") from error
            if error.code == "P0001":
                raise AssignmentConflict("The assignment evidence state changed or is not eligible.") from error
            raise ServiceUnavailableError("Assignment evidence is unavailable.") from error
        except httpx.HTTPError as error:
            raise ServiceUnavailableError("Assignment evidence is unavailable.") from error

    async def _command(self, action, response_type, **parameters):
        payload = await asyncio.to_thread(self._rpc, action, parameters)
        try:
            return TypeAdapter(response_type).validate_python(payload)
        except ValidationError as error:
            raise ServiceUnavailableError("The evidence repository returned an invalid response.") from error

    async def get_assignment_evidence(self, assignment_id: UUID) -> list[AssignmentEvidence]:
        return await self._command("read", list[AssignmentEvidence], assignment=str(assignment_id))

    async def list_eligible_assignments(self, *, after_number: int = 0) -> list[EligibleAssignment]:
        return await self._command("eligible", list[EligibleAssignment], after_number=after_number)

    async def get_topic_evidence(self, subject_id: UUID, topic_id: str, *, after_number: int = 0) -> list[AssignmentEvidence]:
        return await self._command(
            "by_topic", list[AssignmentEvidence], subject=str(subject_id), topic=topic_id, after_number=after_number,
        )

    async def get_analysis_status(self, assignment_id: UUID) -> AnalysisStatus:
        return await self._command("status", AnalysisStatus, assignment=str(assignment_id))

    async def process(self, assignment_id: UUID) -> AnalysisStatus:
        assignment = str(assignment_id)
        claim = await self._command("claim", UUID | None, assignment=assignment)
        if claim is None:
            return await self.get_analysis_status(assignment_id)
        try:
            return await self._command(
                "complete", AnalysisStatus, assignment=assignment, claim_token=str(claim),
            )
        except (AssignmentConflict, ServiceUnavailableError):
            try:
                await self._command("fail", AnalysisStatus, assignment=assignment, claim_token=str(claim))
            except (AssignmentConflict, ServiceUnavailableError):
                # A lost response may mean completion committed, or the lease has expired.
                logger.info("Assignment evidence failure could not be recorded under the active lease")
            raise

    async def retry_failed_processing(self, assignment_id: UUID) -> AnalysisStatus:
        # The same atomic claim safely handles FAILED, queued and expired work.
        return await self.process(assignment_id)

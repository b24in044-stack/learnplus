"""Drain one student's acknowledged evidence on the disposable local stack."""
import argparse
import asyncio
from urllib.parse import urlsplit
from uuid import UUID

from ai_service.app.assignment_evidence import AssignmentEvidenceRepository
from ai_service.app.assignment_repository import AssignmentConflict
from ai_service.app.config import get_settings
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.learning_analysis import LearningAnalysis


async def run(actor: UUID, assignment: UUID | None):
    settings = get_settings()
    if urlsplit(settings.supabase_url or "").hostname not in {"127.0.0.1", "::1", "localhost"}:
        raise SystemExit("The evidence recovery command requires local Supabase.")
    repository = AssignmentEvidenceRepository(settings, actor)
    analysis = LearningAnalysis(settings, actor)
    if assignment is not None:
        state = await repository.retry_failed_processing(assignment)
        print(state)
        if state == "COMPLETED":
            await analysis.process()
        return
    cursor = 0
    failures = 0
    while page := await repository.list_eligible_assignments(after_number=cursor):
        for item in page:
            if item.retryable:
                try:
                    await repository.retry_failed_processing(item.assignment_id)
                except (AssignmentConflict, ForbiddenError, ServiceUnavailableError):
                    failures += 1
        cursor = page[-1].assignment_number
    await analysis.process()
    print(f"Evidence recovery completed with {failures} failures.")
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("student_id", type=UUID)
    parser.add_argument("--assignment-id", type=UUID)
    arguments = parser.parse_args()
    try:
        asyncio.run(run(arguments.student_id, arguments.assignment_id))
    except (AssignmentConflict, ForbiddenError, ServiceUnavailableError) as error:
        raise SystemExit(str(error)) from None

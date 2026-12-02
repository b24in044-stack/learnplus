from types import SimpleNamespace
from uuid import uuid4

import pytest

from ai_service.app.assignment_evidence import AssignmentEvidenceRepository
from ai_service.app.config import Settings
from ai_service.app.errors import ServiceUnavailableError


@pytest.mark.asyncio
async def test_repository_completes_under_the_claim_without_sending_grade_fields(monkeypatch):
    actor, assignment, claim = uuid4(), uuid4(), uuid4()
    requests = []

    def rpc(name, payload):
        assert name == "assignment_learning_evidence"
        requests.append(payload)
        data = str(claim) if payload["action"] == "claim" else "COMPLETED"
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=data))

    monkeypatch.setattr(
        "ai_service.app.assignment_evidence.create_admin_supabase_client",
        lambda _: SimpleNamespace(rpc=rpc),
    )
    repository = AssignmentEvidenceRepository(Settings(_env_file=None), actor)
    assert await repository.process(assignment) == "COMPLETED"
    scope = {"actor": str(actor), "assignment": str(assignment)}
    assert requests == [
        {**scope, "action": "claim"},
        {**scope, "action": "complete", "claim_token": str(claim)},
    ]


@pytest.mark.asyncio
async def test_repository_marks_failed_claim_then_retries_with_a_new_token(monkeypatch):
    repository = AssignmentEvidenceRepository(Settings(_env_file=None), uuid4())
    assignment, first, replacement = uuid4(), uuid4(), uuid4()
    claims = iter([first, replacement])
    requests = []

    async def command(action, _response_type, **parameters):
        requests.append((action, parameters))
        if action == "claim":
            return next(claims)
        if action == "complete" and parameters["claim_token"] == str(first):
            raise ServiceUnavailableError("Evidence is unavailable.")
        return "FAILED" if action == "fail" else "COMPLETED"

    monkeypatch.setattr(repository, "_command", command)
    with pytest.raises(ServiceUnavailableError):
        await repository.process(assignment)
    assert await repository.retry_failed_processing(assignment) == "COMPLETED"
    assert requests == [
        ("claim", {"assignment": str(assignment)}),
        ("complete", {"assignment": str(assignment), "claim_token": str(first)}),
        ("fail", {"assignment": str(assignment), "claim_token": str(first)}),
        ("claim", {"assignment": str(assignment)}),
        ("complete", {"assignment": str(assignment), "claim_token": str(replacement)}),
    ]

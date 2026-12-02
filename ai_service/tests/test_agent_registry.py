from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from ai_service.app.agent_execution import ExecutionContext
from ai_service.app.agent_registry import AGENT_REGISTRY, WORKSPACE_AGENTS, AgentId, agent_definition
from ai_service.app.agents.tutor import TutorAgent
from ai_service.app.config import Settings
from ai_service.app.coordinator import Coordinator
from ai_service.app.errors import ForbiddenError, ProviderRateLimitError, ServiceUnavailableError
from ai_service.app.providers.base import Generation
from ai_service.app.schemas import AgentExecutionRequest, AgentStep


def test_registry_is_exact_and_workspace_aliases_are_not_agents():
    assert len(AGENT_REGISTRY) == len(set(AGENT_REGISTRY)) == 9
    assert set(AGENT_REGISTRY) == set(AgentId)
    assert len({definition.name for definition in AGENT_REGISTRY.values()}) == 9
    assert WORKSPACE_AGENTS == {
        "assignment_generation": ("assessment", "coordinator", "student_modeling", "knowledge_tracing", "recommendation"),
        "learning": ("student_modeling", "knowledge_tracing", "learning_analytics", "recommendation", "explainability"),
        "exam_preparation": ("assessment", "tutor", "recommendation", "knowledge_tracing"),
        "performance": ("learning_analytics", "student_modeling", "explainability", "recommendation"),
        "tutor": ("tutor", "knowledge_tracing", "knowledge_graph", "recommendation"),
    }
    for alias in ("exam", "assignment", "performance", "learning", "research_planning", "rag"):
        with pytest.raises(ValueError):
            agent_definition(alias)
        with pytest.raises(ValidationError):
            AgentStep(agent_id=alias, name=alias, description="Invalid", duration_ms=0)
    with pytest.raises(ValidationError):
        AgentExecutionRequest(task_type="recommendations", student_id="foreign-student")


@pytest.mark.asyncio
async def test_execution_rejects_unknown_agents_and_cross_agent_cycles():
    context = ExecutionContext(workflow_id="learning", actor_id="verified", request_id="request-42")

    async def modeling():
        return await context.run(AgentId.RECOMMENDATION, "Recommend", recommend)

    async def recommend():
        return await context.run(AgentId.STUDENT_MODELING, "Recursive", modeling)

    with pytest.raises(ValueError):
        await context.run("exam", "Invalid", modeling)
    assert context.steps == []
    with pytest.raises(ServiceUnavailableError, match="Recursive"):
        await context.run(AgentId.STUDENT_MODELING, "Summarize", modeling)
    assert [(step.agent_id, step.status) for step in context.steps] == [
        ("student_modeling", "failed"), ("recommendation", "failed"),
    ]
    assert context.previous_output(AgentId.STUDENT_MODELING) is None


@pytest.mark.asyncio
async def test_invalid_handoff_is_rejected_before_it_is_published():
    context = ExecutionContext(workflow_id="learning")

    async def invalid():
        return {"concepts": "not a list"}

    with pytest.raises(ServiceUnavailableError, match="invalid result"):
        await context.run("knowledge_tracing", "Estimate", invalid, fields=("concepts",))
    assert context.steps[0].status == "failed"
    assert context.previous_output(AgentId.KNOWLEDGE_TRACING) is None


@pytest.mark.asyncio
async def test_nested_execution_cannot_swap_the_authenticated_context():
    original = ExecutionContext(workflow_id="learning", actor_id="verified")
    other = ExecutionContext(workflow_id="learning", actor_id="untrusted")

    async def unexpected():
        pytest.fail("operation ran under the replacement context")

    with pytest.raises(ServiceUnavailableError, match="cannot replace"):
        await original.run(
            AgentId.COORDINATOR, "Dispatch",
            lambda: other.run(AgentId.STUDENT_MODELING, "Load profile", unexpected),
        )
    assert original.steps[0].status == "failed"
    assert other.steps == []


class Provider:
    name = "fake"

    async def generate(self, *_args):
        return Generation("Guidance", 1, 1, "fake-model")


@pytest.mark.asyncio
async def test_optional_analytics_failure_is_reported_and_tutor_continues(caplog):
    async def unavailable(_course_id):
        raise ServiceUnavailableError("private backend details")

    tutor = TutorAgent(Provider(), Settings(_env_file=None))
    services = SimpleNamespace(learning_analytics=SimpleNamespace(analyze=unavailable))
    context = ExecutionContext(workflow_id="tutor", request_id="test-42", actor_id="verified")
    result = await Coordinator(tutor, services, {"learning": tutor}).handle([], "Explain loops.", context=context)
    assert result.content == "Guidance"
    assert [(step.agent_id, step.status) for step in result.agent_steps] == [
        ("coordinator", "completed"), ("learning_analytics", "failed"), ("tutor", "completed"),
    ]
    assert "private backend details" not in caplog.text
    assert any(getattr(record, "request_id", None) == "test-42" for record in caplog.records)


@pytest.mark.asyncio
async def test_course_authorization_precedes_retrieval_and_generation():
    async def forbidden(course_id):
        assert course_id == "unavailable-course"
        raise ForbiddenError("No enrollment")

    async def unexpected():
        pytest.fail("retrieval ran after denied course access")

    tutor = TutorAgent(Provider(), Settings(_env_file=None))
    services = SimpleNamespace(knowledge_graph=SimpleNamespace(build=forbidden))
    context = ExecutionContext(workflow_id="tutor", actor_id="verified", course_id="unavailable-course")
    with pytest.raises(ForbiddenError):
        await Coordinator(tutor, services).handle([], "Explain loops.", context=context, retrieve_sources=unexpected)
    assert [(step.agent_id, step.status) for step in context.steps] == [
        ("coordinator", "failed"), ("knowledge_graph", "failed"),
    ]


@pytest.mark.asyncio
async def test_provider_rate_limit_is_preserved_in_failed_canonical_trace():
    class RateLimited(Provider):
        async def generate(self, *_args):
            raise ProviderRateLimitError("Rate limited", retry_after=5)

    context = ExecutionContext(workflow_id="tutor")
    tutor = TutorAgent(RateLimited(), Settings(_env_file=None))
    with pytest.raises(ProviderRateLimitError) as error:
        await Coordinator(tutor).handle([], "Explain loops.", context=context)
    assert error.value.retry_after == 5
    assert [(step.agent_id, step.error_code) for step in context.steps] == [
        ("coordinator", "ProviderRateLimitError"), ("tutor", "ProviderRateLimitError"),
    ]

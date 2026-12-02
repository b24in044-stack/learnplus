from collections.abc import Awaitable, Callable
from contextvars import ContextVar
import logging
import time
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr

from ai_service.app.agent_registry import AgentId, agent_definition
from ai_service.app.errors import ServiceUnavailableError
from ai_service.app.schemas import AgentStep

logger = logging.getLogger(__name__)
_current_execution: ContextVar["ExecutionContext | None"] = ContextVar("agent_execution", default=None)
_FIELD_TYPES = {
    "enrolledCourses": list, "concepts": list, "aiPractice": dict,
    "estimatedConceptMastery": list, "courseId": str, "relationships": list,
    "recommendations": list, "mappings": list, "evidence": list, "provenance": dict,
    "assessmentId": str, "questions": list, "submissionId": str, "questionResults": list,
}


class ExecutionContext(BaseModel):
    """Request-local state. Only the API supplies an authenticated actor."""

    model_config = ConfigDict(extra="forbid", validate_assignment=True)
    request_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9._-]{1,128}$")
    actor_id: str | None = Field(default=None, min_length=1, max_length=128)
    course_id: str | None = Field(default=None, min_length=1, max_length=128)
    subject_id: str | None = Field(default=None, min_length=1, max_length=128)
    topic: str | None = Field(default=None, min_length=1, max_length=200)
    workflow_id: str = Field(pattern=r"^[a-z_]{1,64}$")
    evidence_refs: tuple[str, ...] = ()
    _steps: list[AgentStep | None] = PrivateAttr(default_factory=list)
    _active: set[AgentId] = PrivateAttr(default_factory=set)
    _outputs: dict[AgentId, Any] = PrivateAttr(default_factory=dict)

    @property
    def steps(self) -> list[AgentStep]:
        return [step for step in self._steps if step is not None]

    def previous_output(self, agent_id: AgentId) -> Any:
        return self._outputs.get(agent_id)

    async def run(
        self,
        agent_id: AgentId | str,
        description: str,
        operation: Callable[[], Awaitable[Any]],
        *,
        expected: type = dict,
        fields: tuple[str, ...] = (),
    ) -> Any:
        identity = AgentId(agent_id)
        definition = agent_definition(identity)
        current = _current_execution.get()
        if current is not None and current is not self:
            raise ServiceUnavailableError("Nested execution cannot replace the authenticated context.")
        if identity in self._active:
            raise ServiceUnavailableError("Recursive agent execution was rejected.")
        index = len(self._steps)
        self._steps.append(None)
        self._active.add(identity)
        token = _current_execution.set(self)
        started = time.perf_counter()
        status = "failed"
        error_code = None
        try:
            result = await operation()
            if not isinstance(result, expected) or (
                fields and not all(isinstance(result.get(field), _FIELD_TYPES[field]) for field in fields)
            ):
                raise ServiceUnavailableError("An agent returned an invalid result.")
            self._outputs[identity] = result
            status = "completed"
            return result
        except BaseException as error:
            error_code = type(error).__name__
            raise
        finally:
            _current_execution.reset(token)
            self._active.remove(identity)
            step = AgentStep(
                agent_id=identity,
                name=definition.name,
                description=description if status == "completed" else "Agent execution did not complete.",
                duration_ms=round((time.perf_counter() - started) * 1000),
                status=status,
                error_code=error_code,
            )
            self._steps[index] = step
            logger.info("agent execution", extra={
                "agent": identity, "workflow_id": self.workflow_id, "request_id": self.request_id,
                "duration_ms": step.duration_ms, "execution_status": status, "error_code": error_code,
            })


async def run_nested(agent_id: AgentId, description: str, operation, **contract):
    context = _current_execution.get()
    if context is None:
        return await operation()
    return await context.run(agent_id, description, operation, **contract)

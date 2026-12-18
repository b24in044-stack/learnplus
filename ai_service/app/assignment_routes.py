from urllib.parse import urlsplit
from uuid import UUID
import asyncio
import json
import logging

from fastapi import BackgroundTasks, Header, HTTPException, Query, Request

from ai_service.app.agent_execution import ExecutionContext
from ai_service.app.agent_registry import AgentId
from ai_service.app.assignment_contracts import (
    AnalysisStatus, AssignmentDetail, AssignmentGenerateRequest, AssignmentResponses, AssignmentSubject, AssignmentSummary,
)
from ai_service.app.assignment_evidence import AssignmentEvidenceRepository
from ai_service.app.assignment_repository import AssignmentConflict, AssignmentRepository
from ai_service.app.coordinator import Coordinator
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.learning_analysis import LearningAnalysis

logger = logging.getLogger(__name__)


def register_assignment_routes(app, settings, authenticate, limiter, create_agents, create_provider, retrieve_sources):
    prefix = "/api/v1/agents/assignments"

    async def identity(authorization, *, generate=False):
        actor = await authenticate(authorization)
        url = urlsplit(settings.supabase_url or "")
        if not settings.secure_assignments_enabled or url.hostname not in {"127.0.0.1", "::1", "localhost"}:
            raise ServiceUnavailableError("Secure assignment generation is disabled pending local database verification.")
        if generate and not await limiter.allow(actor.id):
            raise HTTPException(status_code=429, detail="Assignment generation limit reached. Please try again shortly.")
        return actor, AssignmentRepository(settings, authorization.removeprefix("Bearer ").strip(), str(actor.id))

    def execution(request, actor, course=None):
        return ExecutionContext(
            request_id=request.state.request_id, actor_id=str(actor.id),
            workflow_id="assignment_generation", course_id=str(course) if course else None,
        )

    async def command(operation):
        try:
            return await operation()
        except AssignmentConflict as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    async def reject_duplicate_answers(request: Request):
        def unique_keys(pairs):
            values = dict(pairs)
            if len(values) != len(pairs):
                raise ValueError("Duplicate response identifiers are not allowed.")
            return values

        try:
            raw = json.loads(await request.body(), object_pairs_hook=unique_keys)
            keys = raw.get("responses", {})
            if len({UUID(key) for key in keys}) != len(keys):
                raise ValueError("Duplicate question identifiers.")
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Duplicate or invalid response identifiers.") from error

    @app.get(prefix + "/catalog", response_model=list[AssignmentSubject])
    async def catalog(authorization: str | None = Header(default=None)):
        _, repository = await identity(authorization)
        return await repository.catalog()

    @app.get(prefix, response_model=list[AssignmentSummary])
    async def history(authorization: str | None = Header(default=None)):
        _, repository = await identity(authorization)
        return await repository.history()

    @app.post(prefix, response_model=AssignmentDetail, status_code=201)
    async def generate(payload: AssignmentGenerateRequest, request: Request, authorization: str | None = Header(default=None)):
        actor, repository = await identity(authorization, generate=True)
        context = execution(request, actor, payload.courseId)
        agents = create_agents(actor.id, create_provider(request), authorization)

        async def generate_and_store():
            selection = {"topicIds": sorted(payload.topicIds), "difficulty": payload.difficulty,
                         "questionCount": payload.questionCount}
            existing = await repository.lookup(payload.requestId, payload.courseId, selection)
            if existing is not None:
                return existing
            subject = next((item for item in await repository.catalog() if item.courseId == payload.courseId), None)
            if subject is None:
                raise ForbiddenError("This subject is not available in your enrollments.")
            context.subject_id = str(subject.subjectId)
            topics = [topic.title for topic in subject.topics if topic.id in payload.topicIds]
            sources = await repository.resources(payload.courseId)
            sources.update(await retrieve_sources(
                request, authorization, actor, str(payload.courseId),
                " ".join([subject.subject, *topics])[:1000],
            ))
            generated = await agents.assessment.generate_assignment(payload, subject, sources)
            return await repository.detail(payload.requestId, "create", generated, payload.courseId)

        return await command(lambda: Coordinator(None, agents).assignment_operation(
            context, "Generated and stored a secure assignment.", generate_and_store,
        ))

    @app.get(prefix + "/{assignment_id}", response_model=AssignmentDetail)
    async def detail(assignment_id: UUID, authorization: str | None = Header(default=None)):
        _, repository = await identity(authorization)
        return await repository.detail(assignment_id)

    @app.put(prefix + "/{assignment_id}/draft", response_model=AssignmentDetail)
    async def draft(assignment_id: UUID, payload: AssignmentResponses, request: Request, authorization: str | None = Header(default=None)):
        _, repository = await identity(authorization)
        await reject_duplicate_answers(request)
        return await command(lambda: repository.detail(assignment_id, "draft", payload.model_dump(mode="json")))

    @app.post(prefix + "/{assignment_id}/submit", response_model=AssignmentDetail)
    async def submit(assignment_id: UUID, payload: AssignmentResponses, request: Request, authorization: str | None = Header(default=None)):
        actor, repository = await identity(authorization)
        await reject_duplicate_answers(request)

        async def grade():
            await repository.detail(assignment_id, "submit", payload.model_dump(mode="json"))
            return await repository.detail(assignment_id, "publish")

        return await command(lambda: Coordinator(None).assignment_operation(
            execution(request, actor), "Submitted, graded and published an assignment.", grade,
        ))

    @app.post(prefix + "/{assignment_id}/publish", response_model=AssignmentDetail)
    async def retry_publication(assignment_id: UUID, request: Request, authorization: str | None = Header(default=None)):
        actor, repository = await identity(authorization)
        return await command(lambda: Coordinator(None).assignment_operation(
            execution(request, actor), "Graded and published the submitted assignment.",
            lambda: repository.detail(assignment_id, "publish"),
        ))

    @app.post(prefix + "/{assignment_id}/ack", response_model=AssignmentDetail)
    async def acknowledge(assignment_id: UUID, request: Request, background_tasks: BackgroundTasks,
                          authorization: str | None = Header(default=None)):
        actor, repository = await identity(authorization)
        detail = await command(lambda: repository.detail(assignment_id, "ack"))
        if detail.analysisStatus in {"PENDING", "PROCESSING", "COMPLETED"}:
            async def materialize_evidence():
                try:
                    status = await AssignmentEvidenceRepository(settings, actor.id).process(assignment_id)
                except (AssignmentConflict, ForbiddenError, ServiceUnavailableError):
                    logger.warning("Assignment evidence processing did not complete")
                    return
                if status == "COMPLETED":
                    try:
                        await LearningAnalysis(settings, actor.id).process(request.state.request_id)
                    except Exception as error:
                        logger.warning("Trusted learning analysis did not complete",
                                       extra={"error_type": type(error).__name__})

            background_tasks.add_task(materialize_evidence)
        return detail

    analysis_prefix = "/api/v1/agents/learning-analysis"

    @app.get(analysis_prefix)
    async def learning_analysis(authorization: str | None = Header(default=None), compact: bool = False):
        actor, repository = await identity(authorization)
        analysis = LearningAnalysis(settings, actor.id)
        if compact:
            result, assignments = await asyncio.gather(analysis.overview(), repository.history())
            analytics = result.get("stages", {}).get("learning_analytics", {}).get("output", {})
            return {
                "revision": result["revision"], "status": result["status"],
                "performance": analytics.get("performance"),
                "pendingEvidence": any(item.analysisStatus in {"PENDING", "PROCESSING"}
                                       for item in assignments),
            }
        result, catalog, assignments = await asyncio.gather(analysis.overview(), repository.catalog(), repository.history())
        return {**result, "catalog": catalog, "assignments": assignments}

    @app.get(analysis_prefix + "/history")
    async def learning_history(
        authorization: str | None = Header(default=None), before: int | None = Query(default=None, gt=0),
        limit: int = Query(default=25, ge=1, le=100), subject: UUID | None = None, status: AnalysisStatus | None = None,
    ):
        _, repository = await identity(authorization)
        return await repository.history_page(before, limit, subject, status)

    @app.get(analysis_prefix + "/{assignment_id}")
    async def individual_analysis(assignment_id: UUID, authorization: str | None = Header(default=None)):
        actor, repository = await identity(authorization)
        result = await LearningAnalysis(settings, actor.id).individual(assignment_id)
        return {**result, "assignment": await repository.detail(assignment_id)}

    @app.post(analysis_prefix + "/retry")
    async def retry_learning_analysis(request: Request, authorization: str | None = Header(default=None)):
        actor, _ = await identity(authorization)
        evidence = AssignmentEvidenceRepository(settings, actor.id)
        cursor = 0
        while page := await evidence.list_eligible_assignments(after_number=cursor):
            for item in page:
                if item.retryable:
                    await command(lambda: evidence.retry_failed_processing(item.assignment_id))
            cursor = page[-1].assignment_number
        return {"status": await LearningAnalysis(settings, actor.id).process(request.state.request_id)}

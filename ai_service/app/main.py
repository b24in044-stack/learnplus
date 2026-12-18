import asyncio
import json
import logging
import math
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field
from postgrest.exceptions import APIError
from storage3.exceptions import StorageException

from ai_service.app.auth import (
    AuthenticatedUser,
    authenticate_any_request,
    authenticate_faculty_request,
    authenticate_request,
)
from ai_service.app.agent_execution import ExecutionContext
from ai_service.app.agent_registry import AGENT_REGISTRY, AgentId, WORKSPACE_AGENTS
from ai_service.app.assignment_routes import register_assignment_routes
from ai_service.app.agents.learning import create_learning_agent_services
from ai_service.app.agents.tutor import TutorContextLimitError
from ai_service.app.config import Settings, get_settings
from ai_service.app.coordinator import Coordinator
from ai_service.app.database import InMemoryConversationStore, SupabaseConversationStore
from ai_service.app.embeddings import SentenceTransformerEmbeddings
from ai_service.app.errors import (
    ConversationNotFoundError,
    ForbiddenError,
    ProviderError,
    ProviderRateLimitError,
    ServiceUnavailableError,
    UnauthorizedError,
    UnsupportedIntentError,
)
from ai_service.app.logging_config import configure_logging
from ai_service.app.learning_repository import SupabaseLearningRepository
from ai_service.app.official_exams import (
    MAX_WORKBOOK_BYTES,
    extract_official_question_paper,
    validate_mapping_suggestions,
    workbook_to_csv,
)
from ai_service.app.providers.factory import create_provider
from ai_service.app.rag import (
    ChunkLimitExceeded,
    SupabaseRAGRepository,
    chunk_pages,
    extract_document,
)
from ai_service.app.rate_limit import PilotAdmission, UserRateLimiter
from ai_service.app.schemas import (
    AgentAvailability,
    AgentExecutionRequest,
    AgentExecutionResponse,
    AgentStatusResponse,
    AssessmentGenerateRequest,
    AssessmentSubmissionRequest,
    FacultyAssessmentGenerateRequest,
    FacultyRecommendationRequest,
    Citation,
    ChatRequest,
    ChatResponse,
    CourseAgentRequest,
    DocumentIngestResponse,
    HealthResponse,
    RAGSearchRequest,
    OfficialMappingSuggestionRequest,
    OfficialQuestionPaperRequest,
)
from ai_service.app.supabase_client import (
    check_supabase_connectivity,
    create_admin_supabase_client,
    create_user_supabase_client,
    optional_row,
    response_rows,
)

configure_logging()
logger = logging.getLogger(__name__)


def create_app(
    settings: Settings | None = None,
    provider_override=None,
    auth_override=None,
    store_factory=None,
    embedding_override=None,
    rag_repository_factory=None,
    learning_repository_factory=None,
) -> FastAPI:
    config = settings or get_settings()
    limiter = UserRateLimiter(config.ai_requests_per_minute)
    pilot = PilotAdmission(config.ai_pilot_concurrent_requests, config.ai_pilot_requests_per_minute)
    exam_paper_slot = asyncio.Semaphore(1)

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        if config.embedding_enabled and application.state.embedding_provider is None:
            application.state.embedding_provider = SentenceTransformerEmbeddings(config)
        if config.embedding_enabled and application.state.embedding_provider is not None:
            try:
                await application.state.embedding_provider.load()
                application.state.embedding_available = True
            except ServiceUnavailableError:
                logger.warning("embedding model initialization failed; RAG endpoints are unavailable")
        try:
            yield
        finally:
            provider = application.state.embedding_provider
            if provider is not None and callable(getattr(provider, "close", None)):
                await provider.close()

    application = FastAPI(
        title="Student Agent AI Service",
        version="0.1.0",
        lifespan=lifespan,
    )
    application.state.settings = config
    application.state.provider_override = provider_override
    application.state.auth_override = auth_override
    application.state.store_factory = store_factory
    application.state.embedding_provider = embedding_override
    application.state.embedding_available = embedding_override is not None
    application.state.rag_repository_factory = rag_repository_factory
    application.state.learning_repository_factory = learning_repository_factory
    application.state.limiter = limiter
    application.add_middleware(
        CORSMiddleware,
        allow_origins=config.allowed_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @application.middleware("http")
    async def request_context(request: Request, call_next):
        requested_id = request.headers.get("x-request-id", "")
        request_id = requested_id if re.fullmatch(r"[A-Za-z0-9._-]{1,128}", requested_id) else str(uuid4())
        request.state.request_id = request_id
        started = time.perf_counter()
        path = request.url.path.removeprefix("/api")
        limited = (config.ai_pilot_concurrent_requests or config.ai_pilot_requests_per_minute) and request.method == "POST" and path in {
            "/v1/chat", "/v1/documents/ingest", "/v1/agents/tutor",
            "/v1/agents/assignments", "/v1/agents/assessments",
            "/v1/agents/faculty/assessments", "/v1/agents/execute",
            "/v1/agents/official-exams/parse-workbook",
            "/v1/agents/official-exams/extract",
            "/v1/agents/official-exams/suggest-mappings",
        }
        actor = None
        forwarded_actor = request.headers.get("x-pilot-actor")
        if limited and forwarded_actor and request.client and request.client.host in {"127.0.0.1", "::1"}:
            try:
                actor = UUID(forwarded_actor)
            except ValueError:
                pass
        if limited and actor is None:
            try:
                actor = (await authenticate_any(request.headers.get("authorization"))).id
            except (UnauthorizedError, ForbiddenError, ServiceUnavailableError):
                pass  # The route owns authentication error responses.
        denial = pilot.admit(actor) if actor is not None else None
        if denial:
            detail, delay = denial
            response = _error_response(429, detail)
            response.headers["Retry-After"] = str(delay)
        else:
            try:
                response = await call_next(request)
            finally:
                if actor is not None:
                    pilot.release(actor)
        response.headers["X-Request-ID"] = request_id
        logger.info(
            "request completed",
            extra={
                "request_id": request_id,
                "status_code": response.status_code,
                "duration_ms": round((time.perf_counter() - started) * 1000),
            },
        )
        return response

    @application.exception_handler(UnauthorizedError)
    async def unauthorized_handler(_: Request, error: UnauthorizedError):
        return _error_response(401, str(error))

    @application.exception_handler(ForbiddenError)
    async def forbidden_handler(_: Request, error: ForbiddenError):
        return _error_response(403, str(error))

    @application.exception_handler(ConversationNotFoundError)
    async def conversation_handler(_: Request, error: ConversationNotFoundError):
        return _error_response(404, str(error))

    @application.exception_handler(UnsupportedIntentError)
    async def unsupported_handler(_: Request, error: UnsupportedIntentError):
        return _error_response(501, str(error))

    @application.exception_handler(ServiceUnavailableError)
    async def unavailable_handler(_: Request, error: ServiceUnavailableError):
        logger.warning("dependency unavailable", extra={"status_code": 503})
        return _error_response(503, str(error))

    @application.exception_handler(ProviderError)
    async def provider_handler(_: Request, error: ProviderError):
        logger.error("provider request failed", extra={"status_code": 502})
        return _error_response(502, str(error))

    @application.exception_handler(ProviderRateLimitError)
    async def provider_rate_limit_handler(_: Request, error: ProviderRateLimitError):
        from fastapi.responses import JSONResponse

        retry_after = max(1, math.ceil(error.retry_after))
        return JSONResponse(
            status_code=429,
            content={"detail": str(error)},
            headers={"Retry-After": str(retry_after)},
        )

    @application.get("/health", response_model=HealthResponse)
    async def health(request: Request):
        provider_configured = config.provider_is_configured
        supabase_connected = False
        if config.supabase_is_configured:
            try:
                supabase_connected = await asyncio.to_thread(check_supabase_connectivity, config)
            except Exception as error:
                logger.warning(
                    "Supabase health query failed",
                    extra={"supabase_error": type(error).__name__},
                )
        embedding_available = bool(request.app.state.embedding_available)
        return HealthResponse(
            status="ok" if provider_configured and supabase_connected else "degraded",
            service="student-agent-ai",
            provider="groq",
            provider_configured=provider_configured,
            supabase_configured=config.supabase_is_configured,
            supabase_connected=supabase_connected,
            embedding_available=embedding_available,
            rag_configured=config.supabase_is_configured,
        )

    async def authenticate(authorization: str | None) -> AuthenticatedUser:
        auth_dependency = application.state.auth_override or authenticate_request
        return await auth_dependency(authorization, config)

    async def authenticate_faculty(authorization: str | None) -> AuthenticatedUser:
        auth_dependency = application.state.auth_override or authenticate_faculty_request
        authenticated = await auth_dependency(authorization, config)
        if authenticated.role != "faculty":
            raise ForbiddenError("AI assessment generation is available to faculty accounts only.")
        return authenticated

    async def authenticate_any(authorization: str | None) -> AuthenticatedUser:
        auth_dependency = application.state.auth_override or authenticate_any_request
        return await auth_dependency(authorization, config)

    async def get_embeddings(request: Request):
        if not config.embedding_enabled:
            raise ServiceUnavailableError("Document embeddings are disabled on this service.")
        if config.embedding_dimension != 384:
            raise ServiceUnavailableError(
                "The configured Supabase pgvector index supports 384-dimensional embeddings only."
            )
        provider = request.app.state.embedding_provider
        if provider is None:
            provider = SentenceTransformerEmbeddings(config)
            request.app.state.embedding_provider = provider
        try:
            await provider.load()
        except ServiceUnavailableError:
            request.app.state.embedding_available = False
            raise
        request.app.state.embedding_available = True
        return provider

    def create_rag_repository(authorization: str, user_id: UUID):
        repository_factory = application.state.rag_repository_factory or SupabaseRAGRepository
        return repository_factory(
            config,
            authorization.removeprefix("Bearer ").strip(),
            user_id,
        )

    def create_learning_agents(user_id: str | UUID, provider=None, authorization: str | None = None):
        repository_factory = application.state.learning_repository_factory
        if repository_factory:
            repository = repository_factory(config, user_id)
        else:
            if not authorization:
                raise UnauthorizedError("A Supabase access token is required for learning data.")
            token = authorization.removeprefix("Bearer ").strip()
            repository = SupabaseLearningRepository(config, token, user_id)
        return create_learning_agent_services(provider, config, repository)

    def create_provider_if_configured(request: Request):
        if request.app.state.provider_override is not None:
            return request.app.state.provider_override
        if not config.provider_is_configured:
            return None
        return create_provider(config)

    @application.get("/health/provider")
    @application.get("/health/providers", include_in_schema=False)
    async def provider_health(
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        if not config.provider_is_configured:
            raise ServiceUnavailableError(
                "The configured Groq provider is missing its server-side API key."
            )
        provider = request.app.state.provider_override or create_provider(config)
        try:
            available = await provider.health_check()
        except ProviderError as error:
            raise ServiceUnavailableError("The configured AI provider health check failed.") from error
        return {"status": "ok" if available else "unavailable", "provider": "groq"}

    @application.post("/api/v1/agents/tutor", response_model=ChatResponse)
    @application.post("/v1/chat", response_model=ChatResponse)
    @application.post("/api/v1/chat", response_model=ChatResponse, include_in_schema=False)
    async def chat(
        payload: ChatRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_any(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        if authenticated.role == "faculty":
            if not payload.course_id:
                raise ForbiddenError("A course assigned to this faculty account is required for tutoring.")
            token = authorization.removeprefix("Bearer ").strip()
            repository_factory = application.state.learning_repository_factory
            repository = (
                repository_factory(config, authenticated.id)
                if repository_factory
                else SupabaseLearningRepository(config, token, authenticated.id)
            )
            await repository.get_faculty_course(payload.course_id)
        elif authenticated.role != "student":
            raise ForbiddenError("The AI tutor is available to student and assigned faculty accounts only.")
        if not config.provider_is_configured and not request.app.state.provider_override:
            raise ServiceUnavailableError(
                "The configured Groq provider is not configured on the AI service."
            )

        provider = request.app.state.provider_override or create_provider(config)
        store_factory_for_request = request.app.state.store_factory
        if store_factory_for_request is None:
            store_factory_for_request = (
                InMemoryConversationStore if config.public_demo_read_only else SupabaseConversationStore
            )
        store = store_factory_for_request(
            config,
            authorization.removeprefix("Bearer ").strip(),
            authenticated.id,
        )
        history = await store.get_history(
            payload.session_id,
            authenticated.id,
            config.max_history_messages,
        )
        if sum(len(item["content"]) for item in history) + len(payload.message) > config.max_input_characters:
            raise HTTPException(
                status_code=413,
                detail="Conversation context is too long. Start a new conversation or shorten your question.",
            )

        from ai_service.app.agents.tutor import TutorAgent

        from ai_service.app.agents.specialists import LearningAgent, AssignmentAgent, ExamAgent, PerformanceAgent
        agents = create_learning_agents(authenticated.id, provider, authorization)
        coordinator = Coordinator(TutorAgent(provider, config), agents, {
            cls.name: cls(provider, config) for cls in (LearningAgent, AssignmentAgent, ExamAgent, PerformanceAgent)
        })
        citations = []
        context = ExecutionContext(
            request_id=request.state.request_id, actor_id=str(authenticated.id),
            workflow_id="tutor", course_id=payload.course_id,
        )

        async def retrieve_sources():
            nonlocal citations
            rag_repository = create_rag_repository(authorization, authenticated.id)
            sources, mode = await search_academic_documents(
                request, rag_repository, payload.message, 5, payload.course_id,
            )
            if not sources:
                raise HTTPException(
                    status_code=404,
                    detail="Your processed documents do not contain a sufficiently relevant passage. Try a more specific question or process a supported document.",
                )
            citations = [
                Citation(
                    source_chunk_id=UUID(str(source["chunk_id"])),
                    chunk_index=source.get("chunk_index"),
                    document_id=UUID(str(source["document_id"])),
                    document_title=str(source["document_title"])[:200],
                    page_number=source.get("page_number"),
                    excerpt=str(source["content"])[:500],
                    similarity=float(source["similarity"]),
                    retrieval_mode=mode,
                )
                for source in sources
            ]
            return sources

        try:
            result = await coordinator.handle(
                history, payload.message, context=context,
                retrieve_sources=retrieve_sources if payload.use_documents else None,
            )
        except TutorContextLimitError as error:
            raise HTTPException(status_code=413, detail=str(error)) from error
        completed_at = datetime.now(timezone.utc)
        steps = list(result.agent_steps)
        metadata = {
            "intent": result.intent,
            "workflow_id": result.workflow_id,
            "provider": result.provider,
            "model": result.model,
            "input_tokens": result.input_tokens,
            "output_tokens": result.output_tokens,
            "agent_steps": [step.model_dump(mode="json") for step in steps],
            "source_chunk_ids": [str(citation.source_chunk_id) for citation in citations],
        }
        assistant_id = await store.save_turn(
            payload.session_id,
            payload.message,
            result.content,
            metadata,
        )
        logger.info(
            "tutor turn completed",
            extra={
                "request_id": request.state.request_id,
                "agent": result.agent_id,
                "provider": result.provider,
                "workflow_id": result.workflow_id,
                "duration_ms": steps[0].duration_ms,
            },
        )
        return ChatResponse(
            id=assistant_id,
            session_id=payload.session_id,
            content=result.content,
            timestamp=completed_at,
            intent=result.intent,
            workflow_id=result.workflow_id,
            provider=result.provider,
            citations=citations,
            agent_steps=steps,
        )

    class IngestRequest(BaseModel):
        model_config = ConfigDict(extra="forbid")

        document_id: UUID
        course_id: str | None = Field(default=None, min_length=1, max_length=128)

    @application.post("/api/v1/documents/ingest", response_model=DocumentIngestResponse)
    @application.post(
        "/v1/documents/ingest",
        response_model=DocumentIngestResponse,
        include_in_schema=False,
    )
    async def ingest_document(
        payload: IngestRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_any(authorization)
        if authenticated.role not in {"student", "faculty"}:
            raise ForbiddenError("Only student and faculty accounts can index documents.")
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        repository = create_rag_repository(authorization, authenticated.id)
        try:
            document = await repository.get_document(payload.document_id, payload.course_id)
            if authenticated.role == "faculty":
                await repository.verify_faculty_ingestion(document, payload.course_id)
                metadata = document.get("metadata") or {}
                indexed_chunks = metadata.get("chunks_count")
                if (
                    document.get("status") == "ready"
                    and metadata.get("embedding_model") == config.embedding_model
                    and type(indexed_chunks) is int
                    and indexed_chunks > 0
                ):
                    return DocumentIngestResponse(
                        document_id=payload.document_id, status="ready",
                        chunks_count=indexed_chunks, embedding_model=config.embedding_model,
                    )
        except LookupError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        if document["file_type"] not in {"pdf", "docx", "text", "markdown"}:
            raise HTTPException(status_code=415, detail="Only PDF, DOCX, TXT, and Markdown documents can be processed.")
        if int(document["file_size_bytes"]) > config.rag_max_document_bytes:
            raise HTTPException(status_code=413, detail="The document exceeds the processing size limit.")

        try:
            await repository.begin_processing(payload.document_id, payload.course_id)
        except RuntimeError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        try:
            file_bytes = await repository.download(
                document["storage_path"],
                payload.document_id,
                payload.course_id,
            )
            pages = await asyncio.to_thread(
                extract_document,
                file_bytes,
                document["file_type"],
                config.rag_max_extracted_characters,
                config.rag_max_pages,
            )
            chunks = chunk_pages(
                pages,
                config.rag_chunk_size,
                config.rag_chunk_overlap,
                config.rag_max_chunks,
            )
            try:
                embeddings = await get_embeddings(request)
                vectors = await embeddings.embed_documents([chunk.content for chunk in chunks])
            except ServiceUnavailableError:
                vectors = None
            await repository.replace_chunks(document, chunks, vectors)
        except ChunkLimitExceeded as error:
            try:
                await repository.set_status(payload.document_id, "failed", course_id=payload.course_id)
            except Exception:
                logger.exception(
                    "document processing failed and status update could not be completed",
                    extra={"document_id": str(payload.document_id)},
                )
            raise HTTPException(status_code=413, detail=str(error)) from error
        except ValueError as error:
            try:
                await repository.set_status(payload.document_id, "failed", course_id=payload.course_id)
            except Exception:
                logger.exception(
                    "document processing failed and status update could not be completed",
                    extra={"document_id": str(payload.document_id)},
                )
            raise HTTPException(status_code=422, detail=str(error)) from error
        except Exception:
            try:
                await repository.set_status(payload.document_id, "failed", course_id=payload.course_id)
            except Exception:
                logger.exception(
                    "document processing failed and status update could not be completed",
                    extra={"document_id": str(payload.document_id)},
                )
            logger.exception(
                "document processing failed",
                extra={"document_id": str(payload.document_id)},
            )
            raise

        return DocumentIngestResponse(
            document_id=payload.document_id,
            status="ready",
            chunks_count=len(chunks),
            embedding_model=config.embedding_model if vectors is not None else "lexical-only",
        )

    @application.post("/api/v1/agents/official-exams/parse-workbook")
    async def parse_official_marks_workbook(
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_faculty(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        data = await request.body()
        if len(data) > MAX_WORKBOOK_BYTES:
            raise HTTPException(status_code=413, detail="Marks workbooks must be at most 256 KB.")
        try:
            return await asyncio.to_thread(workbook_to_csv, data)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @application.post("/api/v1/agents/official-exams/extract")
    async def extract_official_exam_paper(
        payload: OfficialQuestionPaperRequest,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_faculty(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        token = authorization.removeprefix("Bearer ").strip()
        repository_factory = application.state.learning_repository_factory or SupabaseLearningRepository
        repository = repository_factory(config, token, authenticated.id)
        await repository.get_faculty_course(str(payload.course_id))

        def load_paper():
            client = create_admin_supabase_client(config)
            examination = optional_row(
                client.table("official_examinations")
                .select("id,course_id,status,question_paper_id")
                .eq("id", str(payload.examination_id))
                .maybe_single()
                .execute()
            )
            if (
                not examination
                or examination.get("course_id") != str(payload.course_id)
                or examination.get("status") != "draft"
                or examination.get("question_paper_id") != str(payload.paper_id)
            ):
                raise HTTPException(status_code=404, detail="Question paper not found for this draft examination.")
            if client.table("official_exam_marks").select("id").eq(
                "examination_id", str(payload.examination_id),
            ).limit(1).execute().data:
                raise HTTPException(status_code=409, detail="Question papers cannot change after marks are imported.")
            paper = optional_row(
                client.table("examination_papers")
                .select("id,course_id,bucket_id,object_path,file_type,file_size_bytes")
                .eq("id", str(payload.paper_id))
                .eq("course_id", str(payload.course_id))
                .maybe_single()
                .execute()
            )
            if not paper or not paper.get("bucket_id") or not paper.get("object_path"):
                raise HTTPException(status_code=404, detail="Question paper storage reference is unavailable.")
            if int(paper.get("file_size_bytes") or 0) > config.rag_max_document_bytes:
                raise HTTPException(status_code=413, detail="The question paper exceeds the processing size limit.")
            user_client = create_user_supabase_client(config, token)
            file_bytes = user_client.storage.from_(paper["bucket_id"]).download(paper["object_path"])
            if not isinstance(file_bytes, bytes) or len(file_bytes) != int(paper["file_size_bytes"]):
                raise ServiceUnavailableError("The question paper could not be read from authorized storage.")
            return paper["file_type"], file_bytes

        try:
            async with exam_paper_slot:
                file_type, file_bytes = await asyncio.to_thread(load_paper)
                result = await asyncio.to_thread(extract_official_question_paper, file_bytes, file_type)
        except HTTPException:
            raise
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        except (APIError, StorageException, httpx.HTTPError) as error:
            raise ServiceUnavailableError("Question paper retrieval or extraction is unavailable.") from error
        return result

    @application.post("/api/v1/agents/official-exams/suggest-mappings")
    async def suggest_official_question_mappings(
        payload: OfficialMappingSuggestionRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_faculty(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        token = authorization.removeprefix("Bearer ").strip()
        repository_factory = application.state.learning_repository_factory or SupabaseLearningRepository
        course = await repository_factory(config, token, authenticated.id).get_faculty_course(str(payload.course_id))

        def load_curriculum():
            client = create_admin_supabase_client(config)
            exam = optional_row(
                client.table("official_examinations")
                .select("id,course_id,status")
                .eq("id", str(payload.examination_id))
                .maybe_single()
                .execute()
            )
            if not exam or exam.get("course_id") != str(payload.course_id) or exam.get("status") != "draft":
                raise HTTPException(status_code=404, detail="Draft examination not found for this course.")
            existing_marks = client.table("official_exam_marks").select("id").eq(
                "examination_id", str(payload.examination_id),
            ).limit(1).execute().data
            if existing_marks:
                raise HTTPException(status_code=409, detail="Question mappings cannot change after marks are imported.")
            units = response_rows(
                client.table("course_units")
                .select("id,unit_number,title,description")
                .eq("course_id", str(payload.course_id))
                .order("display_order")
                .limit(100)
                .execute()
            )
            outcomes = response_rows(
                client.table("course_outcomes")
                .select("id,code,description")
                .eq("course_id", str(payload.course_id))
                .order("display_order")
                .limit(100)
                .execute()
            )
            return units, outcomes

        try:
            units, outcomes = await asyncio.to_thread(load_curriculum)
        except HTTPException:
            raise
        except (APIError, httpx.HTTPError) as error:
            raise ServiceUnavailableError("The authorized course curriculum could not be loaded.") from error

        raw_topics = course.get("topics")
        topics = []
        if isinstance(raw_topics, list):
            for item in raw_topics:
                if not isinstance(item, dict):
                    continue
                topic_id = item.get("id")
                title = item.get("title") or item.get("name")
                if isinstance(topic_id, str) and topic_id.strip() and isinstance(title, str) and title.strip():
                    topics.append({
                        "id": topic_id,
                        "title": title.strip()[:160],
                        "unitId": item.get("unitId") or item.get("unit_id"),
                    })
        if not units or not outcomes:
            raise HTTPException(status_code=409, detail="This course has no complete unit and outcome curriculum to map.")

        provider = create_provider_if_configured(request)
        if provider is None:
            raise ServiceUnavailableError("Groq mapping suggestions are unavailable because the provider is not configured.")
        context = ExecutionContext(
            request_id=request.state.request_id,
            actor_id=str(authenticated.id),
            workflow_id="official_exam_mapping",
            course_id=str(payload.course_id),
        )
        unit_ids = {str(item["id"]) for item in units}
        topic_ids = {str(item["id"]) for item in topics}
        outcome_ids = {str(item["id"]) for item in outcomes}
        curriculum = {
            "course": {"id": str(payload.course_id), "code": course.get("code", ""), "title": course.get("title", "")},
            "units": units,
            "topics": topics,
            "course_outcomes": outcomes,
        }
        curriculum_text = json.dumps(curriculum, ensure_ascii=False, separators=(",", ":"))
        if len(curriculum_text) > config.max_input_characters - 1000:
            raise HTTPException(status_code=413, detail="The authorized curriculum exceeds the bounded mapping request limit.")
        questions = [question.model_dump(by_alias=True) for question in payload.questions]
        if sum(len(item["questionText"]) for item in questions) > 80_000:
            raise HTTPException(status_code=413, detail="Question text exceeds the bounded mapping request limit.")
        batch_limit = max(800, min(6000, config.max_input_characters - len(curriculum_text) - 1200))
        batches = []
        batch = []
        batch_chars = 0
        for question in questions:
            size = len(question["questionText"])
            if size > batch_limit:
                raise HTTPException(
                    status_code=413,
                    detail=f"Question {question['questionNumber']} is too long for bounded AI mapping; map it manually.",
                )
            if batch and (batch_chars + size > batch_limit or len(batch) >= 10):
                batches.append(batch)
                batch = []
                batch_chars = 0
            batch.append(question)
            batch_chars += size
        if batch:
            batches.append(batch)
        if len(batches) > 10:
            raise HTTPException(status_code=413, detail="This examination needs manual mapping or smaller question batches.")

        async def suggest_batch(items):
            prompt = json.dumps({
                "authorized_curriculum": curriculum,
                "questions": items,
            }, ensure_ascii=False, separators=(",", ":"))
            generation = await provider.generate([
                {
                    "role": "system",
                    "content": (
                        "Suggest syllabus mappings for the supplied official examination questions. "
                        "Return JSON only as {\"mappings\":[{\"question_number\":1,\"unit_id\":null,"
                        "\"topic_id\":null,\"outcome_id\":null,\"rationale\":\"...\"}]}. "
                        "Copy UUID identifiers exactly, without inserting spaces. Keep rationale concise and under 500 characters. "
                        "Use only exact IDs from authorized_curriculum. Return null when evidence is insufficient. "
                        "when a question contains an exact authorized topic ID or outcome code, use that item and "
                        "its linked unit. Prefer supported exact mappings over null; never guess or invent identifiers "
                        "or topics. Suggestions are unconfirmed and require faculty review."
                    ),
                },
                {"role": "user", "content": prompt},
            ], max_tokens=1600)
            try:
                validated = validate_mapping_suggestions(
                    generation.text, items, units, topics, outcomes,
                )
            except ValueError as error:
                raise HTTPException(
                    status_code=502,
                    detail="Groq returned invalid or unauthorized syllabus mappings. Map these questions manually.",
                ) from error
            if any(
                (item["unitId"] is not None and item["unitId"] not in unit_ids)
                or (item["topicId"] is not None and item["topicId"] not in topic_ids)
                or (item["outcomeId"] is not None and item["outcomeId"] not in outcome_ids)
                for item in validated
            ):
                raise HTTPException(status_code=502, detail="Groq returned a curriculum identifier that is not authorized.")
            return {"mappings": validated}

        async def run_suggestions():
            suggestions = []
            for items in batches:
                result = await context.run(
                    AgentId.KNOWLEDGE_GRAPH,
                    "Suggested course-specific syllabus mappings for faculty review.",
                    lambda items=items: suggest_batch(items),
                    fields=("mappings",),
                )
                suggestions.extend(result["mappings"])
            return {"mappings": suggestions}

        suggestions = (await Coordinator(None).learning_analysis_operation(context, run_suggestions))["mappings"]
        return {
            "courseId": str(payload.course_id),
            "examinationId": str(payload.examination_id),
            "mappings": suggestions,
            "confirmed": False,
            "agentSteps": [step.model_dump(mode="json") for step in context.steps],
        }

    @application.post("/api/v1/rag/search")
    async def rag_search(
        payload: RAGSearchRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        results, mode = await search_academic_documents(
            request, create_rag_repository(authorization, authenticated.id),
            payload.query, payload.limit, payload.course_id,
        )
        return {"results": results, "retrieval_mode": mode,
                "embedding_model": config.embedding_model if mode == "semantic" else None}

    @application.get("/api/v1/agents/status", response_model=AgentStatusResponse)
    async def agent_status(
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_any(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        rag_available = False
        if config.supabase_is_configured:
            try:
                repository = create_rag_repository(authorization, authenticated.id)
                await repository.search_keywords("connectivity", limit=1)
                rag_available = True
            except (ForbiddenError, ServiceUnavailableError):
                logger.info("RAG dependencies are not ready for the authenticated user")
        provider_ready = bool(config.provider_is_configured or request.app.state.provider_override)
        supabase_ready = config.supabase_is_configured
        agents = [
            AgentAvailability(
                agent_id=agent_id, name=definition.name, dependencies=definition.dependencies,
                status="available" if (
                    (supabase_ready or not definition.needs_database)
                    and (provider_ready or not definition.uses_groq)
                ) else "degraded",
            )
            for agent_id, definition in AGENT_REGISTRY.items()
        ]
        return AgentStatusResponse(
            agents=agents,
            available=[agent.agent_id for agent in agents if agent.status == "available"],
            unavailable=[agent.agent_id for agent in agents if agent.status != "available"],
            rag_available=rag_available,
            workspaces={name: list(agents) for name, agents in WORKSPACE_AGENTS.items()},
        )

    async def execute_coordinated_task(
        payload: AgentExecutionRequest,
        request: Request,
        authorization: str | None,
    ) -> AgentExecutionResponse:
        authenticated = await authenticate(authorization)
        if payload.task_type in {"assessment_generate", "assessment_evaluate"} and learning_repository_factory is None:
            raise ServiceUnavailableError("Legacy AI practice is disabled. Use the secure Assignment Generation workspace.")
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        provider = create_provider_if_configured(request)
        agents = create_learning_agents(authenticated.id, provider, authorization)
        coordinator = Coordinator(None, agents)
        try:
            workflow = await coordinator.execute(
                payload.task_type,
                context=ExecutionContext(
                    request_id=request.state.request_id, actor_id=str(authenticated.id),
                    workflow_id=payload.task_type, course_id=payload.course_id, topic=payload.topic,
                ),
                topic=payload.topic,
                message=payload.message,
                difficulty=payload.difficulty,
                learning_objectives=payload.learning_objectives,
                question_count=payload.question_count,
                question_format=payload.question_format,
                assessment_id=payload.assessment_id,
                answers=payload.answers,
            )
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        except LookupError as error:
            raise HTTPException(status_code=404, detail=str(error)) from error
        return AgentExecutionResponse(
            task_type=workflow.task_type,
            workflow_id=workflow.workflow_id,
            data=workflow.data,
            agent_steps=workflow.agent_steps,
        )

    @application.post("/api/v1/agents/execute", response_model=AgentExecutionResponse)
    async def execute_agent(
        payload: AgentExecutionRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        return await execute_coordinated_task(payload, request, authorization)

    @application.post(
        "/api/v1/agents/personalized-learning",
        response_model=AgentExecutionResponse,
    )
    async def personalized_learning(
        payload: CourseAgentRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        return await execute_coordinated_task(
            AgentExecutionRequest(task_type="personalized_learning", course_id=payload.course_id),
            request,
            authorization,
        )

    @application.get("/api/v1/agents/insights", response_model=AgentExecutionResponse)
    async def learning_insights(
        request: Request,
        course_id: str | None = Query(default=None, min_length=1, max_length=128),
        authorization: str | None = Header(default=None),
    ):
        return await execute_coordinated_task(
            AgentExecutionRequest(task_type="learning_analytics", course_id=course_id),
            request,
            authorization,
        )

    @application.get("/api/v1/agents/recommendations", response_model=AgentExecutionResponse)
    async def learning_recommendations(
        request: Request,
        course_id: str | None = Query(default=None, min_length=1, max_length=128),
        authorization: str | None = Header(default=None),
    ):
        return await execute_coordinated_task(
            AgentExecutionRequest(task_type="recommendations", course_id=course_id),
            request,
            authorization,
        )

    @application.post("/api/v1/agents/faculty/recommendations", response_model=AgentExecutionResponse)
    async def faculty_recommendations(
        payload: FacultyRecommendationRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_faculty(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        token = authorization.removeprefix("Bearer ").strip()
        repository_factory = application.state.learning_repository_factory
        repository = (
            repository_factory(config, authenticated.id)
            if repository_factory
            else SupabaseLearningRepository(config, token, authenticated.id)
        )
        await repository.get_faculty_course(payload.course_id)
        load_evidence = getattr(repository, "get_faculty_recommendation_evidence", None)
        if not callable(load_evidence):
            raise ServiceUnavailableError("The authorized faculty learning evidence service is unavailable.")
        evidence = await load_evidence(payload.course_id)
        agents = create_learning_agents(authenticated.id, authorization=authorization)
        context = ExecutionContext(
            request_id=request.state.request_id,
            actor_id=str(authenticated.id),
            workflow_id="faculty_recommendations",
            course_id=payload.course_id,
        )
        data = await context.run(
            AgentId.RECOMMENDATION,
            "Generated faculty recommendations from assigned-course academic and learning evidence.",
            lambda: agents.recommendation.recommend_faculty_class(evidence),
            fields=("courseId", "recommendations"),
        )
        data["explainability"] = await context.run(
            AgentId.EXPLAINABILITY,
            "Explained the evidence and limitations behind faculty recommendations.",
            lambda: agents.explainability.explain(
                {key: None for key in data},
                [{
                    "source": data["dataSource"],
                    "fields": ["published examination results and confirmed mappings",
                               "graded assignment submissions", "recorded student learning evidence"],
                }],
            ),
            fields=("evidence", "provenance"),
        )
        return AgentExecutionResponse(
            task_type="faculty_recommendations",
            workflow_id=context.workflow_id,
            data=data,
            agent_steps=context.steps,
        )

    @application.post(
        "/api/v1/agents/assessments",
        response_model=AgentExecutionResponse,
    )
    async def generate_practice_assessment(
        payload: AssessmentGenerateRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        return await execute_coordinated_task(
            AgentExecutionRequest(
                task_type="assessment_generate",
                course_id=payload.course_id,
                topic=payload.topic,
                difficulty=payload.difficulty,
                learning_objectives=payload.learning_objectives,
                question_count=payload.question_count,
                question_format=payload.question_format,
            ),
            request,
            authorization,
        )

    @application.post("/api/v1/agents/faculty/assessments")
    async def generate_faculty_assessment_draft(
        payload: FacultyAssessmentGenerateRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        authenticated = await authenticate_faculty(authorization)
        if not await limiter.allow(authenticated.id):
            raise HTTPException(status_code=429, detail="AI request limit reached. Please try again shortly.")
        repository_factory = application.state.learning_repository_factory
        if repository_factory:
            repository = repository_factory(config, authenticated.id)
        else:
            token = authorization.removeprefix("Bearer ").strip()
            repository = SupabaseLearningRepository(config, token, authenticated.id)
        provider = create_provider_if_configured(request)
        agents = create_learning_agent_services(provider, config, repository)
        context = ExecutionContext(
            request_id=request.state.request_id, actor_id=str(authenticated.id),
            workflow_id="faculty_assessment", course_id=payload.course_id, topic=payload.topic,
        )
        return await Coordinator(None, agents).faculty_assessment(
            context, agents.assessment, lambda: repository.get_faculty_course(payload.course_id),
            topic=payload.topic,
            difficulty=payload.difficulty,
            question_count=payload.question_count,
            bloom_level=payload.bloom_level,
        )

    @application.post(
        "/api/v1/agents/assessments/{assessment_id}/submit",
        response_model=AgentExecutionResponse,
    )
    async def evaluate_practice_assessment(
        assessment_id: UUID,
        payload: AssessmentSubmissionRequest,
        request: Request,
        authorization: str | None = Header(default=None),
    ):
        return await execute_coordinated_task(
            AgentExecutionRequest(
                task_type="assessment_evaluate",
                assessment_id=str(assessment_id),
                answers=payload.answers,
            ),
            request,
            authorization,
        )

    async def search_academic_documents(request, repository, query, limit, course_id):
        try:
            embeddings = await get_embeddings(request)
            items = await repository.search(
                await embeddings.embed_query(query), limit=limit, course_id=course_id,
            )
            if items:
                return items, "semantic"
        except ServiceUnavailableError:
            pass
        items = await repository.search_keywords(query, limit, course_id)
        if not items:
            # PostgreSQL requires every remaining term to match. Remove known
            # question framing without relaxing course or publication scope.
            keywords = re.sub(
                r"^(?:according to (?:the |my )?(?:handout|document|notes|course material)[,:]?\s+)?"
                r"(?:(?:what|who|which) (?:is|are|was|were)\s+(?:the\s+)?)?",
                "",
                query.strip(),
                flags=re.IGNORECASE,
            ).strip()
            if keywords and keywords != query.strip():
                items = await repository.search_keywords(keywords, limit, course_id)
        return items, "lexical"

    async def assignment_sources(request, authorization, actor, course_id, query):
        try:
            items, _ = await search_academic_documents(
                request, create_rag_repository(authorization, actor.id), query, 3, course_id,
            )
        except ServiceUnavailableError:
            return {}
        return {
            f"chunk:{item['chunk_id']}": {
                "title": item["document_title"][:180], "excerpt": item["content"][:600],
            } for item in items
        }

    register_assignment_routes(
        application, config, authenticate, limiter, create_learning_agents, create_provider_if_configured,
        assignment_sources,
    )
    return application


def _error_response(status_code: int, detail: str):
    from fastapi.responses import JSONResponse

    return JSONResponse(status_code=status_code, content={"detail": detail})


app = create_app()

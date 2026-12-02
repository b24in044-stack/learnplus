# Student Agent AI implementation plan

Phases 1–3 and Phases 4A–4B were implemented locally. Phases 4C–4F and 5–9 require explicit approval. Preserve the six layers and nine target agents, React UX, Node/Express, FastAPI, Supabase Auth, data and private Storage, and Groq-only generation. Use additive, reversible database changes if separately authorized. Test migrations on disposable data before any hosted operation. [Architecture audit](ARCHITECTURE.md)

## Phase 1 — Stabilization and existing bug fixes

| Item | Plan and outcome |
| --- | --- |
| Objective | Restore predictable runtime behavior and document the verified baseline. |
| Files | Learning repository, Supabase client and its auth/chat/RAG callers, recommendation and practice logic, Groq adapter, associated tests and root audit docs. |
| Database | Existing schema and records. |
| Dependencies | Local Node 24, Python 3.13 virtual environment and installed dependencies. Local Docker/Postgres needed for pgTAP. |
| Steps | Compile, trace happy and failure paths, fix missing-result handling, qualify recommendation evidence by course, serialize practice timestamps, validate malformed Groq results and rerun regression suites. |
| Acceptance | Missing records produce expected empty/denied/not-found behavior, genuine failures surface safely, and supported recommendations return without generation. |
| Tests | Compileall, pytest, npm test, lint, build and read-only health/connectivity probes. |
| Risks | Hosted schema drift and generic practice-record grants remain. |
| Free-tier feasibility | Existing resources suffice for tests and read-only connectivity. |

## Phase 2 — Alignment with exactly nine architectural agents

Implemented locally. The registry, compatibility routing and execution telemetry are documented in [AGENT_REGISTRY.md](AGENT_REGISTRY.md).

| Item | Plan |
| --- | --- |
| Objective | Align the runtime registry, status and execution metadata with the nine official names and UI labels with the six official layers. |
| Files | coordinator.py, main.py, schemas.py, agents/specialists.py, SettingsModal.tsx, mockData.ts and client types. |
| Database | None. Preserve historical trace metadata and handle legacy IDs when displaying it. |
| Dependencies | Phase 1 baseline and existing callers inventoried. |
| Steps | Define official IDs, map learning, assignment, examination, performance and research workflows to official agents, and preserve slash commands and payload compatibility. |
| Acceptance | Exactly nine official IDs and six layer names. Existing workspace actions route correctly. |
| Tests | Registry and status contract, legacy telemetry rendering and coordinator dispatch. |
| Risks | Older clients may rely on agent IDs and unavailable statuses. |
| Free-tier feasibility | Local logic and unit tests. |

## Phase 3 — Assessment Agent and complete assignment lifecycle

The privilege, RLS and grading gate passed against disposable local Supabase. The lifecycle is opt-in for a verified loopback stack. [Security remediation plan](SECURITY_REMEDIATION_PLAN.md)

| Item | Plan |
| --- | --- |
| Objective | Complete student-generated assignment configuration, attempt, submission, grading, persistence and result publication. |
| Files | agents/learning.py, learning_repository.py, schemas.py, main.py, server/api.js, AssessmentList, QuizRunner and QuizResultsView. |
| Database | Prefer extending existing assessment/submission structures. Add immutable attempt IDs, lifecycle fields and constraints where needed, and restrict answer and evidence writes to trusted operations. Preserve existing records and IDs. |
| Dependencies | Phase 2 contracts, approved schema and test Postgres. |
| Steps | Add topic selections, validate output, secure answer references, enforce ownership and valid state transitions, persist results before downstream enrichment, and allow safe retry of eligible work. Retain faculty assignment and draft review flows. |
| Acceptance | Incomplete or ungraded work stays outside completed evidence. Replays return consistent results and completed submissions survive analysis failure. |
| Tests | RLS and grant tests, answer secrecy, invalid attempts, deterministic grades, duplicate submits, provider outage and committed-result recovery. |
| Risks | Practice answer exposure and owner-write evidence currently require coordinated privilege and compatibility changes. |
| Free-tier feasibility | Deterministic grading costs no Groq calls. Bound generation and descriptive grading. |

## Phase 4 — Learner Intelligence Layer and adaptive learning

Phase 4A delivers trusted evidence and recovery. Phase 4B persists descriptive Student Modeling profiles. Phase 4C will own Knowledge Tracing and mastery. Analytics, recommendations and Learning Agent UI remain future work. [Evidence boundary](ARCHITECTURE.md#phase-4a-trusted-assignment-evidence)

| Item | Plan |
| --- | --- |
| Objective | Complete Student Modeling, Knowledge Tracing and Learning Analytics over authorized evidence. |
| Files | agents/learning.py, agents/adaptive.py, learning_repository.py, coordinator.py and analytics components. |
| Database | Reuse student_progress, learning_activity and student_agent_records. Consider an append-only evidence key and explicit preferences with owner policies. |
| Dependencies | Phase 3 committed/published evidence contract and topic mapping. |
| Steps | Compute preferences and engagement from explicit data, apply idempotent mastery updates, derive misconception signals from repeated graded errors, and retain distinct official and estimated metrics. |
| Acceptance | Only eligible published and graded work contributes to completed-assignment evidence. Empty/noisy records have explicit outcomes. |
| Tests | Old records, empty histories, cross-course and cross-tenant isolation, evidence replay and deterministic calculations. |
| Risks | Sparse evidence, incomplete concept coverage and pagination bias. |
| Free-tier feasibility | PostgreSQL and deterministic Python logic. |

## Phase 5 — LLM + RAG and educational document retrieval

| Item | Plan |
| --- | --- |
| Objective | Connect permission-aware indexing and retrieval to authorized curricula and documents. |
| Files | rag.py, embeddings.py, tutor.py, server/academic-repository.js, server/api.js and StudyMaterials. |
| Database | Reuse documents, document_chunks, private Storage and processing RPCs. Add source/version linkage only if required. |
| Dependencies | RLS review, supported source formats and an approved embedding environment. |
| Steps | Link eligible materials, enforce publication and answer-key release, process bounded files, track original page/chunk provenance, and surface evidence or unavailable states. |
| Acceptance | Relevant authorized passages reach Groq with valid citations. Unsupported or empty sources produce clear errors. |
| Tests | Malformed uploads, lifecycle/re-ingestion, deletion, tenant access, answer release, prompt injection and citation validation. |
| Risks | OCR and unsupported formats, embedding memory, untrusted retrieved content and storage quotas. |
| Free-tier feasibility | Existing Supabase Storage and local embeddings in a suitable environment. The free Render image currently disables embeddings. |

## Phase 6 — Persistent knowledge graph and vector retrieval

| Item | Plan |
| --- | --- |
| Objective | Persist authorized concept relationships and link graph evidence to documents. |
| Files | Knowledge Graph logic in agents/learning.py, learning_repository.py, rag.py and Supabase migrations. |
| Database | Evaluate additive concept and relation records with source provenance and tenant policies. Use existing pgvector. Compare Neo4j as the graph reference using synthetic curriculum. |
| Dependencies | Phase 5 source provenance and approved graph persistence decision. |
| Steps | Backfill explicit edges idempotently, verify graph traversal and scope, relate permitted chunks to concepts, and measure graph/vector relevance and latency. |
| Acceptance | Tenant-scoped durable graph with reproducible evidence and versioned relationships. |
| Tests | Backfill replay, edge uniqueness, cross-course permissions, deletion, vector dimensions and retrieval quality. |
| Risks | Ambiguous cross-course identifiers, orphaned edges and additional Neo4j synchronization/authorization. |
| Free-tier feasibility | Start with Supabase within database limits. AuraDB Free is suitable for a small isolated prototype. [Supabase pricing](https://supabase.com/pricing) · [AuraDB limits](https://neo4j.com/docs/aura/quotas-and-limits/) |

## Phase 7 — Personalized recommendations, explainability and tutor integration

| Item | Plan |
| --- | --- |
| Objective | Rank evidence-backed actions with clear rationale and tutor follow-through. |
| Files | coordinator.py, agents/learning.py, agents/adaptive.py, tutor.py, PersonalizedLearningPath and QuizResultsView. |
| Database | Reuse recommendations and evidence identifiers. Add provenance/version fields only if needed. |
| Dependencies | Phases 4–6 for trusted learner, graph and retrieval evidence. |
| Steps | Rank per course and concept, attach reasons and uncertainty, carry scoped concept context into Tutor, and preserve empty states when evidence is absent. |
| Acceptance | Each actionable recommendation traces to authorized evidence. Tutor follow-up opens with the correct context. |
| Tests | New and returning learners, completed/incomplete assignments, missing evidence, overlapping topics and forbidden courses. |
| Risks | Overstating evidence or exposing references after access changes. |
| Free-tier feasibility | Deterministic ranking and explanations. Groq used only when tutoring requires generation. |

## Phase 8 — Student and faculty portal integration

| Item | Plan |
| --- | --- |
| Objective | Bring completed workflows into existing portals while preserving design and role behavior. |
| Files | App.tsx, api.ts, assessment, tutor, learning path, analytics and InstructorWorkspace components. |
| Database | Reuse approved Phase 3–7 structures. |
| Dependencies | Stable API contracts, role verification and feature flags where required for migration. |
| Steps | Wire results and feedback, preserve legacy routes and portal navigation, show real sources and status, and test authenticated transitions across workspaces. |
| Acceptance | Student and faculty journeys pass with current login, data access and portal UX. |
| Tests | React component suites, role-based browser flows, unavailable and retry paths. |
| Risks | Cached state across users and stale portal responses. |
| Free-tier feasibility | Bundled React frontend and existing API infrastructure. |

## Phase 9 — Security, integration testing, performance and free-tier preparation

| Item | Plan |
| --- | --- |
| Objective | Prove access controls, data preservation and operational fit before any separately authorized deployment. |
| Files | Python and Node tests, Supabase pgTAP tests, frontend tests and deployment documentation. |
| Database | Test fresh and upgraded local schema, non-destructive rollback and backup/restore rehearsal. |
| Dependencies | Disposable Postgres/Docker, synthetic legacy data, approval for any later hosted test or publication. |
| Steps | Exercise tenant isolation and grading integrity, measure bounded queries and cold starts, validate hosted resource assumptions from official specs, and leave release artifacts local. |
| Acceptance | Required regression suites pass, documented failures are actionable, and local upgrade preserves data and permissions. |
| Tests | pgTAP, API/portal end-to-end, dependency/permission checks, build, startup and performance under configured limits. |
| Risks | Free-tier memory and size limits, cold start, provider quotas and local/hosted schema drift. |
| Free-tier feasibility | Plan within existing quotas, prove runtime footprint and preserve a degraded mode for optional RAG. |

## Phase 4 local integration

Phases 4C through 4G extend the secure assessment path with revision-scoped analysis and a student dashboard. Consult [project status](PROJECT_STATUS.md) for verification and open acceptance items. The hosted rollout still requires a separately authorized security review and migration.

## Phase 4 final dashboard work

The local interactive chart and cursor pagination work follows the existing trust boundaries. Current verification and outstanding Phase 4 acceptance checks are recorded in PROJECT_STATUS.md. Phase 5 still requires explicit approval.


## College-ready upgrade checkpoint

Audit, recovery-session stabilization and lexical RAG were implemented locally. The next open implementation areas are institutional account lifecycle, complete institutional hierarchy, Tutor and Exam preparation coverage, persistent graph, school portal integration and monitoring. APPLICATION_AUDIT_REPORT.md records current checkpoints and open acceptance gates.


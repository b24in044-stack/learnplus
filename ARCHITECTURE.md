# Student Agent AI architecture

Phase 2 architecture alignment, 26 November 2026. The six headings below are the official architectural layers. The mapping describes current code and flags where behavior differs from the target. Layer ownership is logical. React and Express keep their existing roles, FastAPI hosts the Python AI workflows, and Supabase provides Auth, PostgreSQL and private Storage.

## 1. User Interface Layer

All `src/` production modules belong here. `main.tsx`, `App.tsx`, `index.css`, `types/index.ts`, assets, `components/ui/` and `components/layout/` provide the shell, navigation and shared types and controls. `services/api.ts` is the browser API client, `services/supabase.ts` initializes browser Auth, `services/mockData.ts` supplies demo fixtures, `context/AuthContext.tsx` and `ApiStatusContext.tsx` manage session and availability, and `hooks/useAuthenticatedData.ts` manages authenticated loading.

| Workspace or component directory | Feature owner or dependency |
| --- | --- |
| Auth and registration | Supabase Auth, profile approval and institution onboarding |
| Student dashboard, courses | Course and enrollment data, progress, published outcomes, units, schedules, announcements and assignments |
| Tutor | Coordinator and Tutor. Learning mode uses Recommendation and Learner Intelligence. Exam mode uses Tutor and Assessment. Assignment and project help use Tutor. Performance mode uses Learning Analytics and Explainability. |
| Assessments | Assessment, official course assessments and AI practice |
| Analytics | Learning Analytics, Knowledge Tracing and evidence from official results and practice |
| Learning path | Recommendation, Knowledge Graph, Student Modeling, Knowledge Tracing and Explainability |
| Planner | Tasks and study sessions. Recommendation is the target for evidence-backed suggestions. |
| Materials | StudyMaterials and StudentAcademicRepositories use course documents, exam papers and released answer keys. Tutor uses retrieved passages where available. |
| Academic attendance | AttendanceWorkspace uses actual attendance data and role-scoped reports |
| Academic projects and research | ProjectResearchWorkspace uses projects, membership, milestones, documents and research workspaces. Structured research planning uses a deterministic Coordinator template. Chat research guidance uses Tutor. |
| Instructor | Assigned courses, roster, attendance, course resources, academic publishing, assignment grading and Assessment drafts |
| Admin | Institutions, assignments of users and faculty, department/branch setup, enrollment and reporting |
| Coding lab | Workspace shell with unavailable problem and execution APIs |
| Settings and layout | SettingsModal, Sidebar, Header, CommandPalette and NotificationDrawer expose configuration, navigation and notifications. Settings uses the six official architecture names and demo fixtures remain labeled as simulation. |

## 2. Multi-Agent Coordination Layer

| Official agent | Current implementation and target mapping |
| --- | --- |
| Coordinator Agent | `coordinator.py` classifies chat, dispatches tasks, assembles evidence and records execution steps. |
| Tutor Agent | `agents/tutor.py` builds bounded Groq prompts with history, educational evidence and retrieved passages. |
| Assessment Agent | `agents/learning.py` generates structured practice and faculty drafts, grades practice and delegates mastery updates to Knowledge Tracing. Existing SQL grades published assessments. |
| Student Modeling Agent | `agents/learning.py` builds an evidence-based learner profile. |
| Knowledge Tracing Agent | `agents/learning.py` estimates concept mastery from scored practice. |
| Learning Analytics Agent | `agents/learning.py` reports verified marks, server-graded assessments, AI practice and estimated mastery. |
| Knowledge Graph Agent | `agents/learning.py` builds a graph from explicit course topic relationships at request time. |
| Recommendation Agent | `agents/learning.py` selects practice and revision actions using learner and course evidence. |
| Explainability Agent | `agents/learning.py` returns evidence and limitations. Tutor citations use a separate retrieval path. |

The immutable registry in `agent_registry.py` defines the nine identities, handler responsibilities, dependencies and workspace mappings. The existing specialist classes select Tutor prompts for compatibility workflows. Runtime steps use canonical IDs, and RAG readiness remains a separate capability. `agent_execution.py` validates request-local context and handler result shapes, guards against nested cycles and logs actual steps. [Agent registry](AGENT_REGISTRY.md)

## 3. Learner Intelligence Layer

Student Modeling, Knowledge Tracing and Learning Analytics are the three capabilities here. Their agent entry points are in layer 2 and their current logic is in the corresponding classes in `agents/learning.py`. The profile uses authorized records, with explicit preferences generally absent from the selected profile fields. Mastery is derived from recorded practice evidence and does not cover every official assessment topic. Analytics separates official marks, platform assessments, AI practice and estimated progress. `agents/adaptive.py` computes the evidence-based tutoring handoff. Data comes through `learning_repository.py` and the Supabase learning RPC migration.

## 4. LLM + RAG Layer

`providers/{base,factory,groq,__init__}.py` define and construct the Groq-only generator. `embeddings.py` uses local Sentence Transformers, independently of text generation. `rag.py` handles extraction, chunking, processing state and retrieval. Tutor prompt assembly and citation checks connect layers 2 and 4. The existing stack supports PDF and text/Markdown extraction. Some upload paths support additional storage formats with no equivalent RAG extraction. The free container disables embeddings, so retrieval and ingestion are unavailable there. Material, exam and research repository records are broader than the currently indexed document corpus.

## 5. Knowledge & Data Layer

`server/supabase-repository.js` maps relational rows to legacy API field names. `server/academic-repository.js` reads academic repositories and restricts signed downloads. Python `database.py` reads chat history and appends turns, `learning_repository.py` reads learner records and writes practice and mastery, and the Supabase repository within `rag.py` maintains chunks and searches vectors. `server/branch-enrollment.js` prepares scoped, idempotent enrollment inserts.

These are the application-defined tables in `supabase/migrations/`, grouped by use. Every table below belongs to this layer.

| Use | Tables |
| --- | --- |
| Identity, institution and curriculum | profiles, institutions, institution_admins, departments, branches, regulations, academic_years, semesters, subjects, courses, enrollments |
| Course delivery and assignments | course_outcomes, course_units, lecture_schedules, announcements, assignments, assignment_submissions |
| Educational repositories and official results | course_materials, examination_papers, official_answer_keys, verified_subject_marks, semester_results |
| Assessments | assessments, assessment_questions, assessment_answer_keys, assessment_submissions |
| Learner evidence and planning | student_progress, engagement_events, learning_activity, recommendations, learning_path_nodes, tasks, planner_sessions, student_agent_records, private.assignment_evidence_claims, private.assignment_learning_evidence |
| Chat and vector corpus | conversations, messages, documents, document_chunks |
| Notifications, attendance and audit | notifications, attendance_sessions, attendance_records, audit_logs |
| Projects and research | project_categories, projects, project_members, project_milestones, project_updates, project_feedback, research_workspaces, research_sources, project_documents, project_milestone_history |

Supabase-managed auth.users backs profiles. storage.buckets and storage.objects back private course, student, submission and project files. SQL includes tenant and ownership helpers, profile triggers, assessment publish/submit, task completion, chat append, vector match and document processing transitions, plus mastery and learning-activity RPCs. The graph currently has no dedicated persisted nodes, edges or provenance catalog. The archived Supabase schema belongs to this layer as historical evidence. It contains older versions of profiles, courses, enrollments, student_progress, recommendations, assessments, assessment_questions, assessment_answer_keys, assessment_submissions, learning_path_nodes, planner_sessions, engagement_events and document_chunks, plus course_documents, chat_sessions, chat_messages and study_tasks. Active migrations are under `supabase/migrations/`.

## 6. System Infrastructure Layer

`server.js` hosts Express, rate limits, authentication and admin routes, demo fallback handlers and built React assets. `server/api.js` dispatches the production feature routes and contains grading and academic workflow logic. `server/supabase.js` sets up Supabase clients, trusted profile authorization, request context and audit handling. `server/ai-proxy.js` forwards authenticated AI requests. FastAPI `main.py` hosts the HTTP boundary and dependency wiring. `schemas.py`, `auth.py`, `supabase_client.py`, `config.py`, `errors.py`, `rate_limit.py` and `logging_config.py` support validation, authorization and runtime. Python package initializers hold packaging or exports. `ai_service/serve.py` and `scripts/start-free.py` launch processes, and `scripts/clean.js` removes build output. Root/Vite/TypeScript/Vitest, npm and Python package settings, environment examples, Supabase CLI config, Docker and Render manifests and deployment docs belong here. Tests map to the modules they exercise, with Supabase pgTAP files covering authorization and data boundaries. Previous architecture notes are historical where their layer names differ from this document.

### API ownership

HTTP transport belongs to layer 6. The table maps route families to the feature layers. Express paths are relative to `/api/v1`. Demo routes overlap production routes in `server/api.js`.

| Express route family | Methods and feature layer |
| --- | --- |
| /health, /auth/login, /auth/faculty-invite/validate, /auth/provision, /auth/logout, /me | GET health/me, POST auth actions. Layer 6. |
| /admin/institutions, /admin/institutions/setup, /admin/overview, /admin/course-assignments, /admin/courses | GET setup/overview/course assignments, POST institution and course creation, PATCH course assignment. Layer 5. |
| /admin/institutions/:institutionId | GET unassigned-users, students, academic-structure. POST departments, departments/:departmentId/branches, students/branch, students/:profileId/branch, students/:profileId/approve, courses/:courseId/students, assign-user and assign-department. Layer 5. |
| /me/notifications | GET list, PATCH :notificationId, POST read-all. Layer 5. |
| /me/academic-profile, /me/enrollments, /me/subjects, /me/courses, /me/courses/:courseId, /faculty/courses/:courseId/roster | GET. Layer 5. |
| /me/marks, /me/semester-results, /me/progress | GET. Layer 5 for official records and layer 3 for progress summaries. |
| /me/recommendations, /learning-path, /courses/:courseId/learning-path | GET stored/repository-backed recommendations and path. Layer 5, consumed by layer 1 alongside layer 2 AI workflows. |
| /me/tasks, /planner/sessions, /planner/optimize | GET/POST collections, PATCH item paths, POST optimize stub. Layer 5. |
| /chat/sessions, /chat/sessions/:sessionId/messages | GET/POST collections. POST messages points callers to the AI path. Layers 5 and 2. |
| /assessments, /assessments/:assessmentId, /courses/:courseId/assessments, /assessments/:assessmentId/submit | GET lists and details, POST publish and submit. Layers 2 and 5. |
| /courses/:courseId/assessments/generate, /faculty/assessments/generate | POST compatibility paths return unavailable. Active faculty generation uses /agents/faculty/assessments. Layer 2. |
| /documents, /courses/:courseId/documents, /documents/:documentId, /documents/ingest | GET list, POST course upload and ingestion, DELETE item. Layers 5 and 4. |
| /course-materials, /course-materials/:id, /course-materials/:id/download, /courses/:courseId/materials, /academic/{materials,question-papers,answer-keys} | GET collections and downloads including /academic/{kind}/:id/download, POST course upload, PATCH/DELETE material. Layer 5. |
| /me/announcements, /me/assignments, /courses/:courseId/academic-foundation, /courses/:courseId/{outcomes,units,schedules,announcements,assignments} | GET reads, POST course publishing. Layer 5. |
| /assignments/:id/{submission,submissions}, /assignment-submissions/:id | POST submission, GET submissions, PATCH grading. Layer 5. |
| /attendance, /attendance/{branches,report,summary}, /attendance/courses/:id/roster, /attendance/sessions, /attendance/sessions/:id | GET reads, POST session creation, PUT session records. Layer 5. |
| /projects, /projects/:id, /projects/:id/{members,documents,milestones,updates,feedback}, /project-documents/:id, /project-documents/:id/download, /project-milestones/:id, /project-milestones/:id/history | GET projects, members, documents, downloads and history. POST project and child creation, DELETE membership and document, PATCH milestone. Layer 5. |
| /research/workspaces, /research/workspaces/:id | GET/POST collection, PATCH item. Layer 5. |
| /agents/* | Authenticated proxy for FastAPI routes below. Layer 2. |
| /lab/problems, /lab/execute | GET and POST unavailable endpoints. Layer 6. |

FastAPI routes use these full paths or the indicated prefix.

| FastAPI routes | Methods and feature layer |
| --- | --- |
| /health, /health/provider, /health/providers, /docs, /redoc, /openapi.json and Swagger redirect | GET service/provider status and built-in API documentation. Layer 6. |
| /api/v1/agents/{status,insights,recommendations} | GET. Layers 2 and 3. |
| /api/v1/agents/{tutor,execute,personalized-learning,assessments,faculty/assessments,assessments/:assessment_id/submit} | POST. Layer 2. Execute includes learner modeling, tracing, analytics, graph, recommendations, assessment and research planning task dispatch. |
| /v1/chat, /api/v1/chat | POST aliases for tutor. Layer 2. |
| /api/v1/documents/ingest, /v1/documents/ingest, /api/v1/rag/search | POST. Layers 4 and 5. Direct search is a FastAPI route outside the Express proxy allowlist. |

### Additional gaps and defects

- Course graphs are assembled from embedded topics and explicit prerequisites. They lack durable cross-course identity, relation provenance and a link to document chunks. Recommendations and graph data can diverge from stored learning paths.
- The Coordinator resolves course authorization before retrieval or generation. Optional analytics and recommendation dependency failures appear as failed steps while a scoped Tutor response can still complete.
- Learning data included an unused profile column introduced by the institution migration. Selecting it could break learner reads on the reduced profile schema. The local fix uses the four existing identity/approval fields while retaining the approved-student check.
- Practice submission, mastery, activity and follow-up analytics span multiple operations. Retries and partial failures need explicit consistency tests and a stable submission contract. Repository list limits can truncate evidence.
- The Express proxy allowlist matches some assessment item paths with no corresponding FastAPI handler and excludes direct RAG search. The legacy assessment-generation routes and planner optimization are unavailable. Coding execution is also unavailable.
- Faculty material storage, the academic exam repositories and the vector corpus have separate lifecycle paths. Validate re-ingestion and deletion, tenant isolation, storage consistency, supported formats and citation provenance before joining them.
- The free launcher previously used private port 8100 even when the public Express PORT was also 8100. The local fix switches FastAPI and the proxy together to 8101 in that case.
- The checked-in schema is the basis of this audit. Prior docs describe deployed schema drift. Hosted migration state, Groq model availability and real RAG operation require separate verification.

### Request and evidence flow

```mermaid
flowchart TD
    UI["1. User Interface Layer<br/>React workspaces and API client"]
    SYS["6. System Infrastructure Layer<br/>Express, FastAPI and verified Supabase identity"]
    MS["2. Multi-Agent Coordination Layer<br/>Coordinator and eight peer agents"]
    LI["3. Learner Intelligence Layer<br/>Student Modeling, Knowledge Tracing, Learning Analytics"]
    LLM["4. LLM + RAG Layer<br/>Retriever, prompt builder and Groq"]
    DATA["5. Knowledge & Data Layer<br/>Supabase tables, private Storage, pgvector and current course graph"]
    UI -->|"Bearer token and workspace request"| SYS
    SYS -->|"Authorized AI route"| MS
    SYS -->|"Academic and portal APIs"| DATA
    MS -->|"Evidence and calculations"| LI
    LI -->|"Learner records"| DATA
    MS -->|"Generation or grounded tutor answer"| LLM
    LLM -->|"Scoped retrieval and source provenance"| DATA
    MS -->|"Validated result or agent steps"| SYS
    SYS -->|"JSON result"| UI
```

The React tutor calls the Express agent proxy. Express verifies the Supabase bearer token, applies role and rate limiting, and forwards the request and correlation ID. FastAPI verifies the token and trusted profile again. Coordinator selects the tutor workflow, retrieves history and authorized course evidence, and may retrieve passages. Tutor builds an augmented prompt, validates the response and citation references, and saves the turn through the conversation RPC. Recommendations use Coordinator → Student Modeling → Recommendation → Knowledge Graph and Explainability. This route calculates from learner records and published materials without a Groq completion. Learning-path fallback uses the personalized-learning composite route. Official assignments use Express → Supabase with faculty grading, while AI practice uses FastAPI → Assessment and Knowledge Tracing. These paths use separate tables and have different evidence semantics.

### Agent verification

Each agent is **Partially working**. The local tests use synthetic fixtures or mocked network responses and do not certify the hosted user journey. “Workspace” below identifies an existing connection or the missing direct integration.

| Agent | Coordinator, context, output and workspace verification |
| --- | --- |
| Coordinator Agent | Chat and execute dispatch exercised with test repositories. The coordinator selects known task types and emits validated response metadata. Real context comes from authenticated repositories. The canonical Coordinator step includes deterministic research-template execution. |
| Tutor Agent | Chat and document-grounded API tests cover bounded prompts, provider handling, citation filtering and persistence. Tutor workspace calls the proxy. Optional analytics failures can be recovered without bypassing course authorization. |
| Assessment Agent | Tests cover structured practice generation, deterministic MCQ grading, descriptive Groq validation, faculty drafts and storage mapping. Assessment list, runner, results and faculty workspace are wired. The official assignment lifecycle remains separate. |
| Student Modeling Agent | Execute and personalized-learning workflows use authorized profile, enrollment, activity and result records. Learning path consumes its composite output. Explicit preferences and institutional assignment evidence are incomplete. |
| Knowledge Tracing Agent | Tested on graded practice responses and via execute. Uses estimated mastery and evidence counts, with no verified misconception model. Learning analytics and recommendations consume derived evidence. |
| Learning Analytics Agent | Insights and personalized-learning workflows aggregate authorized progress, practice and verified marks. Analytics workspace consumes platform data. Official assignment completion and robust longitudinal analysis are pending. |
| Knowledge Graph Agent | Execute and course chat use an enrollment-scoped graph with explicit source edges. Unit tests exercise relationship assembly. No persistent graph or dedicated graph workspace. |
| Recommendation Agent | Recommendations API tested through Coordinator and actual Python repository code with a Supabase test double. Malformed evidence is excluded, and concept IDs are scoped to the matching course. The learning-path workspace uses composite recommendations. Faculty-graded assignments alone do not create mastery recommendations. |
| Explainability Agent | Coordinator attaches evidence, provenance categories and limitations to execution responses. Templates are generic, and item-level explanations and citation presentation are uneven across workspaces. |

### Assignment lifecycle audit

| Target steps | Current evidence and gap |
| --- | --- |
| 1–3. Configure, generate, validate and store | The student practice form selects course, a topic, difficulty, count and format. Groq-generated questions pass schema validation and persist as AI practice. Phase 1 fixed the non-JSON timestamp at this boundary. Faculty drafts require review. There is no unified multi-topic student assignment record. |
| 4–8. Attempt, submit, grade, persist and show results | QuizRunner starts the practice attempt. FastAPI checks ownership and course access, grades MCQ deterministically and requests rubric-based grading for descriptive items. Questions and submitted answers live in separate practice records. The UI renders returned results. Official assignments use faculty publishing, submission and returned grades through Express. Practice result persistence precedes downstream analysis. Coordinator can return a saved result after optional analysis fails. Recovery after activity or mastery writes fail inside assessment still requires Phase 3 work. A descriptive provider failure before scoring does not create a completed result. |
| 9–11. Admit completed evidence and update intelligence | The normal practice path writes scores before recording activity and mastery. Official assignments are absent from this pipeline. Stable replay, enforced provenance and a published/graded evidence gate across both workflows remain missing. |
| 12–14. Recommend, explain and tutor | The coordinator returns evidence-based practice recommendations and reasoning summaries, and the results view can start a tutor follow-up. Verified institutional assignment-to-concept mapping remains pending. |

### RAG, graph and security audit

- The grounded path is query → local embedding → course-scoped pgvector match → retrieved passages → augmented Tutor prompt → Groq → citation-filtered response. Empty retrieval stops grounded chat before a completion. Text/PDF document ingestion and vector behavior are covered by test doubles. Live embedding and vector search were outside this audit run.
- Curriculum topics and syllabus may be available as course metadata or uploaded documents. Notes, textbooks and lab manuals can be retrieved when uploaded in an extractable format and indexed. Previous exam papers and released answer keys are available via the educational repository, with no general automatic vector ingestion. LMS and discussion ingestion are absent. Quiz and assignment data use structured APIs and do not feed a general document index. Learner-specific academic context is loaded separately through trusted records.
- Existing controls include Supabase user and trusted role checks in both APIs, owner and enrollment filters, RLS policies, private buckets and signed downloads, MIME/type and size limits, and answer filtering in assessment API responses. Document text is treated as untrusted in prompts. Prompt instructions and citation validation reduce risk but do not prove semantic grounding or eliminate injection. Hosted RLS behavior requires database integration testing.
- The original student_agent_records owner policy allowed direct reads of practice answer references and writes to derived evidence. The Phase 3 migration revokes those grants. Phase 4A keeps its evidence and lease tables private and preserves the existing institutional answer-key policies. [Security remediation](SECURITY_REMEDIATION_PLAN.md)
- Groq uses server-only settings, configured model, bounded token counts, SDK timeouts, bounded 429 and transient 5xx retries, and safe error mappings. Assessment paths parse JSON and validate it independently. The live read-only catalog probe listed the configured model. Local tests cover malformed completion responses. A Phase 2 direct Groq completion passed with synthetic input.
- The legacy Render manifest describes private AI, Express and static frontend services. The free profile combines AI and Express and disables embeddings. Both manifests were inspected locally. Hosted runtime and capacity were outside this audit.
- Supabase pgvector is the default free-tier vector option because the schema and authorization are already present. Its Free plan lists 500 MB of database capacity, shared with academic and vector data. Neo4j remains the graph reference. AuraDB Free is suitable for a prototype with 200,000 nodes and 400,000 relationships, with a second authorization and synchronization boundary. Prefer a Supabase-backed explicit graph for the initial comparison and test Neo4j with synthetic curriculum data only after approval. [Supabase pricing](https://supabase.com/pricing) · [Neo4j limits](https://neo4j.com/docs/aura/quotas-and-limits/)

### Phase 3 secure practice lifecycle

The student sidebar has **Assignment Generation Agent** and **Learning Agent** entries under **AI AGENT NETWORK**. Assignment Generation uses the existing Coordinator and Assessment agents. Learning opens the existing learning-path workspace. The separate institutional assessments interface and faculty assignment routes retain their existing storage and grading flows.

The new Express/FastAPI route family is /api/v1/agents/assignments.

| Method and suffix | Behavior |
| --- | --- |
| GET /catalog | Authorized enrolled subjects and the course curriculum. |
| GET / | Up to 100 newest authorized assignments with number, state, publication time, score, accuracy and analysis status. |
| POST / | Validate course, topic choices and requested difficulty, then generate and persist 1–10 MCQs using Groq. The request ID is the stable assignment ID and supports generation retry. |
| GET /{id} | Resume the current owned assignment or read its published result. |
| PUT /{id}/draft | Save an editable answer map against its last revision. |
| POST /{id}/submit | Lock submitted answers, then grade and publish. |
| POST /{id}/publish | Retry grading and publication for a committed submission. |
| POST /{id}/ack | Acknowledge a rendered, published result and make its evidence eligible. |

PostgreSQL reuses student_agent_records with a new secure_assignments record type. A service-only database function scopes operations to the verified student and permitted enrollment. It serializes assignment numbers per student and locks rows around updates. A submission and its immutable answer map commit before a second transaction performs deterministic grading and publishes results atomically. If grading or publication fails, a resume returns the submitted state and the retry can complete publication. A repeated submission with an identical answer map returns the same attempt. A changed submission or stale draft revision returns a conflict.

Each question is worth one mark. Correct options are worth one mark. Incorrect or unanswered questions are worth zero, and the denominator includes all questions. An omitted question is unanswered. Unknown question/option identifiers and duplicate JSON members are rejected for the whole request. Question explanations and correct options appear only in the published result projection.

The browser sends a replay-safe acknowledgement after the published results have rendered. The acknowledgement only changes display and analysis metadata for an existing owned published result. It cannot supply grading fields. An Internet client can acknowledge a published result itself, so acknowledgement records a client claim and the database validates the underlying eligibility. The service-only evidence contract derives content from the committed record and is unavailable before acknowledgement. No Phase 4 analysis consumer is wired.

Groq receives bounded course metadata, available curriculum, published resource metadata, optional RLS-filtered document chunks and relevant weak topic identifiers. Evidence references must match supplied sources. Only chunk IDs represent retrieved passages. The Phase 3 feature flag defaults to false and activation requires a loopback Supabase API. Existing legacy AI practice mutation routes return 503 in real runtime. Stored records and safe legacy summary reads are preserved.

### Phase 4A trusted assignment evidence

Assignment publication and display acknowledgement still follow the Phase 3 API. Acknowledgement queues PENDING evidence and schedules a best-effort background extraction. The service-only evidence RPC checks the approved student's ownership and current course access, and requires persisted results with ordered submission, grading, publication and acknowledgement timestamps.

The Knowledge & Data Layer stores one private evidence row per assignment record and question. Each row includes the student, assignment number and ID, course, subject, question, validated topic when available, difficulty, selected answer, correctness, marks, publication timestamp and AI-practice provenance. Extraction checks the response against the submitted answer and the topic against the persisted curriculum snapshot. It reads committed grader output, excludes the answer key and makes no Groq request. Institutional marks stay on their existing data paths.

Evidence status progresses from NOT_ELIGIBLE to PENDING and PROCESSING, then to COMPLETED or FAILED. A two-minute lease and per-claim token prevent overlapping workers and fence out expired ones. Evidence insertion and the COMPLETED transition commit together under the assignment row lock. Failure changes analysis status only. COMPLETED means the trusted evidence is available to Learner Intelligence, and no mastery or recommendation processing has run.

The server-side repository reads one assignment, pages through eligible assignments, pages through subject-topic evidence and reads analysis status. The trusted local recovery command is python -m ai_service.evidence_worker STUDENT_UUID with an optional --assignment-id ASSIGNMENT_UUID. It can resume queued, failed or expired processing. No recurring worker or new student-facing analysis UI runs in Phase 4A.

### Phase 4B Student Modeling

The existing Student Modeling Agent builds an AI-practice profile from Phase 4A question evidence. The Knowledge & Data Layer reuses the private student_agent_records storage with record type learning_profiles and key trusted_assignment_model. The payload holds the evidence revision, profile update status, last successful profile and stage timestamp. The legacy current profile row retains its existing API contract. Its explicitly stored preferences can be read when no explicit preference list is recorded in profiles.metadata.

The profile contains the student ID, authorized course-subject pairs, calculation version and database publication timestamp. Aggregate fields include distinct completed assignment count, answered and total question counts, correct, incorrect and unanswered counts, marks, accuracy and evidence count. Subject and topic outputs retain difficulty counts and stable assignment/question references. Recent assignment summaries and historical aggregates derive from completion timestamps. Assignment engagement reports recorded completion and answered-question counts and latest completion time. Study duration and unstated preferences are left unknown.

| Calculation | Rule |
| --- | --- |
| Accuracy | 100 multiplied by correct questions divided by all graded questions. Unanswered questions remain in the denominator. A zero denominator yields null. |
| Marks | Sum obtained marks and maximum marks independently from question accuracy. A heavier question contributes more marks while representing one observation. |
| Scope | Enrollment is rechecked on every snapshot. Subjects aggregate their authorized courses. Topics are grouped by student, course, subject and topic ID. General questions contribute to assignment, subject and overall totals. |
| Descriptive classifications | Strong at 80% or above, developing at 50% to below 80%, and weak below 50%. Each group needs at least three questions from two assignments by default. Smaller groups return INSUFFICIENT_EVIDENCE. |
| Trend | Compare the most recent half of assignments, capped at three by default, against earlier assignments. Each cohort must independently meet evidence minima in the same course, subject, topic, difficulty and maximum-mark stratum. Apply the same minimum sample weight per stratum to both cohorts. A change of at least five percentage points is improving or declining by default. No supported matched group yields INSUFFICIENT_EVIDENCE. |

FastAPI settings PROFILE_STRONG_ACCURACY, PROFILE_DEVELOPING_ACCURACY, PROFILE_MIN_QUESTIONS, PROFILE_MIN_ASSIGNMENTS and PROFILE_TREND_CHANGE control thresholds. Acknowledgement triggers Phase 4A extraction and then Student Modeling, with canonical telemetry for the actual model update. The service-role model RPC takes a per-student transaction lock shared by evidence inserts. It fingerprints authorized course scope, committed evidence, preferences and calculation configuration. A save only publishes against the same revision, and concurrent workers reuse the first saved result. A stale writer recalculates against the new revision. A failed or interrupted refresh leaves assignments and Phase 4A evidence status intact. The trusted local recovery command also refreshes the model. There is no continuously scheduled model worker.

Existing authenticated Coordinator requests with task_type student_modeling return an additive data.assignmentProfile and assignmentProfileUpdateStatus when secure assignments are enabled on local Supabase. An optional course_id yields a scoped view and leaves the overall stored profile intact. Trusted agent methods expose one assignment, overall, subject, course/topic, recent history, strengths and weaknesses, and update status. The profile RPC has no browser-role grant, and the browser API accepts no score, preference or profile payload. Neither the calculations nor the write path call Groq.

Phase 4C can consume the authorized profile and immutable question evidence. It needs its own idempotent tracing update and provenance, with course-scoped concept identifiers. Descriptive profile classifications represent observed practice performance.

## Phase 4 practice analysis

The existing Learning Agent workspace reads scoped snapshots from `private.learning_analysis_runs`. The Coordinator workflow builds Student Modeling, Knowledge Tracing, Learning Analytics, Recommendation and Explainability outputs after trusted evidence commits. The existing six layers and nine canonical agents remain. See [Learner Intelligence](LEARNER_INTELLIGENCE.md) and [Learning analysis workflow](LEARNING_ANALYSIS_WORKFLOW.md).
    
## Phase 4 interactive Learning Agent

The workspace renders assignment accuracy over time, subject performance, concept mastery distribution, topic performance classifications, individual assignment topics, and persisted mastery history. Native SVG and HTML use the existing layout and controls. Line charts keep at most 30 points in the DOM per page. Mastery distribution counts authorized curriculum topics without eligible observations as Not Started. Topics with eligible but unanswered evidence have no estimate and do not enter the donut.

History uses the separate authenticated cursor endpoint. The completed assignment list can change pages and filters independently of the all-evidence chart snapshot. The dashboard also reads an AI practice summary separately from institutional marks.


## College-ready upgrade checkpoint

Supabase password recovery now survives profile restoration and token refresh. The LLM + RAG Layer supports a PostgreSQL keyword route over authorized active document generations. Ingestion can store lexical-only chunks with an explicit mode and absent embedding. The Tutor displays a keyword attribution for fallback citations. The Assessment generation path can use the same authorized sources. This adds no architectural layer or canonical agent.


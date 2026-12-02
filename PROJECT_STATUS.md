# Student Agent AI project status

Phases 1–3 were implemented locally on 26 November 2026. The project uses React/TypeScript, Express, FastAPI, Supabase and Groq. Phases 4A and 4B were implemented locally. Phases 4C through 4G now have a local implementation. See the acceptance status below. [Architecture](ARCHITECTURE.md) · [Implementation plan](IMPLEMENTATION_PLAN.md)

## Confirmed errors and fixes

| Issue | Finding and resolution |
| --- | --- |
| Reported indentation error | The current learning repository compiled. No indentation edit was needed. |
| Supabase missing-row errors | The installed client can return None from maybe_single(). Python auth, conversation and document paths previously dereferenced it. The learning repository already guarded None but accepted other unexpected results inconsistently. Shared decoding now distinguishes missing rows from invalid response shapes, and existing database error mappings remain in effect. |
| Recommendations HTTP 500 paths | The authenticated route builds a student profile and reads mastery and course data. A null score raised TypeError, and malformed records could abort the workflow. A map keyed only by concept ID could associate evidence with the wrong course. Both were corrected, along with validation of finite scores and positive evidence counts. The historical hosted error was not replayed against live student records. |
| Practice assessment generation | The stored payload contained a Python datetime, which the database client's JSON encoder could not serialize. The timestamp is now written as an ISO 8601 string. |
| Groq malformed response | A successful response with missing completion-object attributes could raise AttributeError. The adapter now maps this to a safe provider error. |

Recommendations were exercised through FastAPI and the coordinator with the actual Python learning repository and a Supabase test double. Empty history produces an empty result. Valid graded practice evidence produces course-matched suggestions even when optional academic records are absent. A completed institutional assignment alone produces no recommendation because there is no authorized assignment-to-mastery pipeline. The Phase 3 and 4 plan covers that gap.

The previous pass had already corrected the legacy profile projection, duplicated chat service construction, stale chat fixtures and the combined launcher's public/private port collision. The expanded Phase 1 tests build on that baseline.

## Modified files in this pass

- `ai_service/app/supabase_client.py`, `learning_repository.py`, `auth.py`, `database.py`, and `rag.py` for Supabase response handling.
- `ai_service/app/agents/learning.py` and `ai_service/app/providers/groq.py` for evidence selection, JSON persistence and provider errors.
- `ai_service/tests/test_learning_repository.py`, `test_auth_database.py`, `test_rag.py`, `test_learning_agents.py`, and `test_providers.py` for regression coverage.
- `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`, and `PROJECT_STATUS.md`.

The checkout has no Git metadata at the workspace or project root. The file list reflects the edits made during this pass.

## Features and agent status

Locally verified surfaces include the Express and FastAPI health endpoints, trusted profile and role checks with fixtures, assessment grading, evidence-backed recommendations, mocked citation-grounded chat, and the React/Node regression suites. Live service checks reached Supabase and Groq's model catalog.

| Agent | Status and scope |
| --- | --- |
| Coordinator Agent | Partially working. Verified canonical dispatch and execution reporting. |
| Tutor Agent | Partially working. Chat, citations and persistence tested with doubles. Live completion and vector grounding unverified. |
| Assessment Agent | Partially working. Practice and faculty drafts tested. Unified assignment lifecycle and private practice storage are incomplete. |
| Student Modeling Agent | Partially working. Authorized profile and activity aggregation tested. Preferences and institutional assignment signals are incomplete. |
| Knowledge Tracing Agent | Partially working. Practice mastery tested. Misconception detection and replay-safe institutional evidence are absent. |
| Learning Analytics Agent | Partially working. Evidence separation tested. Official assignment and deeper engagement analysis are incomplete. |
| Knowledge Graph Agent | Partially working. Course graph assembly tested. Durable graph and graph provenance are missing. |
| Recommendation Agent | Partially working. Endpoint regressions pass for four student scenarios. Institutional assignment linkage remains missing. |
| Explainability Agent | Partially working. Tested evidence summaries. Granular recommendation and source presentation are incomplete. |

Known unavailable paths include planner optimization, coding lab execution and superseded assessment-generate routes. Free-profile RAG remains disabled. The generic practice-record grants still expose the student's own stored answer references and allow edits to derived evidence outside the API's filtering. A coordinated privilege and compatibility change is required. Academic history and marks should remain separate from AI practice.

## Test commands and actual results

| Command or probe | Result |
| --- | --- |
| `../.venv/Scripts/python.exe -m compileall -q ai_service scripts` | Passed. |
| `../.venv/Scripts/python.exe -m pytest -q --tb=short` | 124 passed. One Starlette TestClient dependency deprecation warning. Includes agent integration tests. |
| `npm test` | 98 Vitest tests in 16 files and 69 Node tests passed. |
| `npm run lint` | Passed TypeScript checking. |
| `npm run build` | Passed production build. |
| `../.venv/Scripts/python.exe -m ai_service.serve` with a local temporary port | /health returned HTTP 200 with Supabase connected. /health/provider returned HTTP 401 without a student token, as designed. |
| `node server.js` with production env and a local temporary port | /api/v1/health returned HTTP 200 with Supabase connected. |
| Configured Supabase profiles probe | Read-only connectivity succeeded. |
| Configured Groq SDK model-list probe | Read-only connectivity succeeded and the configured model was listed. |
| `supabase test db --local` | Blocked by ECONNREFUSED on 127.0.0.1:54322. Docker's Linux engine named pipe was absent. |

Live user-specific workflows, RLS enforcement against real Postgres, model generation and embedding/vector behavior were not verified. No production services, database records, Render manifests, credentials, package versions or deployment state were changed.

## Next phase

After approval, Phase 4C can consume Phase 4A observations and the scoped Phase 4B Student Modeling profile. Keep mastery estimates in their separate provenance and status boundary. [Security remediation plan](SECURITY_REMEDIATION_PLAN.md)

## Phase 2 implementation and verification

The canonical registry reports exactly nine agents. The definitions, workspace compatibility rules, handlers, Mermaid diagram and communication contracts are in [AGENT_REGISTRY.md](AGENT_REGISTRY.md). Settings presents the six official layers. Existing routes, commands, portal navigation and the three core learner-intelligence capabilities were retained.

Coordinator records actual nested and top-level executions with canonical IDs and separate workflow IDs. Validated request context carries the authenticated actor and scoped academic identifiers. The personalized learning path reuses the validated tracing result in analytics. Optional dependency errors are visible in traces and can leave tutoring or committed practice results usable. Fatal provider and authorization errors retain the existing HTTP behavior. Historical chat displays the known legacy prompt adapters under canonical names while keeping the stored records intact.

Knowledge Tracing rejects foreign courses and skips malformed legacy estimates. Performance profile summaries are read-only. Practice profile refreshes preserve stored preferences when a trusted preference field is absent. No new direct answer-key access or database grant was introduced. The checked-in owner grants and writable mastery/activity RPCs still require coordinated remediation and a verified security gate. [Security remediation plan](SECURITY_REMEDIATION_PLAN.md)

### Phase 2 files

| Area | Modified files |
| --- | --- |
| FastAPI and agents | ai_service/app/agent_registry.py, agent_execution.py, coordinator.py, main.py, schemas.py, logging_config.py, agents/learning.py, agents/specialists.py |
| Express | server/api.js |
| React and client | src/components/settings/SettingsModal.tsx, src/components/tutor/AITutorWorkspace.tsx, src/services/api.ts, src/services/mockData.ts, src/types/index.ts |
| Tests | ai_service/tests/test_agent_registry.py, test_api.py, test_coordinator.py, test_five_agents.py, test_learning_agents.py, src/services/api.behavior.test.ts |
| Documentation | ARCHITECTURE.md, IMPLEMENTATION_PLAN.md, PROJECT_STATUS.md, AGENT_REGISTRY.md, SECURITY_REMEDIATION_PLAN.md |

### Phase 2 checks

| Check | Result |
| --- | --- |
| Python compileall and pytest | Compilation passed. 133 tests passed with the existing Starlette TestClient deprecation warning. |
| npm test | Final standard run passed 99 frontend tests in 16 files and 69 Node tests. An earlier run hit two UI timeouts at the default five-second limit. The 20-second CLI rerun and the final default run both passed. |
| npm run lint and npm run build | TypeScript check and production build passed. |
| FastAPI and Express health | /health and /api/v1/health each returned HTTP 200 from local processes, with read-only Supabase connectivity. |
| Live Groq | One direct smoke completion with synthetic text returned nonempty validated output. Application workflow tests used test doubles. |
| Local pgTAP | Blocked. PostgreSQL refused connections on 127.0.0.1:54322 and the Docker Linux engine named pipe was absent. |

Hosted user-specific workflows and live vector retrieval remain unverified. No production services or Render configuration were modified. No database migrations, student data changes, pushes or deployments occurred.

## Phase 3 secure assignment verification

The new student workspace supports authorized subject and topic selection, validated Groq MCQs, draft save and resume, explicit submission, deterministic grading, published results, history and a replay-safe display acknowledgement. The learning analysis status stays separate, with no Phase 4 consumer.

The disposable local Supabase gate passed. Direct PostgREST requests using a student JWT could not read private payloads, update derived evidence or invoke restricted RPCs. The FastAPI lifecycle smoke used two synthetic student accounts and a question-provider fixture. A separate live Groq request returned one validated four-option question using synthetic curriculum. No real learner context was sent by that smoke.

| Check | Result |
| --- | --- |
| Python compileall and pytest | Passed. 143 tests, with the existing Starlette TestClient deprecation warning. |
| npm test | Passed. 101 frontend and 70 Node tests. |
| npm run lint and npm run build | Passed. |
| supabase test db --local | Passed. 31 pgTAP checks in four files. |
| python -m scripts.test_local_assignments | Passed with real local Supabase Auth and PostgREST and a synthetic Groq response fixture. |
| Native PostgreSQL 18 fixture and concurrency checks | Passed legacy row preservation, privilege denials, grade and acknowledgement replay, concurrent numbering, and result preservation when analysis fails. |
| Local FastAPI and Express health | Both returned HTTP 200 with local Supabase connectivity. |
| Live Groq generation | Passed with synthetic curriculum and no student data. |

Phase 3 added Python assignment contracts, repository and routes, the Assignment Workspace and its TypeScript contracts, regression tests and the service-only lifecycle migration. The fresh Supabase bootstrap exposed ambiguous outer-column references in the November project RLS migrations. Those references were qualified, and the existing pgTAP membership assertion now checks both actual primary-key columns. Institutional assessment and assignment routes remain separate.

The feature flag defaults to false and the API requires a loopback Supabase URL. For local development use a verified local Supabase project, matching browser and backend credentials in transient environment settings, and SECURE_ASSIGNMENTS_ENABLED=true for FastAPI. A logged-in student needs an enrolled course linked to a subject. Existing legacy AI practice write routes return an explicit unavailable response. No hosted migration, repository push or deployment occurred.

## Phase 4A trusted learning evidence

Phase 4A stores one private evidence row per graded question after an eligible assignment is acknowledged. The acknowledgement schedules extraction. A trusted repository and a local recovery command handle status, scoped reads and retries. Lease fencing, the assignment row lock and the question uniqueness constraint protect recovery and concurrent processing. Published grades stay available on failure. COMPLETED denotes evidence materialization, with downstream modeling and analysis tracked separately.

| Verification | Actual result |
| --- | --- |
| Python compileall and pytest | Passed. 145 tests, with the existing Starlette TestClient deprecation warning. |
| Assignment Workspace frontend regression | Passed. 2 tests. |
| Supabase migration and pgTAP | Applied locally. All 55 checks passed across five files, including 24 evidence checks. |
| Local Auth, PostgREST and FastAPI smoke | Passed. Synthetic users exercised publication, acknowledgement, denied direct RPC use, scoped evidence reads, and two competing workers with one evidence row per question. Assignment generation used a test fixture. Evidence processing made no Groq calls. |

| Area | Phase 4A files |
| --- | --- |
| Application | ai_service/app/assignment_evidence.py, ai_service/app/assignment_routes.py, ai_service/evidence_worker.py |
| Database | supabase/migrations/202611280001_trusted_assignment_evidence.sql |
| Verification | ai_service/tests/test_assignment_evidence.py, supabase/tests/database/assignment_evidence.test.sql, scripts/test_local_assignments.py |
| Documentation | ARCHITECTURE.md, IMPLEMENTATION_PLAN.md, PROJECT_STATUS.md, SECURITY_REMEDIATION_PLAN.md |

No local verification blockers remain. Recovery after interruption is available through the trusted local command. No continuously scheduled processor runs in this phase. The migration was applied only to the disposable local Supabase database. No existing student records or hosted services were changed in Phase 4A.

## Phase 4B Student Modeling

The canonical Student Modeling Agent now persists a versioned AI-practice profile from committed Phase 4A evidence. The separate profile row, scoped snapshots and revision-checked publication preserve legacy profiles, published results and Phase 4A status. Acknowledgement schedules the update after evidence materialization. The existing trusted local recovery command can retry failed profile publication. The existing Coordinator student_modeling contract adds a trusted assignment profile, with read-only course views and service methods for individual assignments, subjects and topics. [Formulas and API](ARCHITECTURE.md#phase-4b-student-modeling)

| Verification | Actual result |
| --- | --- |
| Python compileall and pytest | Passed. 156 tests, with the existing Starlette TestClient deprecation warning. |
| Local Supabase migration and pgTAP | Applied locally. 72 tests across six files passed, including 17 new model checks. |
| Local Auth, PostgREST and FastAPI smoke | Passed with synthetic students. Verified automatic refresh, Coordinator retrieval, denied direct profile RPC writes, isolated profiles, and concurrent publication with a stable timestamp and no duplicate evidence counts. |
| Frontend and Node | Source untouched in this phase. Suites were not rerun. |

| Area | Phase 4B files |
| --- | --- |
| Backend | ai_service/app/agents/learning.py, ai_service/app/student_profile.py, ai_service/app/student_profile_repository.py, ai_service/app/learning_repository.py, ai_service/app/assignment_routes.py, ai_service/app/config.py, ai_service/evidence_worker.py, ai_service/.env.example |
| Database | supabase/migrations/202611280002_student_assignment_model.sql |
| Verification | ai_service/tests/test_student_profile.py, supabase/tests/database/student_assignment_model.test.sql, scripts/test_local_assignments.py |
| Documentation | ARCHITECTURE.md, AGENT_REGISTRY.md, IMPLEMENTATION_PLAN.md, PROJECT_STATUS.md |

No local verification blockers remain. The profile runs under the existing secure local assignment gate. No hosted data or existing student records were changed. The subsequent Phase 4 work adds revision-scoped Knowledge Tracing and independently persisted analysis stages.

## Phase 4C–4G local implementation

| Stage | Implemented | Verification |
| --- | --- | --- |
| 4C | Course-scoped tracing, difficulty-weighted estimates, separate evidence sufficiency, longitudinal assignment history and recurring-difficulty signals. | Calculation regressions exercise scope, ordering, weighting and unanswered records. |
| 4D | Scoped individual and aggregate performance, assignment distributions, difficulty and topic breakdowns and comparable trends. | Calculation regressions verify distinct accuracy, marks and mean assignment-score denominators. |
| 4E | Deterministic practice priorities and explanations backed by trusted references. The planner can use explicit same-course prerequisite links. | Rule and evidence-reference checks run locally. A separate synthetic live Groq call succeeded. |
| 4F | Student Learning Agent dashboard, result navigation, eligible individual analysis, mastery filters, tutoring and practice actions, polling and explicit retry. | Component tests exercise empty state, failure recovery and navigation. |
| 4G | Private revision storage, service-role RPC, fenced claims, persisted stage checkpoints and replay protection. | Disposable local Supabase and synthetic student lifecycle checks. |

### Files modified

- FastAPI and worker: `ai_service/app/agents/learning.py`, `ai_service/app/assignment_routes.py`, `ai_service/app/config.py`, `ai_service/app/coordinator.py`, `ai_service/app/learning_analysis.py`, `ai_service/app/student_profile_repository.py`, `ai_service/app/trusted_tracing.py`, `ai_service/evidence_worker.py`.
- Express and React: `server.js`, `src/App.tsx`, `src/components/assessments/AssignmentWorkspace.tsx`, `src/components/learning-path/LearningIntelligence.tsx`, `src/services/api.ts`, `src/types/learningAnalysis.ts`.
- Database and checks: `supabase/migrations/202611280003_learning_analysis_runs.sql`, `supabase/tests/database/assignment_evidence.test.sql`, `ai_service/tests/test_learning_analysis.py`, `src/components/learning-path/LearningIntelligence.test.tsx`, `scripts/test_local_assignments.py`.
- Documentation: `ARCHITECTURE.md`, `AGENT_REGISTRY.md`, `IMPLEMENTATION_PLAN.md`, `PROJECT_STATUS.md`, `SECURITY_REMEDIATION_PLAN.md`, `LEARNER_INTELLIGENCE.md`, `LEARNING_API_CONTRACT.md`, `LEARNING_ANALYSIS_WORKFLOW.md`.

### Open acceptance items

Generated MCQs do not have comparable distractor identities, so repeated wrong responses support difficulty signals only. The workspace history uses the existing 100-assignment list limit. Overall metrics use all eligible authorized evidence and controlled analysis reads can still target an older assignment by ID. The existing institutional dashboard summaries were not changed. Full-browser workflow and long-history load verification remain open. Hosted rollout requires a separately authorized review. No hosted data or production configuration changed.


### Local verification results

- Python compilation succeeded. Python regression suite passed 160 tests.
- The frontend passed 104 Vitest tests and Express passed 70 Node tests. TypeScript checking and the Vite production build succeeded.
- Disposable Supabase passed 82 pgTAP assertions in six files, including claim fencing, write privilege restrictions and preservation of published grades.
- The assignment-to-learning integration used real local Auth, PostgREST and SQL with a synthetic assessment provider. It exercised publication and acknowledgement gates, cross-student denial, aggregate and individual reads and concurrent processing.
- Both FastAPI and Express health checks confirmed local Supabase connectivity. A separate live Groq generation smoke test used synthetic academic text and did not submit student records.
- Overall status is partial until the open acceptance items are closed.


## Phase 4 interactive dashboard checkpoint

Six chart implementation and keyset history are in place. The disposable database migration applied successfully. pgTAP passed 88 checks. Traversal using 25-row pages over 100, 500 and 1,000 synthetic published rows took 15.52, 42.83 and 100.42 ms respectively inside PostgreSQL. Ownership, course withdrawal and role grants were verified.


### Changes and verification

- React: src/components/learning-path/LearningCharts.tsx, LearningCharts.test.tsx, LearningIntelligence.tsx, LearningIntelligence.test.tsx, src/components/dashboard/StudentDashboard.tsx and StudentDashboard.test.tsx, src/services/api.ts and src/types/learningAnalysis.ts.
- Express and FastAPI: server.js, server/ai-proxy.js, tests/ai-proxy.test.js, ai_service/app/assignment_repository.py and ai_service/app/assignment_routes.py. Browser verification exposed an object-only JSON validation bug. The gateway and browser API now preserve valid arrays from the assignment catalog and list routes.
- Database and tests: supabase/migrations/202611280004_assignment_history_pages.sql, supabase/tests/database/assignment_evidence.test.sql, ai_service/tests/test_learning_analysis.py, scripts/test_local_assignments.py and scripts/test_learning_browser.py.
- Documentation: PROJECT_STATUS.md, ARCHITECTURE.md, IMPLEMENTATION_PLAN.md, LEARNER_INTELLIGENCE.md, LEARNING_API_CONTRACT.md and LEARNING_ANALYSIS_WORKFLOW.md.
- Screenshots: browser-artifacts/learning-agent-desktop.png and browser-artifacts/learning-agent-mobile.png.

Python compilation and the 163-test suite passed. The 107-test frontend suite, 71 Node tests, TypeScript check and production build passed. Local Auth and PostgREST verified that student JWTs cannot call the service-only history RPC. The database suite also covered cross-student reads, enrollment withdrawal, claim fencing and result preservation. Both live local health endpoints confirmed Supabase connectivity.

The real Edge run used local Supabase and a synthetic question provider. It passed authentication, two assignments with deterministic grading, display acknowledgement, automatic charts and dashboard reads, induced analysis failure and retry, individual and overall analytics, Tutor and preselected Practice actions, and a 390-pixel layout check. The desktop and mobile screenshots came from that synthetic session.

| Assignments | SQL traversal | Python analytics and tracing | Peak Python allocation |
| ---: | ---: | ---: | ---: |
| 100 | 15.52 ms | 60.0 ms | 817 KiB |
| 500 | 42.83 ms | 261.6 ms | 4,049 KiB |
| 1,000 | 100.42 ms | 757.2 ms | 7,897 KiB |

The Python measurements include allocation tracing and use three synthetic question observations per assignment. SQL timings cover all 25-row pages, without network latency. The 1,000-point chart test verifies a 30-point DOM limit and keyboard selection on the next chart page.

### Canonical agents

| Agent | Phase 4 verification |
| --- | --- |
| Coordinator | Routed the secure assessment and learner analysis workflows with canonical telemetry. |
| Assessment | Browser verified fixture-based generation, deterministic grading, result publication and acknowledgement. |
| Tutor | Browser verified authorized course and topic navigation. The separate Tutor generation path was outside this final run. |
| Student Modeling | Updated after each trusted evidence revision. |
| Knowledge Tracing | Persisted course-scoped estimates and charted their history. |
| Learning Analytics | Verified individual and overall metrics, dashboard refresh and long-history calculations. |
| Recommendation | Displayed evidence-driven actions and authorized practice navigation. |
| Explainability | Displayed cited evidence and recovered when its stage was deliberately cleared and retried. |
| Knowledge Graph | Existing explicit curriculum relationships remain available. The persistent graph remains assigned to Phase 6. |


Authenticated FastAPI first-page timings on local Supabase were 1,812.5 ms at 100 assignments, 2,456.0 ms at 500 and 1,817.6 ms at 1,000. These single measurements include authentication and PostgREST round trips and do not measure hosted throughput. Browser verification used two assignments. The 1,000-point render bound was verified separately in the chart regression.


### Phase 4 completion

Phase 4 is complete for the local acceptance scope. The final Edge run passed all six chart surfaces, keyboard selection, tooltip and legend interactions, assignment status filtering, mobile width, two assessment-to-learning revisions, retry recovery and authorized Tutor and Practice navigation. Its application request log contained no HTTP errors and its runtime log contained no uncaught browser exceptions. The direct browser session used synthetic assignments. Local stress checks were run separately from this two-assignment browser scenario.

The application retains exactly six architectural layers and nine canonical agents. The existing loopback gate still controls access to the secure assessment workflow. Phase 5 awaits explicit approval. No hosted database, production configuration or deployment was changed.

## 29 November 2026 continuation checkpoint

### Completed

- Local disposable Supabase reset and migration dependency repair: all migrations, including the Coding Lab and persistent Knowledge Graph migrations, apply successfully.
- 95 pgTAP checks pass locally.
- Private Storage buckets for course materials, student documents, student submissions and project documents are verified as private with 10 MB limits.
- Synthetic local institution, roles, academic hierarchy and enrollment records were prepared.
- Faculty roster database route was repaired: it verifies course ownership and institution, then reads active approved student enrollments.
- Account lifecycle migration and activation/deactivation route are implemented and audited.
- Coding Lab database tables, five-language UI controls and submission recording are implemented.
- Coding execution is explicitly unavailable; no arbitrary code is executed inside Node or FastAPI.
- Persistent Knowledge Graph tables and an authorization-checked `sync_knowledge_graph` RPC were added.
- RAG extraction, lexical fallback, citations, bounded chunking and provider failure behavior remain implemented and tested.
- 108 frontend tests, 72 Node tests, 164 Python tests, TypeScript and production build pass.

### Partial or blocked

- Live Groq completion: provider and local health connectivity are configured, but no live completion key was available and no model response is claimed.
- Live RAG: extraction and authorized lexical retrieval are implemented, but embeddings are disabled and end-to-end faculty upload-to-student retrieval is not browser-verified.
- Browser cross-role workflow: login UI loaded; synthetic full browser journeys remain dependent on local Supabase/Express environment and role execution.
- Admin historical agent monitor: existing request telemetry is available, but there is no complete historical administrator monitoring surface.
- Coding Lab execution: requires a separately operated Judge0/Piston or equivalent isolated provider with network restrictions and quotas.

### Pending hosted migration review

Apply the following migration sequence to hosted Supabase only after an authorized backup and separate migration approval:

`202611280007_account_lifecycle.sql`

`202611280008_project_policy_recursion.sql`

`202611290001_coding_lab.sql`

`202611290002_knowledge_graph_persistence.sql`

No hosted migration or deployment was performed. No production records were changed.

## Final integration continuation

### Verified additions

- Added DOCX extraction and private DOCX Storage MIME support.
- Added a Knowledge Graph API client and interactive Learning Agent graph view with concept selection, zoom, Tutor navigation and targeted practice.
- Added live `/agents/status` data to the administrator workspace.
- Repaired conversation table privileges and ownership policies so Tutor persistence can use the existing conversation schema.
- Synthetic Edge browser acceptance passed the assignment/evidence/chart/mobile/Tutor/practice workflow.
- 165 Python tests, 108 frontend tests, 95 pgTAP checks and TypeScript/build pass.

### Live infrastructure blockers

- Groq: no live key is available in the current shell and no hosted synthetic authorization was used. Live completion remains unverified.
- Embeddings: disabled; semantic pgvector retrieval is unverified. Lexical PostgreSQL retrieval is implemented.
- DOCX is extraction-supported and unit-tested, but faculty-to-student live document upload/browser retrieval was not run against a complete synthetic institutional session.
- Full admin/faculty/student cross-role browser verification is partial; the existing synthetic student Edge learning workflow is verified.
- Judge0/Piston and isolated code execution are not configured.

### Deployment decision

Local acceptance is partial and not production-ready. Hosted Supabase and deployment remain blocked by explicit operational approval, live credentials and isolated browser/e2e infrastructure.

## Final local acceptance checkpoint — 29 November 2026

This is the latest source of truth and supersedes earlier completion and blocker statements above where they conflict. Work remained on the existing six-layer architecture and nine canonical agents; no deployment, GitHub push, or hosted database modification occurred.

### Confirmed fixes in this continuation

- Faculty root-URL routing now selects the faculty workspace instead of loading the student dashboard and returning 403s. Browser reload now opens the assigned-course roster without browser console or page errors.
- Faculty Service Status now reads the authenticated `/agents/status` endpoint instead of displaying a hardcoded “not configured” message. Local faculty browser verification displayed all nine canonical agent IDs as `available` and RAG as available.
- The agent-status endpoint accepts any active, approved application role while preserving profile checks. Targeted auth tests cover student, faculty, admin, and administrator access to the nine-agent response.
- The Faculty Portal Course Documents view now supports PDF/DOCX/TXT/MD uploads and calls the existing ingestion endpoint. Focused UI tests cover success and processing-failure feedback; no end-to-end upload-to-student-Tutor browser acceptance has been run since this wiring was added.
- Express, FastAPI and Vite development now fail closed on hosted Supabase URLs. Explicit production configuration remains supported; automated tests cover loopback, hosted-development rejection and production allowance.
- The institution-code HTML pattern compiled and accepted/rejected the expected values in Chromium.
- Resource-specific faculty payload validation, notification event deduplication (migration 009), and Coding Lab execution-unavailable wording remain in place.

### Local/browser evidence and open workflow gaps

- Local Admin browser setup created a synthetic institution, department, branch, faculty/student assignments, course and enrollment. Faculty login showed its assigned course and one real local roster row. Student login/dashboard and enrolled course were observed in the preceding acceptance pass.
- Local Postgres has two synthetic announcements, one assignment, one notification of each type, one attendance session with one `present` record, one student project with one milestone, and one Coding Lab submission with status `unavailable`.
- The preceding browser acceptance uploaded a faculty syllabus through the backend/private-Storage boundary; at that time it remained `UPLOADED`. The Faculty Portal upload-to-ingestion control has since been wired and has focused UI regression coverage, but its complete live indexing and student Tutor retrieval path is not yet verified.
- Student attendance history after marking, project document upload/feedback, assignment submission and grading in this cross-role account set, and notification receipt/read state remain unverified.
- Coding execution remains disabled; no submitted code ran. The database row records an unavailable result, not a fabricated pass/fail.
- Four local private buckets (`course-materials`, `student-documents`, `student-submissions`, `project-documents`) were verified with `public=false` and 10 MiB limits.
- Synthetic data remains only in the disposable local Supabase stack for reproducibility. No hosted academic data was changed.

### Groq, RAG and agent status

- The local backend environment has `GROQ_API_KEY` configured with model `qwen/qwen3.8-27b`; the isolated FastAPI health response reports Groq configured, embeddings available, RAG configured and local Supabase connected. The embedding model is `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions); its loaded service process had a 540 MiB working set at one point-in-time sample. Retrieval latency was not benchmarked in this pass. Prior synthetic live Groq Tutor and structured-MCQ smoke checks passed; no new generation was sent in this final verification pass.
- Prior local synthetic PDF/DOCX extraction, chunking, vector persistence, semantic and lexical retrieval, citations and document-grounded Tutor checks passed. This does not close the Faculty Portal upload-to-Tutor integration gap.
- All nine IDs are returned as `available` by the local status endpoint. That is dependency/readiness telemetry, not evidence that each agent executed a separate live workflow. Python fixture/integration tests cover coordinator and specialist flows; a full live all-agent institutional sequence remains unverified.
- The prior synthetic Edge learner workflow verified the six Learning Agent charts and learner-intelligence path. This continuation did not repeat the complete workflow with live Groq.

| Canonical agent | Latest evidence | Remaining acceptance |
| --- | --- | --- |
| Coordinator | Local coordinator integration tests and learner workflow | Full live cross-role collaboration |
| Tutor | Prior live synthetic Groq smoke and local synthetic RAG/citation checks | Faculty-uploaded source grounding through the portal |
| Assessment | Prior live structured-MCQ smoke; local assessment/grading tests | Full current cross-role generate-submit-publish browser journey |
| Student Modeling | Local persistence/worker tests and prior synthetic learner workflow | Production data workflow |
| Knowledge Tracing | Local persistence/calculation tests and prior charts | Full live institutional lifecycle |
| Learning Analytics | Six charts and local synthetic analytics verified | Current full-role browser rerun |
| Knowledge Graph | Persistent PostgreSQL implementation and UI; migration tests | Full live curriculum graph workflow |
| Recommendation | Evidence-backed local recommendation tests/workflow | Full cross-role live evidence chain |
| Explainability | Evidence/citation local workflow and retry tests | Full live institutional evidence chain |

### Final regression totals

| Suite | Result |
| --- | --- |
| Frontend | 118 passed (21 files) |
| Node | 77 passed |
| Python | 171 passed (two upstream deprecation warnings) |
| Supabase pgTAP | 102 passed (10 files) |
| TypeScript and production build | Passed |

All 35 current migrations are applied to local Supabase. The root `.env` references hosted Supabase and lacks `SUPABASE_SECRET_KEY`/`SUPABASE_SERVICE_ROLE_KEY`; the isolated test processes used local CLI credentials through process overrides. `.env*` is ignored by `.gitignore`, but this checkout has no Git metadata, so tracked-secret status cannot be verified.

An earlier local account-provisioning attempt sent a local CLI key to the hosted Auth URL; the endpoint returned HTTP 401 and no write succeeded. It was not repeated. No credential rotation is evidenced. Hosted migration review, hosted backup/restore verification, production browser acceptance and deployment remain blocked; stop before any hosted write.



## 30 November 2026 remediation checkpoint

Faculty indexing and Tutor grounding passed through the running app APIs against disposable local Supabase and live Groq. The indexed draft stayed out of student retrieval until the faculty member published it. Semantic search, lexical search, document citation, and duplicate request handling were exercised. Project guide selection, review, feedback and assignment history also passed through the app APIs. The focused Edge run passed administrator sign-in and monitoring, student guide selection and planner on desktop and mobile, faculty approval, student display of the feedback, and visible faculty indexing and publication badges. The wider browser matrix remains open. The planner returned evidence-based activities within a provided 15-minute budget. Coding Lab persisted a synthetic submission with execution unavailable. See [the audit report](APPLICATION_AUDIT_REPORT.md) for test evidence, coverage limits, and changed files.

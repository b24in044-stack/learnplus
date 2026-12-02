# College-ready application audit

| Area | Status | Evidence and gaps |
| --- | --- | --- |
| Authentication | Partial | Existing Supabase login and role checks retained. Recovery session dismissal corrected. College-wide deactivation, identifier enforcement and three-role browser acceptance remain open. |
| Institutional hierarchy | Partial | Institution, department, branch, enrollment and course structures exist. Regulation, year transitions, sections and complete identifier coverage remain open. |
| Student portal | Partial | Phase 4 verified the local assignment-to-learning workflow and six charts. Full official results, announcement and profile coverage still require acceptance checks. |
| Faculty and administration | Partial | Existing authorized course, materials, enrollment and student approvals remain. Marks import confirmation, audit history and browser acceptance need completion. |
| Agent coordination | Working for the existing local workflow | Phase 4 verified canonical telemetry, evidence revisions, deterministic grading and targeted practice. Exam preparation and cross-portal use remain partial. |
| Document retrieval | Partial | Existing vector ingestion and retrieval plus authorized keyword retrieval and model-free PDF, text and Markdown ingestion. Complete formats, SHA-256/versioning and faculty-to-student end-to-end verification remain. |
| Knowledge Graph | Partial | Existing explicit curriculum relationships. Persistent nodes, edges, governance and interactive UI remain open. |
| Agent monitor | Missing | Existing request telemetry is not the requested historical administrator monitor. |
| Deployment | Unverified | Checked-in Render configurations remain. Hosted rollout and institution-wide capacity are outside local acceptance. |

The existing six-layer architecture and nine canonical agent identities remain. The Phase 4 benchmark is recorded in PROJECT_STATUS.md. This upgrade has not met college-ready acceptance.

## 29 November 2026 implementation checkpoint

| Area | Current status | Verified result |
| --- | --- | --- |
| Supabase migrations | Working locally | All 28+ migrations reset and applied on disposable local Supabase. 95 pgTAP checks passed. One duplicate migration prefix was corrected by renaming the project-policy migration. |
| Storage buckets | Working | Course materials, student submissions, student documents and project documents are private and limited to 10 MB. |
| Synthetic institution data | Working locally | Synthetic admin, faculty and student Auth profiles plus institution, department, branch, year, semester, subject, course and enrollment rows were prepared. |
| Account lifecycle | Working | Approval and active/deactivated account checks exist in Express and FastAPI; admin activation/deactivation route is institution-scoped and audited. |
| Faculty roster | Working locally with demo fixture | Demo faculty roster now returns an explicit fixture row. Real mode verifies assigned course, institution and approved active enrolled profiles. |
| Attendance | Working in implementation/tests | Faculty-only creation/save and student read paths retain tenant/course authorization. PostgREST and static regressions pass. |
| Projects | Working in implementation/tests | Project, team, milestone, private document and faculty feedback routes retain institution and owner authorization. |
| Coding Lab | Implemented with execution unavailable | Problem/test/submission tables, five-language starter support and explicit unavailable execution contract are present. No arbitrary code executes in app processes. |
| RAG extraction and lexical search | Working | PDF, text and Markdown extraction, bounded chunking and authorized PostgreSQL full-text retrieval are implemented and tested. Embeddings remain disabled until a supported local model environment is configured. |
| Groq | Provider configured, live completion unverified | Live completion requires an authorized key not present in the redacted environment. Synthetic provider/unit tests and provider failure handling pass. |
| Knowledge Graph | Persistent implementation added | Explicit course concepts and prerequisite edges can be synchronized through an authorization-checked PostgreSQL RPC. |
| Admin/agent health | Partial | Admin routes and existing agent status telemetry are implemented. Historical admin monitoring and full hosted browser acceptance remain open. |
| Browser workflow | Partial | Login UI and desktop layout loaded; full cross-role synthetic login/e2e remains blocked by external role and credentials setup. |

The hosted Supabase project was not modified. Hosted migration review and deployment remain separately required.

## 29 November 2026 final integration checkpoint

| Segment | Status | Actual verification |
| --- | --- | --- |
| Supabase | Working locally | Migration reset applied through the DOCX and conversation migrations. 95 pgTAP checks pass. |
| Groq | Not live-verified | Provider health reported configured in the existing process, but the current shell has no key and no authorized live synthetic hosted token was available. No live completion is claimed. |
| RAG and documents | Lexical working; semantic unverified | PDF/TXT/Markdown extraction and authorized PostgreSQL search pass. DOCX extraction support and private-bucket MIME configuration were added. Embeddings remain disabled. |
| Knowledge Graph | Implemented and UI-wired | PostgreSQL persistence, authorization RPC, Learning Agent SVG graph, concept selection, zoom controls, Tutor navigation and targeted practice navigation are implemented. |
| Browser workflow | Student learning flow verified | Edge synthetic assignment generation, grading, acknowledgement, evidence refresh, six charts, mobile layout, Tutor and practice navigation passed. |
| Faculty/Admin/Attendance/Projects | Partial to implementation-complete | Existing database routes and security tests pass; full cross-role browser acceptance remains blocked from a complete credentialed institutional run. |
| Agent health | Implemented | Admin UI now reads the live `/agents/status` response and does not display hardcoded health. |
| Coding Lab | Submission persistence verified | Execution remains explicitly unavailable; no arbitrary code executes in app processes. |
| Security | Working for local scope | 95 pgTAP checks and 47 Express route/security tests verify isolation boundaries and protected grants. |

Latest regression totals: 108 frontend tests; 73 Node tests in the final corrected run (47 Express plus 26 supporting Node tests); 165 Python tests; 95 pgTAP checks; TypeScript and production build pass. The synthetic Edge learning workflow passed.

## Final infrastructure and browser acceptance — 29 November 2026

This checkpoint supersedes the earlier status statements above where they conflict. Verification was limited to isolated local services and disposable local Supabase. No hosted migration, deployment, or push was performed.

| Segment | Latest result | Evidence and remaining gap |
| --- | --- | --- |
| Local Supabase | **Verified locally** | All 35 current migrations are applied to the local stack; `supabase migration list --local` confirms the local history. 102 pgTAP assertions passed in 10 files. Four required Storage buckets are private with 10 MiB limits. Hosted migration state was not queried. |
| Groq | **Configured; live smoke previously passed** | `GROQ_API_KEY` is present and `GROQ_MODEL=qwen/qwen3.8-27b`; local FastAPI health reports the Groq provider configured. The earlier synthetic Tutor and structured-MCQ live smoke passed, but was not repeated during this final local acceptance. No production-provider acceptance is claimed. |
| Embeddings/RAG | **Local backend ready; faculty workflow wired, end-to-end pending** | The isolated FastAPI health check reports embeddings and RAG configured with `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions). Prior local synthetic PDF/DOCX ingestion, chunking, vector/lexical retrieval, and citation-grounded Tutor checks passed. The Faculty Portal Course Documents view now accepts PDF/DOCX/TXT/MD, stores material and calls document ingestion; focused UI tests cover successful indexing and visible failures. A new full faculty-upload-to-student-Tutor browser run was not performed. The loaded AI process previously measured about 540 MiB working set; no retrieval-latency benchmark was recorded in the recent acceptance. |
| Admin | **Partially browser-verified** | Synthetic admin created local institutional structure and course/enrollment setup. Account lifecycle and scope rules have automated coverage. Full activation/deactivation and all academic-management actions were not browser-verified. |
| Faculty | **Partially browser-verified** | Faculty login, assigned `SYN-101`, one-student roster, assignment creation, announcement/notification persistence and live status view were checked locally. A faculty root-URL routing defect and the misleading hardcoded service status were fixed. Grades, materials indexing, submissions/grading, and the complete announcements workflow remain incomplete. |
| Attendance | **Write path locally verified** | One synthetic session and one `present` record exist in local Postgres; faculty marking was observed in the browser. The student post-save history/percentage/shortage view was not rechecked. |
| Projects | **Partial** | Browser created one synthetic student project and one milestone; both rows were verified locally. Project document upload was not completed; feedback, mentor/team and submission-history workflows remain unverified. |
| Coding Lab | **Submission-only** | A synthetic problem was displayed and a Python submission was recorded with `unavailable` status. Database confirms the submission; no code was executed. No isolated Judge0/Piston service is configured. |
| Nine canonical agents | **Dependency status verified; full collaboration partial** | The authorized local `/agents/status` response returned all nine canonical agent IDs as `available` and `rag_available=true`. This reports dependency readiness, not nine independent live agent executions. Automated agent/coordinator regressions pass; the full all-agent institutional workflow was not completed live. |
| Browser and charts | **Partial local acceptance** | Admin/faculty/student synthetic account journeys exercised portions of institutional setup and learning. The prior synthetic Edge learner workflow verified all six charts, desktop/mobile layout and learner-intelligence flow. This final pass verified faculty root routing and status UI with no browser console/page errors after the fix; it did not cover every role/action combination. |
| Security and credentials | **Local checks only** | `.env*` is ignored except `.env.example`; server secret key variables are absent from the root `.env` and were supplied only to isolated processes from local Supabase. No Git metadata exists here, so previously tracked-secret status cannot be established. No credential rotation is evidenced. |

### Final regression results

- Frontend: **113 passed** across 20 Vitest files.
- Node: **74 passed**.
- Python: **170 passed** (two existing Supabase client deprecation warnings).
- Supabase pgTAP: **102 passed** across 10 files.
- TypeScript check and Vite production build: **passed**.
- Local Vite, Express and FastAPI health checks: **HTTP 200 / healthy**, connected to local Supabase; FastAPI also reported provider, embeddings and RAG configured.

An earlier test-account provisioning request mistakenly sent a local Supabase CLI key to the hosted Auth URL; the hosted endpoint rejected it with HTTP 401 and no account/database write succeeded. No further hosted requests were made. Assess the local key exposure and rotate only if deemed necessary; no rotation is claimed.

## Additional local verification — current continuation

- Added fail-closed Supabase target checks: Express and FastAPI reject non-loopback Supabase URLs outside explicit production/test modes; the Vite development client rejects hosted Supabase URLs before creating a client. Unit tests cover local, hosted-development and production configurations. No credentials or URL values are logged by these checks.
- Faculty document upload now calls the existing private course-material upload and ingestion APIs. This is implementation and regression-test evidence, not proof of a live upload, indexing, authorization-filtered retrieval or student Tutor response.
- Regression suites: **118 frontend tests** across 21 files passed in the full run; the focused frontend guard/faculty tests passed again after the final guard refinement (**7 tests**). The complete Node suite passed **77 tests**, and **171 Python tests** passed with two upstream Supabase client deprecation warnings. **102 pgTAP checks** passed across 10 files on the local stack. TypeScript check and production build passed after the final code changes.
- No new live Groq request, embedding-memory/latency benchmark, or full cross-role browser workflow was performed. Prior synthetic live Groq and RAG results remain historical evidence only. Hosted Supabase was not queried or modified.

**Acceptance decision:** local acceptance is partial; production readiness is **not verified**. Faculty upload-to-Tutor end-to-end, complete student/faculty/admin browser workflows, student-side post-save attendance, project file handling, isolated code execution, hosted migration verification, and live production checks remain open. The six architectural layers and nine canonical agents are unchanged.


## 30 November 2026 local remediation

The Faculty Portal used Express to forward the indexing request and its original user token correctly. FastAPI used the student-only Tutor auth dependency on the ingestion route. It now admits active, approved faculty and checks the authenticated owner, the linked material and private object, the allocated course, and matching institution before indexing. Student Tutor generation retains its student-only authorization. The existing processing-generation lock and atomic chunk promotion remain in use. Repeated indexing of a faculty document with the current model returns the existing result. An uploaded or failed document can be retried. Indexing state and publication are separate. Faculty can upload a draft, publish it, or unpublish it through the existing document card.

The project database already had `guide_id`, but the project form and create endpoint had no way to populate it. Faculty review requires that assignment. The project form now offers the active, approved faculty allocated to courses in the student's authorized enrollment. The owner or a same-institution administrator may update the guide for the project's linked course. The database enforces the eligible guide and writes audit history and notifications in the assignment transaction. Projects now show feedback returned by the review API and expose submission and review actions for milestones through the existing role-scoped API. Existing projects retain their data. A legacy project without a linked course has no eligible option in the new control.

The planner now ranks recorded weak topics and uses enrolled course topics, explicit prerequisites, protected practice mastery, available assessment performance, explicitly entered study time, the selected course, a recognized Tutor preference and future published assignment deadlines when available. It shows a reason and estimated duration with Tutor or practice navigation. It returns an empty plan when there is no qualifying evidence.

### Local evidence

- The faculty upload and ingestion APIs returned HTTP 201 and 200. MiniLM indexed the private text handout and the student semantic search matched it. The lexical PostgreSQL RPC returned the same published material. The enrolled student could not retrieve the indexed draft before publication. An outside student was denied course search and unallocated faculty could not index it. Repeated indexing left the active generation unchanged.
- An enrolled student's request through the Express Tutor gateway produced a live Groq response containing the synthetic value `AZURE-614`. The response cited the uploaded Larkspur handout by its document ID. A later repeat reached the API gateway timeout with HTTP 504, so provider-path latency remains an acceptance item.
- The student chose a guide using the application API. The allocated faculty member saw the project, approved it, and the student's detail response showed the guide and feedback. Unallocated faculty was rejected as a requested guide and was unable to review. The database recorded the assignment in audit history. An administrator changed the course allocation and reassigned the guide through the app API. The new guide gained access and the previous guide received HTTP 404. No guide assignment was seeded for this workflow.
- The planner returned Loops with a 40% recorded mastery score and kept the activity within an explicitly provided 15-minute budget. An outside student was denied the same course focus.
- Coding Lab returned Python and JavaScript starter content and only the visible test case. A JavaScript submission was saved with status `unavailable`. The endpoint returned HTTP 503, and no source code ran.
- Tutor request telemetry reported Coordinator, Knowledge Graph, Learning Analytics, Knowledge Tracing, and Tutor steps. The prior local assignment lifecycle emitted Assessment, Student Modeling, Knowledge Tracing, Learning Analytics, Recommendation, Explainability, and Coordinator completion telemetry. Those executions span two workflows. A single fresh browser journey combining all nine with live generation remains an acceptance requirement.
- The final focused Edge run passed administrator sign-in and agent monitoring, student sign-in and guide selection, planner output on desktop and mobile, faculty sign-in and review approval, faculty display of the indexed and published handout, and student display of the approval. An earlier attempt discovered that the frontend did not display the feedback returned by the project API. The final run confirmed the rendering fix.
- Local regression evidence includes 118 frontend tests, 77 Node tests, 171 Python tests, 102 pgTAP tests, TypeScript checking, and the production frontend build. The first post-change student browser rerun passed login and the first published grade, then timed out waiting for the eligible assignment count. A later run timed out waiting for the assignment form to open a generated attempt. No runtime exception appeared in either trace. The earlier full six-chart browser journey passed before remediation. The complete current student, faculty, and administrator matrix remains open, including browser account lifecycle, attendance and notification flows, and a continuous all-agent journey with live generation.

### Source and migration changes

- FastAPI ingestion and repository scope checks in `ai_service/app/main.py` and `ai_service/app/rag.py`.
- Project workflow, publication and planner API in `server/api.js`, client methods in `src/services/api.ts`, and document type in `src/types/index.ts`.
- `src/components/instructor/InstructorWorkspace.tsx`, `src/components/instructor/InstructorWorkspace.test.tsx`, `src/components/academic/ProjectResearchWorkspace.tsx`, and `src/components/planner/StudyPlanner.tsx`.
- `202611300001_project_guide_assignment.sql` and `202611300002_course_material_publication.sql`, applied to disposable local Supabase.
- `scripts/test_remediation_local.py` and browser harness support in `scripts/test_learning_browser.py`. Run the focused check with `python -m scripts.test_remediation_local --browser` from the app root after starting local Supabase. It uses the configured Groq key with a synthetic handout.
- `APPLICATION_AUDIT_REPORT.md`, `PROJECT_STATUS.md`, and `DEPLOYMENT_READINESS.md`.

All database writes targeted disposable local Supabase. Credential rotation remains unverified. Execution of submitted code remains unavailable.

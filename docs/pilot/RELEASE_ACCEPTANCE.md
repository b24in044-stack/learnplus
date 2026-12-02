# Pilot release acceptance

## Verification completed on 30 November 2026

| Check | Evidence |
| --- | --- |
| Frontend and Node | 119 Vitest and 78 Node tests passed on the latest repeat run. The initial Vitest run failed waiting for published assignment history. History now starts loading independently of the analytics summary. |
| FastAPI | 175 Python tests passed, including the pilot admission and framed-question lexical retrieval cases. |
| Local PostgreSQL | 102 pgTAP tests passed on disposable Supabase. |
| Build | TypeScript, Vite production build, and local Linux Docker build passed. With a 512 MiB container cap and disposable Supabase, Express connected in 5.73 seconds, the frontend returned HTTP 200, FastAPI connected with embeddings disabled, and the combined container sampled 112.4 MiB. |
| Lexical-first pilot integration | Faculty upload and publication, student retrieval, and a fresh Groq Tutor citation passed through the running Express and FastAPI services. An original attempt found that extra question framing made lexical search too strict. A bounded retry removes that framing and keeps the same authorization scope. |
| Role and resource checks | Outside-student course retrieval, unallocated-faculty download and indexing, and former-guide project access were denied in the local integration run. The assigned guide approved a project and the student could read the approval. |
| Capacity guard | In local synthetic ASGI batches of 1, 5, and 10 same-time AI requests, 1, 2, and 2 were admitted. The remaining requests returned HTTP 429 with Retry-After. A later request hit the six-attempt one-minute budget. The health route remained available. This test uses a synthetic handler and makes no provider calls. |
| Coding Lab | A synthetic JavaScript submission persisted with status unavailable. The endpoint returned HTTP 503. |
| Roster validation | A synthetic CSV pair passed and a duplicate normalized roll number was rejected. |

The focused three-role browser pass from remediation verified account sign-in, student guide selection, faculty review, student feedback, indexed publication display, and the planner on desktop and mobile. The current same-origin production-build Edge rerun passed assignment generation, both graded attempts, result acknowledgement, evidence refresh and retry, all six charts, mobile layout, and Tutor and practice navigation using the test question provider. The separate lexical document path used actual Groq. The configuration follow-through below records the expanded role checks and continuous live journey.

## Proposed working-tree changes

- Dockerfile.free, render.free.yaml, and .dockerignore configure the single-service free candidate, faculty onboarding secret placement, and environment file exclusions.
- ai_service/app/config.py, ai_service/app/main.py, and server/ai-proxy.js add pilot admission limits, safe configuration errors, a bounded lexical query retry, and forwarding of Retry-After.
- src/components/learning-path/LearningIntelligence.tsx starts assignment history retrieval independently of analytics. The browser harness runs against a temporary production frontend and records visible errors.
- scripts/validate_pilot_roster.py and the pilot docs and templates provide offline roster validation and operating instructions. Migration `202611300005_pilot_course_scoping_and_faculty_ids.sql` scopes the six-course cap to the pilot class and supports blank, unverified faculty employee IDs. It passed the isolated rehearsal and has not been applied to production.

## Release decision

**Hold hosted deployment.** The working tree has a staged CSV importer and scoped academic class controls. The 23-migration rehearsal passed; the actual 64-student and six-faculty roster staged locally, all 384 enrollment pairs were validated, and no real Auth users or invitations were created. Authenticated Render service verification, a consistent and fully restored backup, exact final hosted dry run, hosted email delivery, and credential rotation evidence remain approval gates. The pilot import, cleanup, invitations, push and deployment are not approved.


## Configuration approval follow-through

The latest standalone-source run passed 119 frontend, 78 Node and 175 Python tests; TypeScript and the production build passed. The 102 database checks passed on an independently named stack after replay of the hosted ledger baseline and all 23 candidate tail migrations.

Edge verified admin roster CSV preview and staging, the invitation-only login screen, administrator health monitoring, faculty project review, visible indexing and publication state, faculty announcement and attendance entry, and student receipt of attendance and notification records. Desktop and mobile student planner checks also passed. A local invitation test generated individual links without mail, confirmed the email, set an individual password, and verified that the user still required admission. It passed student enrollment, faculty allocation, student deactivation and reactivation, denial of public provisioning, and denial of an outside approved legacy profile. Direct roster reads by students and faculty were denied.

### Continuous live learning

One local synthetic student used Groq Tutor over an indexed published handout, then generated an assignment with live Groq. The answer key was unavailable before submission, deterministic grading published a score, and acknowledgement led to all six analysis stages completing. The Knowledge Graph returned the enrolled topic. Coordinator telemetry and all nine canonical agents were observed in the same run.

| Canonical agent | Completed execution events |
| --- | ---: |
| Coordinator | 5 |
| Tutor | 1 |
| Assessment | 2 |
| Student Modeling | 1 |
| Knowledge Tracing | 2 |
| Learning Analytics | 2 |
| Knowledge Graph | 2 |
| Recommendation | 1 |
| Explainability | 2 |

### Measured application workloads

Combined Windows Express and FastAPI working-set samples were taken every 100 ms with MiniLM disabled. These are sampled local peaks and can include shared pages. They exclude the browser and do not establish peak memory on Render.

| Workload | Sampled peak | Request time |
| --- | ---: | ---: |
| Faculty document indexing | 181.7 MiB | 21.51 s |
| Live cited Tutor | 179.6 MiB | 36.46 s |
| Live Assessment generation | 185.4 MiB | 20.33 s |
| Acknowledgement through completed analysis | 204.9 MiB | Four status reads until completion |

A prior measured attempt returned HTTP 502 because Groq produced an invalid assignment structure. Its peak was 186.7 MiB. The repeat live journey completed. Verify structured output stability and production latency before scheduling simultaneous class-wide assessment generation.

The controlled concurrent trial used signed-in synthetic users on the actual local API and deterministic Knowledge Graph requests, so it exercised authentication, the shared gate, and database work without spending Groq quota. The median includes busy responses.

| Users | Completed | HTTP 429 | Median | Maximum |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 0 | 12.66 s | 12.66 s |
| 5 | 2 | 3 | 0.23 s | 14.56 s |
| 10 | 2 | 8 | 0.70 s | 14.91 s |

Configuration still targets two simultaneous expensive requests and six accepted requests per minute. One account can occupy one slot and use at most two accepted requests per minute. Keep the provided 429 retry hints and stagger live use during the pilot.

## Production release checkpoint

The latest standalone source passed 474 automated checks (119 frontend, 78 Node, 175 Python and 102 database assertions). The separate combined LearnPlus integration candidate previously failed TypeScript and remains a distinct unresolved release item. The repeated local load includes a 20-user wave and confirms the application generated the observed graph-request 429s. [Current gate report](PRODUCTION_RELEASE_READINESS.md)

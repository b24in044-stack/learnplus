# LearnPlus production release readiness

2 December 2026

## Release gates

| Gate | Status | Evidence and prerequisite |
|---|---|---|
| 1. Push source changes | BLOCKED | GitHub exposes only `main`; the former candidate branch returns 404. Repository permissions are pull-only (`push: false`). The local source snapshot has no Git metadata. |
| 2. Merge reviewed changes to `main` | BLOCKED | A current, complete source diff and PR review are still required. Confirm Render auto-deploy settings before any merge. |
| 3. Apply hosted Supabase changes | BLOCKED | The 24-file candidate migration tail passed isolated rehearsal. A complete restore of actual production data, authenticated hosted dry run and separate approval remain pending. |
| 4. Deploy Render | BLOCKED | The latest read-only check returned HTTP 200 from both the production URL and `/api/v1/health`, with Supabase connected. The earlier HTTP 503's cause, deployed revision, Render service settings, internal port and Groq configuration remain unverified; no deployment or restart was attempted. |
| 5. Invite real users | BLOCKED | Approved roster, hosted access smoke tests, Auth SMTP and redirect verification, and separate approval are pending. |

No hosted release actions were taken. Each gate needs its own explicit approval.

## Source transfer and regression evidence

- The source workspace has no Git metadata. Read-only inspection and a separate clone identify GitHub `b24in044-stack/learnplus` `main` at `b922460f910c2253a235ada1a14f3f50fc670889`; `main` is the only branch and the prior `pilot/kits-warangal-release` branch is absent. GitHub reports pull access but no push permission. The comparison clone is at `.temp/learnplus-upstream-readonly`; it does not alter the source snapshot.
- `.temp/learnplus-release/candidate.patch` is an earlier 172-file draft based on `56312be4f3a3ec793a9e3a290e8b0a9abdfc055d`, not a complete diff against the current upstream commit. A focused seven-file attendance/readiness patch at `.temp/learnplus-release/attendance-readiness-b922.patch` applies cleanly to `b922460f910c2253a235ada1a14f3f50fc670889`; it is not a full diff of all local source changes.
- Latest complete JavaScript checks passed: `npm test` (121 Vitest + 86 Node), `npm run lint`, and `npm run build`. Previously recorded independent results include 175 Python tests and 102 pgTAP checks across a 24-file migration-tail rehearsal. The new official-examinations migration is an additional 25th candidate and was separately exercised against a synthetic PostgreSQL fixture; it has not yet been included in a full 25-file migration-tail rehearsal. The onboarding rehearsal staged 64 students and six faculty and verified 384 unique enrollment pairs without creating Auth users or invitations.
- A prior allowlisted-source pattern scan covered 233 reachable Git blobs, but it does not certify the current upstream revision or local source snapshot. A focused high-confidence token scan of the new seven-file patch found no matches; no comprehensive secret scan or credential rotation was performed.

## Database reconciliation and backup

A fresh authenticated read-only audit found 21 hosted history entries, including the four `202611150001`–`202611150004` hosted versions missing from the source snapshot. GitHub already contains all four, which cover legacy assessments, attendance correction, project scopes and Storage execute permission. Preserve them. Shared versions `202611080007`–`202611080011` have source-vs-GitHub text differences. Preserve upstream files and compare actual hosted definitions before treating either file set as authoritative. Preserve the actual hosted Auth trigger definition for `202611080001`. The actual hosted audit also found RLS on core tables, four private buckets and pgvector 0.8.2. It confirmed that the Auth user creation and email update triggers are enabled. A catalog comparison against the running synthetic local stack found 5 hosted-only and 15 local-only public functions, 2 hosted-only and 16 local-only indexes, 5 hosted-only and 4 local-only policies, 1 hosted-only and 5 local-only tables, and 3 local-only triggers. Shared definitions differed in 1 function, 2 indexes and 3 policies. Review those differences against the isolated rehearsal and fresh hosted dry run.

Apply in ascending order after a fresh hosted preflight. The full tail is `202611260001`; `202611280001`–`202611280008`; `202611290001`–`202611290009`; `202611300001`–`202611300005`; `202612020001`. This includes the pilot roster and subject migrations, course-scoping and nullable faculty-ID migration, and the attendance policy/topic migration. See [migration details](MIGRATION_RECONCILIATION.md).

The disposable migration rehearsal replayed the recorded baseline, restored a synthetic marker to a separate database, applied all 24 candidate migration files and passed 102 pgTAP assertions. The separate onboarding rehearsal staged the actual 64 students and six faculty, validated 384 unique enrollment pairs and confirmed that no real-roster Auth users or invitations were created. The new attendance policy/topic migration was included in the 24-file rehearsal.

An actual local restore was attempted in a unique PostgreSQL-only Supabase stack; Auth, REST, Storage API, SMTP/mail and other application services were excluded. The schema import stopped before data import because exported policies reference helpers in the missing `private` schema, including `private.can_manage_course` and `private.has_course_access` (SQLSTATE `3F000`). No SQL rows were applied. The planned data-import command would disable triggers, but was not reached. The SQL exports therefore do not constitute a complete recovery point. No production rows were restored locally; no hosted system was accessed or changed by this restore attempt. The Storage manifest's single 218,072-byte object matches the available payload's SHA-256, but its database reference could not be verified because the schema restore failed. The separate SQL and Storage exports are not a transactionally consistent snapshot. Obtain complete private-schema/function/policy exports and a coordinated backup before treating these files as recoverable.

A synthetic custom-format backup restored locally with its marker row intact; this is not evidence that the actual production exports are recoverable. Do not use saved connection inputs for a hosted write until their target and credentials are independently verified.

## KITS onboarding and cleanup status

The private import preview contains six courses, 24 syllabus units, 24 course outcomes, 384 enrollment pairs and curriculum-use mappings for all nine canonical agents. The user confirmed department `C24`, branch `CSO/C012` and section `S1` for preparation; exact production entity names and IDs still need an authorized preflight. `U24OE501A` is the canonical Cloud Computing code, with `U24OE501A-SD` preserved as source metadata and Semester V proposed; the PDF semester conflict and faculty confirmation of syllabus-code equivalence remain pending. A private comparison verified all six faculty names, institutional emails, course codes and titles against the original CSV and prepared rows. All employee IDs remain NULL, and email ownership still requires Auth verification before invitations. The supplied syllabus and faculty source files were not changed. The curriculum is not loaded into production or a live RAG index; curriculum-grounded live execution by all nine agents has not been verified.

Two profiles on the reserved `example.com` domain (one faculty, one student) and two courses with explicit `TEST` markers are review candidates only, not approved deletion targets. Candidate profile identifiers in the preview are pseudonymous. Their per-record dependency counts are unavailable; enrollment, marks, attendance, assessment, learning-evidence, instructor, material, RAG/index, Storage and audit-history relationships must be checked before any cleanup. Preserve all administrator profiles and all existing course and enrollment records. No hosted record has been deleted or modified.

The official-marks implementation now includes a faculty-authorized exam lifecycle, bounded question-text extraction from `.txt`, faculty-confirmed syllabus mappings, CSV preview/import, roll-number-to-profile matching, complete active-roster validation, audited corrections, idempotency, publication, and a student-only published-results route. The UI flow and student Tutor handoff have focused tests; the isolated PostgreSQL lifecycle passed with 64 synthetic students, publication, correction audit, duplicate prevention, RLS denial, and cross-faculty denial. This does not complete the broader `read.txt` scope: PDF/Excel extraction and uploads, AI mapping suggestions, official-mark integrations into Analytics/Knowledge Tracing/Student Modeling/Recommendations/Explainability/Study Planner, and full browser-to-database acceptance remain incomplete.

The local `.gitignore` excludes `pilot-data/`, `db-backups/`, private rosters, environment files, credentials, and CSV/spreadsheet/database export formats. The exceptions that previously allowed `docs/pilot/students.csv` and `docs/pilot/faculty.csv` were removed. The local source directory has no Git metadata, so its tracked-file status cannot be verified. The current public upstream tree contains no `pilot-data/`, `db-backups/`, roster CSVs, or database dumps; it tracks only example environment templates. No commit or push was made.

## Functional implementation status

Attendance writes now use the transactional `save_attendance_session` RPC, with full-roster submissions, audited corrections, faculty-scoped reporting, CSV export, shortage calculation, institution threshold configuration and faculty-confirmed course-unit links. Targeted tests cover a 64-student synthetic roster, correction reasons and deterministic shortage calculations. The local migration rehearsal passed, but this is not a full browser-to-database attendance acceptance run. Attendance-to-agent integrations and verified missed-topic Tutor recommendations remain incomplete.

The core official faculty marks import/review/correction/publication lifecycle is implemented locally, but it does not yet support PDF or Excel ingestion, AI topic suggestions, or the downstream academic-agent workflow. Actual production backup restoration, per-record demo dependency counts, hosted migration/import/deletion/invitations, and final institutional confirmations remain blocked or incomplete. No hosted records were changed.

Before applying, capture the actual schema, migration history, roles, data, Auth configuration and Storage object inventory through authorized access. Use the provider backup where available and rehearse restoration to an approved isolated destination. When using PostgreSQL client tools, supply the verified connection via a protected service configuration and keep exports encrypted outside source control:

```powershell
pg_dump --dbname=service=learnplus_backup --format=custom --file="$env:PILOT_BACKUP_DIR/learnplus-before-release.dump"
pg_restore --list "$env:PILOT_BACKUP_DIR/learnplus-before-release.dump"
pg_restore --exit-on-error --dbname=service=learnplus_restore "$env:PILOT_BACKUP_DIR/learnplus-before-release.dump"
supabase db push --remote="$env:PILOT_PROJECT_REF" --dry-run
# After Gate 3 approval and exact manifest match
supabase db push --remote="$env:PILOT_PROJECT_REF"
```

The restore service must point to the isolated destination. Verify roles/grants, Auth accounts, function definitions, RLS, business row counts and Storage separately. If a migration fails, stop, capture the last applied version and use a reviewed forward fix. If recovery requires restoration, use the proven recovery plan with separate authorization. Never reset hosted Supabase or repair its ledger to bypass a version conflict.

## Render and release commands

The local reference sets `learnplus` to Docker Free in Singapore with `Dockerfile.free`, health path `/api/v1/health` and auto-deploy off in the draft candidate. Authenticated Render settings were unavailable. Verify service owner, repo URL and linked branch, auto-deploy off, plan/region, build context, Dockerfile/command, health path, current and last healthy commit, domains and env variable names through the service dashboard. [Render deploys](https://render.com/docs/deploys)

Required environment names are `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`, `CORS_ORIGINS`, `PILOT_INSTITUTION_ID`, `PILOT_ADMIN_ID`, `PILOT_INVITE_ONLY`, `VITE_PILOT_INVITE_ONLY` and `SECURE_ASSIGNMENTS_ENABLED`. The reference also declares `FACULTY_INVITE_CODE` for the existing compatibility path. Use the same Supabase project for browser and server. Store secret inputs server-side and verify rotation in the approved dashboard without exporting values.

The owner can add `Maroof098` through GitHub repository Settings → Collaborators → Add people. Confirm the invitation is accepted and the active credential actually reports write permission. A read-only integration also needs repository Contents write access or an approved write-capable credential. [GitHub collaborator documentation](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/repository-access-and-collaboration/inviting-collaborators-to-a-personal-repository)

```powershell
# After Gate 1 approval, clean candidate checks and authenticated Render verification
git push --set-upstream origin pilot/kits-warangal-release
gh pr create --repo b24in044-stack/learnplus --base main --head pilot/kits-warangal-release --title "KITS Warangal pilot release" --body-file $env:PILOT_PR_BODY
# After Gate 2 approval and passing required checks
gh pr merge $env:PILOT_PR_NUMBER --repo b24in044-stack/learnplus --merge --match-head-commit $env:PILOT_APPROVED_SHA
```

`gh` is absent in this environment. GitHub's browser PR controls can perform the same reviewed operations. After approved database changes and Gate 4 approval, select the approved commit in Render Manual Deploy → Deploy a specific commit. Verify health before testing hosted Auth, permissions and a synthetic learning journey. On failure, use the previous healthy compatible deploy through the Render dashboard and keep auto-deploy off. For a merged Git regression, prepare a reviewed PR reverting the merge; avoid rewriting history. [Render rollbacks](https://render.com/docs/rollbacks)

## Live learning, workload and onboarding

Both repeated synthetic live journeys recorded completed telemetry for Coordinator (5), Tutor (1), Assessment or Assignment Generation (2), Student Modeling (1), Knowledge Tracing (2), Learning Analytics (2), Knowledge Graph (2), Recommendation (1) and Explainability (2). Deterministic grading published a score in the same journey. Tutor and Assessment used live Groq. An earlier invalid Groq structure returned HTTP 502 before a successful run. The keyword run used `EMBEDDING_ENABLED=false` and recorded lexical-only indexing, lexical search and a grounded Tutor citation. Combined Express and FastAPI working-set peaks were 179.9 MiB for ingestion, 184.7 MiB for Tutor, 190.2 MiB for generation and 206.8 MiB for analysis. In the separate semantic run, the corresponding peaks were 624.1, 640.4, 641.9 and 659.3 MiB. These are local Windows measurements. Hosted repetition and memory are unverified.

The repeated synthetic local Knowledge Graph load used distinct verified users and no Groq calls. It exercised the application admission limiter. Two global requests, one in flight per user, six attempts per minute globally and two per user per minute are configured. The policy rejects excess requests immediately with HTTP 429 and Retry-After. It queues zero requests.

| Users | Completed | HTTP 429 | Queued | Other failures | Overall p50 / max | Completed p50 | Peak app working set |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 0 | 0 | 0 | 10.82 / 10.82 s | 10.82 s | 165.1 MiB |
| 5 | 2 | 3 | 0 | 0 | 0.30 / 11.32 s | 11.31 s | 172.9 MiB |
| 10 | 2 | 8 | 0 | 0 | 0.35 / 11.86 s | 11.80 s | 176.1 MiB |
| 20 | 2 | 18 | 0 | 0 | 0.52 / 4.36 s | 4.36 s | 184.1 MiB |

The rerun of `python -m scripts.test_pilot_onboarding --browser` passed synthetic invitation, role and allocation API checks and the Edge invitation-only login, administrator CSV preview and staging checks. The synthetic security evidence covers admin role gating, confirmed email, blocked outsider sessions, preview/import with duplicate and row validation, invitation password setup, faculty allocation, tenant isolation, document publication and Storage controls. The release path uses keyword search with document citations; semantic retrieval remains a distinct optional capability. Hosted credential rotation, SMTP delivery and password redirects are unverified.

For Gate 5, verify a synthetic invitation and password setup using an authorized test mailbox. Obtain separate approval for the real roster. In the admin workspace, preview the approved spreadsheet exported as CSV, resolve per-row errors, import, review faculty allocations and send individual invitations. Faculty use the email link to set their password and check allocated subjects. Students use their approved email invitation and sign in after password setup. On onboarding error, pause sends, suspend only the affected accounts through admin controls and preserve attendance and academic records. [Onboarding instructions](ADMIN_ONBOARDING.md)

| Workstream | Status | Current evidence and remaining limit |
|---|---|---|
| Official examination marks | Implemented and tested locally (partial scope) | Faculty exam creation, bounded text question extraction, confirmed mappings, CSV preview/import, complete-roster validation, audited corrections, idempotency, publication and student results are implemented. UI/API tests and a synthetic 64-student PostgreSQL acceptance passed. PDF/Excel, AI mapping suggestions, downstream agent integration and full browser-to-database acceptance remain incomplete. |
| Attendance marking and corrections | Implemented and tested locally | RPC-backed complete-roster submission, audited corrections and deterministic shortage calculation passed focused tests, including 64 synthetic students. |
| Attendance reports, policy and topic links | Implemented but untested | UI/API and migration are present; only the migration rehearsal ran, not a complete faculty-to-student browser acceptance flow. |
| Attendance-to-agent integrations | Incomplete | Attendance is not mastery evidence; Student Modeling, Analytics, Recommendation, Explainability and verified missed-topic Tutor connections remain unimplemented/unverified. |
| Nine-agent real-curriculum integration | Incomplete | Prior synthetic agent/Groq journeys exist, but this release did not verify all nine agents against the six KITS courses and authorized curriculum materials. |
| Actual production backup restoration | Blocked | The actual schema restore fails before data import because the export omits the referenced `private` helper schema. No rows were restored. The Storage file checksum matches its manifest, but the DB reference and full recovery remain unverified. |
| Demo dependency audit and deletion decision | Blocked | Exact per-record dependency counts are unavailable; no candidate is approved for deletion. |
| Git/review/release | Blocked | No local Git metadata, push permission is absent, the old patch targets an earlier commit, and production revision is unavailable. |
| Institutional confirmation | Incomplete | Department/branch/section and canonical Cloud Computing code are confirmed for preparation; faculty syllabus approval and production entity IDs remain pending. All six faculty mappings match the source CSV; Auth ownership verification is still required before invitations. |
| Full end-to-end acceptance and production verification | Incomplete / not verified in production | The official-exam UI lifecycle and isolated database lifecycle were tested separately; a full marks-to-agent journey was not run. Production URL and health endpoint currently return HTTP 200, but the prior 503 cause and deployment revision remain unknown. No hosted changes were made. |

## Local files changed in this preparation

- Private-file exclusions in `.gitignore` and `.dockerignore`.
- Attendance workflow in `server/api.js`, `src/services/api.ts` and `src/components/academic/AttendanceWorkspace.tsx`; attendance policy/topic migration `supabase/migrations/202612020001_attendance_policy_and_topic_links.sql`.
- Official examination lifecycle in `server/api.js`, `server/official-marks.js`, `src/services/api.ts`, `src/types/index.ts` and `src/components/academic/OfficialExams.test.tsx`; candidate migration `supabase/migrations/202612030001_official_examinations.sql`.
- Attendance API tests in `tests/server.test.js`.
- The private preview in `pilot-data/onboarding-review-preview.json` records validated faculty mappings, confirmed preparation-level class codes, pending faculty corrections and the 24-migration rehearsal; source CSV/PDF files were preserved.
- Auto-deploy reference in `render.free.yaml`.
- Local rehearsal and verification in `scripts/rehearse_pilot_migrations.py`, `scripts/test_remediation_local.py`, `scripts/test_pilot_onboarding.py` and `tests/server.test.js`.
- The five existing pilot documents link to this report. The staged draft manifest lists every GitHub candidate file.

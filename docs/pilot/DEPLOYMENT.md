# Single-class pilot release plan

## Proposed configuration

Reuse the approved Render service `learnplus` after verifying the owning workspace, repository, branch, plan, runtime, Dockerfile and deployment settings through authenticated management. No Render management credential is configured here, so those settings remain unverified. Use one Docker web service on Free with `Dockerfile.free` and health path `/api/v1/health`. Express serves the React build and proxies AI requests to one loopback FastAPI worker. The container launcher is `python scripts/start-free.py`; it starts `node server.js` and `python -m uvicorn ai_service.app.main:app` with a private listener. The browser uses same-origin `/api/v1`. The free Python dependencies are pinned in `ai_service/requirements-free.txt`.

| Variable | Placement |
| --- | --- |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Render build inputs for the approved project's public Auth endpoint |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Server runtime. Use the same project as the frontend |
| `GROQ_API_KEY`, `GROQ_MODEL` | Server runtime. Confirm the model and its organization limits |
| `CORS_ORIGINS` | Exact approved Render HTTPS origin |
| `FACULTY_INVITE_CODE` | Server runtime when using the existing faculty registration path |
| `AI_PILOT_CONCURRENT_REQUESTS`, `AI_PILOT_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_MINUTE` | Free image defaults are 2 in flight, 6 attempts per minute per instance, and 3 requests per minute per user for rate-limited endpoints |
| `PILOT_INVITE_ONLY`, `VITE_PILOT_INVITE_ONLY` | Runtime and build settings both set to true after the approved institution and admin are configured |
| `PILOT_INSTITUTION_ID`, `PILOT_ADMIN_ID` | Server-only identifiers for the approved institution and individual administrator |
| `SECURE_ASSIGNMENTS_ENABLED` | Runtime setting true for the Assignment Generation workspace |
| `PROVIDER_TIMEOUT_SECONDS` | Optional server-side Groq timeout per attempt. The current default is 30 seconds |

In an approved bootstrap session, establish the institution and individual admin before enabling the pinned invite-only flags. Set the Supabase Auth Site URL and allow the exact approved HTTPS invitation redirect with /?pilotSetup=1. Disable hosted public signup during the approved configuration window. Verify the redirects and mail delivery with individually authorized synthetic accounts. Express and FastAPI access Supabase over HTTPS, so deployment does not need a PostgreSQL URI. Keep database maintenance credentials in an approved secret store and verify the pinned project identity before using them.

Confirm an institution-approved SMTP sender or Auth email hook before inviting the real roster. Supabase's default sender only delivers to project team members and is limited to two emails per hour. Prefer a sender the institution already operates to avoid new recurring costs. [Supabase Auth email setup](https://supabase.com/docs/guides/auth/auth-smtp)

## Capacity and operations

The free image runs lexical retrieval and excludes MiniLM model dependencies. Students can still receive citations from published materials. Semantic similarity requires a separate memory-fit decision. The instance guard permits one in-flight request and at most two accepted requests per account per minute. Busy rejections do not take a shared slot or consume the six-request budget. The guard returns HTTP 429 and Retry-After at saturation. The guard is per process and its counters reset when the service restarts. Groq also enforces organization-level request and token limits. Stagger AI use during class and validate the organization allowance before raising the pilot ceilings. [Groq rate limits](https://console.groq.com/docs/rate-limits)

Render Free can sleep after 15 minutes of inactivity and may take about a minute to resume. Verify the service is warm before class. Use request IDs and sanitized logs to investigate errors. Record p50 and p95 latency, working-set memory, HTTP 429 and 5xx counts for sequential trials at 1, 5, and 10 synthetic users after approval. Avoid continuous external pings and confirm monthly usage limits and billing settings. [Render Free limits](https://render.com/docs/free)

## Approval and rollback

1. Confirm the intended repository and branch, existing Render service, hosted Supabase project, exact academic identifiers, and roster source.
2. Verify a properly formatted database URI, credential rotation, migration history, RLS, private buckets, Auth redirects, and organization limits. Use the [migration reconciliation plan](MIGRATION_RECONCILIATION.md) to review the actual hosted catalog and passed isolated rehearsal before selecting which migrations to apply.
3. Produce an approved encrypted logical backup and separately preserve required Storage objects. Rehearse restoration away from hosted data and agree on how to pause pilot traffic. [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups)
4. Verify the hosted invitation redirect, SMTP and credential rotation. Reconcile the hosted migration manifest and complete remaining browser and production-readiness checks. Approve the verified migration list, exact app revision, existing free service configuration, and synthetic production smoke scope before any hosted write or code push.
5. After approval, apply only the reviewed missing migrations, deploy the selected revision, and run the production smoke checks before inviting the real class. If a smoke check fails, pause real onboarding. Restore the previous Render image where compatible with the hosted schema and use the rehearsed database recovery procedure if data recovery is required.

Coding Lab execution remains unavailable. The working pilot URL is a post-deployment deliverable.

## Production release checkpoint

The existing Render service configuration remains unverified. Confirm its linked branch and auto-deploy setting before any approved GitHub write. [Current gate report](PRODUCTION_RELEASE_READINESS.md)

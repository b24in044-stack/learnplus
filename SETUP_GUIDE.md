# Local setup and environment

Use the existing Node/Python environments and package scripts. This checkout has 35 current Supabase migrations; the disposable local stack has all 35 applied and passes the pgTAP suite.

## Important safety check

The root `.env` currently points `SUPABASE_URL` at a hosted project. Do not start local services with that URL. Start Supabase locally, then set the frontend, Express and FastAPI Supabase variables from that local stack in the service processes. Check that the URL host is `127.0.0.1` or `localhost` before testing. `supabase status -o env` prints local keys: keep its output private and never paste it into logs, chat, source files or a report.

The root `.env` currently has `GROQ_API_KEY`, `GROQ_MODEL=qwen/qwen3.8-27b`, `EMBEDDING_ENABLED=true`, and `EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2` (384 dimensions). Its Supabase secret/service-role variables are unset. For trusted backend processes, supply either `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`; never expose either to Vite or the browser. These observations describe this workstation, not a production secret inventory.

## Start the isolated local stack

1. Start Docker and run `supabase start`.
2. Apply only to the local database with `supabase migration up`.
3. Use `supabase status -o env` privately to configure matching local `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and server-only `SUPABASE_SECRET_KEY` values for the three services. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to the same local project.
4. Configure `VITE_API_BASE_URL`, `PORT`, `AI_SERVICE_URL`, `CORS_ORIGINS`, and `AI_SERVICE_ORIGINS` for the local service addresses. Keep all service bindings on loopback during local acceptance.
5. In separate terminals run `npm run dev`, `npm run server`, and `npm run dev:ai`. Default ports are 3000, 8000, and 8100. Alternate loopback ports were used for the isolated synthetic acceptance.
6. Run `supabase test db` and `npm test`; run Python tests with `..\.venv\Scripts\python.exe -m pytest ai_service\tests -q`.

## Environment variables

- Frontend: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, optional `VITE_API_BASE_URL`.
- Express: `PORT`, `DEMO_MODE`, `CORS_ORIGINS`, `AI_SERVICE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and server-only `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`.
- FastAPI: `APP_ENV` (or `NODE_ENV`), `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, server-only `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`, `AI_SERVICE_ORIGINS`, provider timeout/RAG limits, and `EMBEDDING_ENABLED`.
- Local secure assignment acceptance: `SECURE_ASSIGNMENTS_ENABLED=true` only when connected to loopback Supabase.
- `DATABASE_URL` is only for tools that directly connect to PostgreSQL. The Supabase CLI manages the local migration connection.

In development, Express and FastAPI require a loopback Supabase URL; the Vite development client also rejects a hosted Supabase URL before it can create a client. Set `APP_ENV=production` or `NODE_ENV=production` only in a deployment process that is intentionally configured with the hosted Supabase project. Keep frontend variables limited to the public publishable key; never put service-role/secret keys in `VITE_*` variables.

Groq is the only generative AI provider. A deployment needs an authorized Groq key; never include student records in a smoke test. Local embedding availability was verified on this workstation. Set `EMBEDDING_ENABLED=false` only when intentionally testing the lexical fallback.

## Known workflow boundaries

The backend and Faculty Portal Course Documents view accept PDF, DOCX, TXT and Markdown. The faculty UI stores the course material and calls the document-ingestion endpoint, with errors shown to the user. Focused UI tests verify the upload/index interaction; a complete live faculty-upload-to-authorized-student-Tutor browser workflow is still pending. Do not treat upload alone as proof that extraction, indexing, retrieval permissions or citations succeeded.

Coding Lab stores submissions, but execution remains unavailable unless a separately approved isolated execution service is configured. Do not execute student code in Express or FastAPI. No execution result is returned as successful while execution is disabled.

The four local Storage buckets are `course-materials`, `student-documents`, `student-submissions`, and `project-documents`; all are private and locally verified with 10 MiB limits. Keep `.env*` ignored; only `.env.example` may be committed.


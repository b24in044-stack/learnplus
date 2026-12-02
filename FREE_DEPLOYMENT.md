# Single-service free deployment (candidate)

For the KITS Warangal pilot, use the [pilot release plan](docs/pilot/DEPLOYMENT.md) and [security verification](docs/pilot/SECURITY_VERIFICATION.md). They supersede the historical setup and test notes below.

Original render.yaml, database migrations and existing production service are unchanged. Do not sync the old paid blueprint for this deployment. For the pilot, configure the existing learnplus service after verifying its ownership and plan. Choose Free explicitly, set Dockerfile path to ./Dockerfile.free, and set health check path to /api/v1/health. Alternatively select render.free.yaml as a separate blueprint path if supported by your dashboard. Do not enable paid services. If your workspace has exhausted its free hours, wait for the allowance to reset; a new service does not reset the workspace allowance.

Set these environment variables in Render (never commit real secrets): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, GROQ_API_KEY, GROQ_MODEL (a currently supported model on your account), VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (same public URL/key as backend), CORS_ORIGINS (the approved Render HTTPS origin). VITE variables are build-time public values. Set Supabase allowed redirect URLs for that origin. Keep server credentials in runtime variables. The Docker launcher binds Python to loopback and Express to Render's PORT. The free profile uses lexical retrieval for published document grounding. Learning and retrieval require their corresponding Supabase migrations.

Local Docker check (requires Docker, a configured .env.local-runtime with server secrets, and public Supabase values):

```sh
docker build -f Dockerfile.free --build-arg VITE_SUPABASE_URL=YOUR_URL --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_KEY -t student-agent-free .
docker run --rm -p 8000:8000 --env-file .env.local-runtime -e PORT=8000 student-agent-free
```

Open http://localhost:8000. Sign in as a student and try each button in the AI Tutor workspace. Example prompts: /tutor Explain arrays; /learning Create a learning plan; /assignment Review this draft: ...; /exam Generate five practice questions; /performance Analyze my progress. Learning and performance retrieve authorized learning analytics; learning also retrieves recommendations. Assignment and exam are conversational specialists, not new persistent assignment or exam management systems; existing structured assessment endpoints remain unchanged. Agent execution metadata identifies the selected specialist. A single Groq call generates each chat answer (existing provider retries may occur). Context is bounded and may omit some records; use existing analytics screens for complete structured results.

Validation in editing environment: 15 coordinator/tutor tests passed with fake provider, including six new routing cases. Python compile check passed. Original render.yaml compared byte-for-byte. Full API suite, frontend build, Docker build, real Supabase/Groq requests and 512 MB memory fit were not verified (missing dependencies, Node 24 and Docker). Before deploying, run npm ci, npm run lint, npm test, npm run build under Node 24; install ai_service/requirements-free.txt and requirements-dev.txt and run Python tests. Verify all five agents with real credentials and monitor memory. Free tier and provider quotas are not guaranteed; no deployment was performed.

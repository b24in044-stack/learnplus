# Deployment readiness — 29 November 2026

**Decision: not production-ready.** Local acceptance is partial. No hosted database changes, deployment or GitHub push were made. Hosted migration state, backup restoration, capacity and production browser workflows are unverified. Do not apply migrations or deploy without explicit written approval.

## Current acceptance evidence

- Local `supabase migration list --local`: all **35** current migration files applied. `supabase test db`: **102 pgTAP checks passed** in 10 files.
- Latest regression totals: **118 frontend**, **77 Node**, **171 Python** tests passed; TypeScript check and Vite production build passed. The full frontend suite preceded a final guard-only protocol refinement; its focused post-refinement suite passed all 7 tests.
- All four local Storage buckets (`course-materials`, `student-documents`, `student-submissions`, `project-documents`) are private (`public=false`) with 10 MiB limits.
- Local Vite, Express and FastAPI health checks passed against local Supabase. FastAPI reports Groq configured, embeddings available and RAG configured with `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions). Its point-in-time working set was about 540 MiB; no retrieval-latency benchmark was recorded. Prior synthetic live Groq Tutor and MCQ smoke checks passed; no new generation ran in this final verification.
- The prior synthetic Edge workflow verified six Learning Agent charts and mobile layout. Current three-role browser coverage is partial.
- The Faculty Portal now connects course-material upload to document ingestion; focused UI regression tests pass, but the full live upload-to-student-Tutor path remains unverified. Student attendance after marking, project document handling and complete assessment submission/grading remain open. Coding Lab execution is disabled and no isolated execution provider is configured.
- Local-target protections now reject hosted Supabase URLs in Express/FastAPI development and in the Vite development client. Explicit production mode is required to permit hosted targets; automated loopback/hosted/production cases pass.
- The root `.env` points to hosted Supabase and lacks backend service-key variables; local acceptance used local Supabase process overrides. `.env*` is ignored, but this checkout has no Git metadata to prove secret tracking history. No credential rotation is evidenced.

## Ordered migration inventory

These are the 35 current files under `supabase/migrations/`, in filename order. `legacy-archive/supabase-history` is not part of this active list.

1. `202607050001_student_agent_schema.sql`
2. `202607050002_ai_service_learning_rpc.sql`
3. `202611080001_repair_auth_profile_trigger.sql`
4. `202611080002_restore_profile_self_read.sql`
5. `202611080003_institution_onboarding.sql`
6. `202611080004_academic_foundation.sql`
7. `202611080005_security_corrections.sql`
8. `202611080006_notifications_attendance.sql`
9. `202611080007_projects_research.sql`
10. `202611080008_project_documents_milestones.sql`
11. `202611080009_tenant_policy_corrections.sql`
12. `202611080010_project_research_storage_authorization.sql`
13. `202611080011_project_document_tenant_followup.sql`
14. `202611120001_revoke_storage_object_updates.sql`
15. `202611120002_attendance_tenant_integrity.sql`
16. `202611140001_student_branch_assignment.sql`
17. `202611140002_attendance_faculty_write_only.sql`
18. `202611260001_secure_assignment_lifecycle.sql`
19. `202611280001_trusted_assignment_evidence.sql`
20. `202611280002_student_assignment_model.sql`
21. `202611280003_learning_analysis_runs.sql`
22. `202611280004_assignment_history_pages.sql`
23. `202611280005_lexical_document_search.sql`
24. `202611280006_lexical_document_ingestion.sql`
25. `202611280007_account_lifecycle.sql`
26. `202611280008_project_policy_recursion.sql`
27. `202611290001_coding_lab.sql`
28. `202611290002_knowledge_graph_persistence.sql`
29. `202611290003_conversation_access.sql`
30. `202611290004_docx_storage_support.sql`
31. `202611290005_storage_upload_authorization.sql`
32. `202611290006_document_chunk_ingestion_grant.sql`
33. `202611290007_document_docx_support.sql`
34. `202611290008_semantic_vector_operator.sql`
35. `202611290009_notification_event_deduplication.sql`

## Hosted preparation — do not execute without approval

1. **Back up and prove restore.** Confirm a recent Supabase-managed backup/PITR point and perform a restore test to a separate project. For a logical backup, use `pg_dump --format=custom --no-owner --file .\backups\pre-migration.dump --host <db-host> --username <db-user> <database-name>` and enter the password at the secure prompt or use a protected password file. Do not put credentials in command text, repository, or logs. Back up Auth data and Storage objects separately; a PostgreSQL dump alone does not back up Storage object bytes.
2. **Check compatibility.** Confirm PostgreSQL/pgvector extensions, schema ownership, current migration history, expected table/column prerequisites, existing index names, RLS and grants. Compare the remote migration history with all 35 local filenames; investigate missing, reordered, or divergent history before proceeding. Review additive/forward-only DDL and check pre-existing data against new constraints.
3. **Dry-run only after approval to inspect the hosted target.** Link only the explicitly approved project, then run `supabase migration list --remote` and `supabase db push --remote --dry-run --skip-vault`. Review every proposed migration and confirm the target/ref in the output. Neither command above was run against a hosted target during this task.
4. **Apply only after explicit written approval.** With a verified backup and approved change window, run `supabase db push --remote --skip-vault` interactively; do not add `--yes` unless separately authorized. Do not include archived migrations or seed data.
5. **Storage configuration.** Confirm the four private bucket IDs listed above, 10 MiB file limit, permitted PDF/DOCX/text MIME types, private download policies, upload/delete isolation and service-only mutation grants. Preserve existing objects and test signed/authorized access by role.
6. **Environment.** Configure browser public Supabase URL/key only in Vite. Configure server Supabase URL, publishable key and service key on trusted servers; set `GROQ_API_KEY`, `GROQ_MODEL`, embedding settings, CORS/origin allowlists and backend service URLs. Never expose or log keys. Use Groq as the only generative provider. Keep code execution disabled until an authorized isolated service with resource limits and network restrictions is independently verified.
7. **Post-change verification.** Confirm migration history; run schema, RLS, role lifecycle and storage checks on the target; verify synthetic admin/faculty/student access and tenant isolation; check API health and all nine agent-status entries; run synthetic Groq and document-grounded Tutor tests with no student records; test attendance, project, assessment and coding submission paths; inspect audit logs and browser exceptions. Do not declare production acceptance until the open portal workflow gaps in `APPLICATION_AUDIT_REPORT.md` are closed.

## Rollback and recovery

No hosted rollback has been executed or prepared as executable down migrations. Treat this sequence as forward-only: stop the rollout on any failure, preserve logs, and restore the verified pre-change backup/PITR snapshot to a separate target for recovery planning. For a live system, prefer a separately reviewed compensating migration; never delete existing academic records or attempt an improvised reverse migration. Validate Storage object restoration separately.

An earlier local account-provisioning attempt sent a local Supabase CLI key to the hosted Auth URL; it was rejected with HTTP 401 and no write succeeded. It was not repeated, and no credential rotation is evidenced. Review local-key exposure before any future hosted work.


## 30 November 2026 remediation decision

Local API acceptance passed for faculty indexing through published document retrieval and live Groq grounding, and for project guide selection through faculty approval. The two new migrations were applied only to the disposable local database. The focused three-role Edge check passed. Local acceptance for the full product remains open pending the complete student, faculty, and admin browser matrix and a fresh continuous learning cycle with live generation. Hosted deployment readiness remains unverified. Hosted migration review, backups and restoration, deployed browser acceptance, and independent credential rotation evidence remain open.

## Single-class pilot preflight

The KITS Warangal pilot is on hold at the approval boundary. See [the pilot release plan](docs/pilot/DEPLOYMENT.md), [security verification](docs/pilot/SECURITY_VERIFICATION.md), and [acceptance results](docs/pilot/RELEASE_ACCEPTANCE.md). The local lexical container passed basic startup and connectivity under a 512 MiB cap. Local roster staging, synthetic admission, live execution of all nine agents, and isolated migration rehearsal passed. The approval gates are authenticated learnplus verification, verified backup and restore, the exact final hosted migration dry run, hosted invitation delivery, and credential rotation evidence.

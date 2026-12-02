# Pilot security verification

## Hosted checks performed on 30 November 2026

The configured frontend and backend Supabase URLs matched. The hosted Auth settings endpoint returned HTTP 200 and reported email authentication and signup enabled. Auth redirect configuration, SMTP delivery, confirmation policy, and an approved invite-only rollout remain to be verified.

The hosted backend key could read aggregate counts. The configured project contains 11 profiles, two institutions, seven courses, ten enrollments, one course material, one document, and zero projects. These are project-wide counts and do not identify a pilot cohort. The course materials, student documents, project documents, and student submissions buckets were all private.

The hosted OpenAPI response exposed the semantic match RPC. It did not expose the lexical search, project guide assignment, or publication RPCs. The corresponding local migration files are listed below. This check does not establish the complete pending migration list.

| Capability | Local migration to reconcile against hosted history |
| --- | --- |
| Lexical document search | `202611280005_lexical_document_search.sql` |
| Project guide assignment | `202611300001_project_guide_assignment.sql` |
| Course document publication | `202611300002_course_material_publication.sql` |

The configured `DATABASE_URL` is malformed and `DIRECT_URL` could not be matched to the project reference. The existing CLI management session independently reached the project derived from the configured HTTPS URL using read-only mode. It confirmed pgvector 0.8.2 and enabled RLS on profiles, courses, enrollments, documents, document chunks, projects, and student agent records. This verifies RLS enablement. Live hosted policy behavior remains a smoke-test gate. A name lookup did not find an institution matching KITS Warangal. Confirm the approved institution identifier before creating anything.

### Hosted and local migration drift

The hosted ledger contains 21 versions, including four absent from this checkout. Their versions are `202611150001`, `202611150002`, `202611150003`, and `202611150004`. The local tree contains 37 files, including the following 20 versions absent from the hosted ledger. Ledger differences can coexist with equivalent schema changes applied through other means. Compare the hosted-only migration definitions and inspect dependencies before approving any application or ledger repair.

- `202611260001_secure_assignment_lifecycle.sql`
- `202611280001_trusted_assignment_evidence.sql`
- `202611280002_student_assignment_model.sql`
- `202611280003_learning_analysis_runs.sql`
- `202611280004_assignment_history_pages.sql`
- `202611280005_lexical_document_search.sql`
- `202611280006_lexical_document_ingestion.sql`
- `202611280007_account_lifecycle.sql`
- `202611280008_project_policy_recursion.sql`
- `202611290001_coding_lab.sql`
- `202611290002_knowledge_graph_persistence.sql`
- `202611290003_conversation_access.sql`
- `202611290004_docx_storage_support.sql`
- `202611290005_storage_upload_authorization.sql`
- `202611290006_document_chunk_ingestion_grant.sql`
- `202611290007_document_docx_support.sql`
- `202611290008_semantic_vector_operator.sql`
- `202611290009_notification_event_deduplication.sql`
- `202611300001_project_guide_assignment.sql`
- `202611300002_course_material_publication.sql`

Verified backup, recovery rehearsal, and reconciliation of both maintenance URIs remain release gates.

## Credentials and local checks

- The repository ignore rules exclude `.env*` and allow `.env.example`. Docker build context rules exclude runtime environment files. This checkout lacks Git metadata, so tracked-file history and remote status remain unverified.
- Credential validity and rotation are distinct. Rotation remains unverified. Verify revocation and record rotation dates in the institution-approved secret store before release.
- Configuration validation now suppresses input values in errors. Runtime keys belong in server environment variables. Vite receives only the approved public URL and publishable key.
- Local pgTAP passed 102 tests covering access controls, assignment security, storage policies, and retrieval. Local integration checks use disposable synthetic accounts and differ from hosted RLS verification.
- The Microsoft Windows FastAPI process used 87.6 MiB of working set without embeddings and 530.9 MiB with MiniLM loaded. Model initialization took 17.96 seconds in the measured warm-cache run. The local Linux lexical container with both Express and FastAPI sampled 112.4 MiB under a 512 MiB cap. Both are local point samples. Production concurrency and memory under load require separate measurements.

All hosted checks were read-only. No hosted migration, Git push, account invitation, or Render deployment took place.


## Follow-through after configuration approval

Read-only catalog comparison identified the hosted Auth signup trigger and email synchronization trigger and found zero conflicting notification groups for the proposed unique-index replacement at the time of inspection. Recheck before any hosted migration. The four hosted-only migration definitions and the differing shared Auth-trigger entry were replayed only in an isolated local stack. See [the exact reconciliation plan](MIGRATION_RECONCILIATION.md).

In local invite-only mode the portal hides public registration and Express rejects public provisioning and non-admitted accounts. The candidate pins the allowed institution and administrator. Admission requires the exact individually invited Auth ID and current confirmed email. Roster tables and admission RPCs are inaccessible to client roles. Hosted Auth public signup and SMTP settings remain unchanged pending separate approval. The approved rollout must explicitly disable public signup at Supabase and verify the exact password setup redirect.

No Render management credential was available. Service ownership, repository, branch, current plan/configuration, and the approved origin for learnplus remain unverified. No evidence independently confirms the previously exposed credentials were revoked or rotated.

## Production release checkpoint

The release scan found no matching credential patterns in eligible source and reachable Git history. Hosted credential rotation is pending verification. [Current gate report](PRODUCTION_RELEASE_READINESS.md)

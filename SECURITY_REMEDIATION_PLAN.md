# Security remediation plan

## Phase 2 findings and boundary

These exposures are confirmed from the checked-in migrations and application routes. Hosted policy and grant parity require local and separately authorized environment verification.

| Surface | Current path and required control |
| --- | --- |
| public.student_agent_records | The student_agent_records_owner_access FOR ALL policy in 202607050001_student_agent_schema.sql checks owner and course access. Authenticated grants include SELECT payload, INSERT, UPDATE payload/course_id and DELETE. An eligible owner can call Supabase directly and read practice answer_index, reference_answer, rubric and explanation, even though FastAPI redacts the public practice question. |
| Practice and mastery records | The same grants allow writes to practice_assessments, practice_submissions, concept_mastery and learning_profiles. Ownership checks scope the actor but do not establish trusted provenance. Malformed or forged records can affect scoring, analysis and recommendations. |
| record_concept_mastery_evidence | The SECURITY DEFINER function in 202607050002_ai_service_learning_rpc.sql grants EXECUTE to authenticated. It checks role and course access, then accepts caller-supplied correctness and source IDs without binding them to a persisted server-graded response. Replays can increase counts. |
| record_ai_learning_activity | The same migration allows authenticated students to submit activity type and assessment ID with course access. It does not establish a committed graded source or retry identity. |
| Application dependencies | FastAPI Assessment generates and evaluates practice. SupabaseLearningRepository uses a student-scoped client for practice writes and RPCs. Learning agents read derived results. The separate official assessment answer-key tables, faculty draft access and SQL grading must retain their current contracts. |

Phase 2 keeps the public question allowlist, verifies course access before tutor retrieval and for scoped mastery, rejects malformed mastery records, and limits data passed into agent handoffs and logs. These controls operate inside the application. Direct database access and callable RPC exposure remain.

## Security gate before enabling Phase 3

1. Inventory effective grants, policies, routines and current callers on a disposable database. Capture ownership and course membership rules and preserve historical IDs and counts.
2. Add a private or backend-only answer-reference store and a student-visible projection with only prompts, options and published result fields. Keep faculty access scoped to assigned courses. Revoke student payload column reads that could return protected grading data. Restrict direct writes and deletes of server-owned practice and derived evidence. Use role-specific policies for any remaining student-managed fields.
3. Introduce a trusted write boundary using narrowly scoped server-only RPCs or server credentials. If using a service role, explicitly check verified actor, approval, tenant, enrollment and ownership before every operation. Lock SECURITY DEFINER search paths and grants. Keep service credentials server-side.
4. Validate question and answer IDs server-side, compute MCQ scores deterministically, and validate descriptive scores. Commit attempt, answers, results and published state before downstream learning. Resolve mastery and activity only from eligible server-graded results. Use stable response/event IDs and uniqueness for replay-safe updates.
5. Backfill additively and restrict legacy reads at cutover. Preserve existing published results and historical IDs. Treat unverifiable legacy evidence as estimated or provenance unknown. Dual-read only through a protected boundary. Revoke legacy authenticated mutation/RPC access in the coordinated cutover so it cannot bypass the new path.
6. Verify that the old and new clients can load authorized questions and results. Keep rollback paths within the protected interface. Use reviewed backups and rehearse rollback locally without reopening direct answer-key access.

## Security regression tests

- Test direct authenticated REST and RPC permissions in pgTAP or disposable Postgres. A student must be denied raw key reads and direct practice-result, activity and mastery writes. Test public, anonymous, enrolled, withdrawn, foreign tenant, faculty and server roles.
- Verify owned/non-owned and pre/post-publication paths, post-submission fields, assigned faculty draft access, official grading and private downloads. Confirm the user cannot spoof actor, score, correctness, source IDs or published state.
- Test repeated and concurrent submission, interrupted grading, invalid Groq output, transient provider failure and failure after committing results. Confirm one evidence event per eligible graded response and that saved results remain available.
- Compare historical row counts, stable IDs and authorized read behavior on synthetic legacy fixtures. Confirm response, telemetry and logs contain no protected answers, raw prompt or credentials.

The security gate must pass before the Phase 3 assignment lifecycle can be enabled. No migration or production service change is part of Phase 2.

## Phase 3 local remediation

202611260001_secure_assignment_lifecycle.sql revokes raw table and column grants on student_agent_records, removes its owner write/read policy, and revokes execution of the legacy student-callable mastery/activity writers. Direct writes to student_progress, recommendations and learning_path_nodes are restricted. Institutional score publication and grading retain their existing service and RPC boundaries. A missing is_approved column is added for fresh installations. Existing approval values are preserved and the new field cannot be written by students.

The new public.secure_assignment RPC is executable by service_role only. It verifies an approved student and compares enrollment and institution for each course. Functions use an empty search path with qualified objects. The FastAPI service supplies an actor obtained from verified authentication. Student-facing reads use explicit public response models and reveal keys only after publication. Faculty continue to use the existing institution-scoped grading routes. Private AI practice remains student-owned.

Historical records stay in the existing table. Authenticated learner summaries can read an owned, course-filtered SQL projection with only estimate fields or an old practice percentage. That projection excludes questions, answer references and response text. Historical evidence retains its original provenance limitations and cannot become Phase 3 eligible through acknowledgement. Legacy AI assessment writes are gated. No migration was applied to the hosted project.

Run the PostgreSQL grant checks and the synthetic Auth/PostgREST/FastAPI smoke against the local stack before enabling the flag. The native PostgreSQL fixture additionally tests concurrent numbering, immutable drafts, idempotent publication and acknowledgement, and result preservation when analysis is marked failed.

The local gate passed 31 pgTAP checks, direct PostgREST denials with authenticated synthetic users, and a FastAPI lifecycle test on the disposable Supabase stack. A separate PostgreSQL 18 fixture passed concurrency and replay checks. The hosted project's effective grants remain outside this verification.

## Phase 4A evidence permissions

202611280001_trusted_assignment_evidence.sql creates private claim and question evidence tables with row-level security and no browser-role grants. Only the service role can invoke the public evidence RPC. The RPC validates the approved actor, assignment ownership, current course authorization and publication/acknowledgement state. The Phase 3 API retains its response shape. Its former generic analysis action is denied because processing changes now require an active claim.

The RPC sources every score and response from committed server records. An expired worker cannot complete or fail a replacement claim. A retry after a lost completion response cannot duplicate committed rows. Acknowledgement or processing failure leaves published grades available. Direct PostgREST denials and concurrent scoped processing were tested on disposable local Supabase. Hosted grants and data were outside this verification.

## Phase 4 analysis storage

The learning analysis table is in the private schema with RLS enabled and no direct role grants. The SECURITY DEFINER function uses an empty search path and grants EXECUTE only to service_role. It rechecks the current authorized snapshot and requires a live lease token for mutations. Browser traffic uses validated-student API endpoints. The existing local feature gate remains in place.

## Keyword retrieval controls

PostgreSQL validates the authenticated approved account and optional course access, then searches only the active document generation. A foreign document must be explicitly published to the requested course and linked to a published course material. The function has an empty search path, bounded input and no anonymous execute grant. The existing authenticated ingestion path uses only granted columns and never returns chunk-write payloads. Local coverage checks authorization, publication and generation isolation.


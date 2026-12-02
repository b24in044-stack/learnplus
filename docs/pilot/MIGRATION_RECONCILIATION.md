# Hosted migration reconciliation

The configured hosted project and the disposable local stack were queried in read-only mode. The [catalog comparison](MIGRATION_CATALOG_DIFF.md) lists object keys and definition-hash differences. It is a drift inventory, including the 20 earlier local-only versions, rather than an executable hosted migration list. The pilot tail adds class and roster data, canonical subjects, explicit class-course scoping and safe nullable faculty employee-ID handling.

| Hosted history entry | Observed change | Proposed treatment |
| --- | --- | --- |
| `202611080001` | A different `handle_new_auth_user` definition under an otherwise shared version | Preserve the hosted definition in the baseline rehearsal. Confirm its signup, invitation and profile defaults before enabling pilot admission. |
| `202611150001` | Legacy practice assessment lifecycle RPCs and backend-only policies | Preserve existing legacy records and functions. The secure assignments and worker migrations build a separate lifecycle with protected evidence. Verify both authorization contracts. |
| `202611150002` | Attendance correction table, index, RLS and an atomic attendance save RPC | Preserve the hosted correction history and API. There is no equivalent migration in the local tail. |
| `202611150003` | Project scope helpers and replacement policies | The later local recursion correction overlaps this behavior. Rehearse its replacement policy definitions and cross-institution denials while preserving hosted helper functions and project data. |
| `202611150004` | An execute grant for course Storage path validation | Preserve until the later Storage authorization migrations are reviewed. Verify the final state of grants, tenant scopes and private document access. |

## Candidate order for rehearsal

1. Replay the shared baseline in order, substituting the exact recorded hosted Auth trigger and inserting all four hosted-only entries at their original positions.
2. Apply `202611260001` for secure assignments. Follow with `202611280001` through `202611280004` for evidence, student modeling, analysis and history pagination.
3. Apply `202611280005` and `202611280006` for lexical search and ingestion, then `202611280007` and `202611280008` for account status and project scope.
4. Apply `202611290001` through `202611290009` in order for Coding Lab records, graph persistence, conversation scopes, file/Storage handling, vector matching and notification deduplication.
5. Apply `202611300001` through `202611300005` in order for project guides, publication, pilot roster, canonical subjects, pilot-course scoping and nullable faculty employee IDs.

Hosted profiles.email is non-null text without a default. The local schema uses an empty-string default. Preserve the hosted default behavior. The embedding is 384-dimensional on both sides, initially non-null on hosted and nullable locally. The lexical ingestion migration deliberately permits null vectors. Both indexes use HNSW cosine matching. The differing index text qualifies the pgvector operator class on hosted. The existing hosted notification index is partial on non-null entity IDs. The proposed full index requires a duplicate preflight and does not delete records. The hosted read-only preflight found zero conflicting non-null notification groups. The active Auth triggers call handle_new_auth_user on creation and sync_auth_user_email on email update. Match live function identities by argument types as well as display names. Keep hosted additions such as attendance corrections in the expected post-rehearsal catalog.

```shell
# Read-only hosted lookup. Use the verified project reference from secure configuration.
supabase db query "select version,name from supabase_migrations.schema_migrations order by version" --remote="$PILOT_PROJECT_REF" --read-only -o json

# From the project root. The script owns a uniquely named disposable local stack.
python -m scripts.rehearse_pilot_migrations
```

## Isolated rehearsal result

The recorded hosted baseline replayed successfully, including all four hosted-only entries and the hosted Auth-trigger ledger variant. All 23 candidate tail migrations applied in the isolated stack. All 102 pgTAP checks passed. The local onboarding integration also staged the actual 64-student and six-faculty CSVs, verified 384 unique student-course pairs, tested six pilot courses alongside three unrelated active courses, and confirmed no Auth invitations were created for real addresses. This rehearsal used no hosted writes. Keep the exact final dry-run manifest, hosted duplicate preflight, reviewed backup, and restore rehearsal as approval gates.

## Hosted execution plan after a separate approval

1. Acquire a verified session connection for the same hosted project, independently confirm the maintenance project reference, and capture encrypted schema and record backups in institution-approved storage. Review Auth export privileges before proceeding and separately back up Storage objects. Record checksums, the backup timestamp, Render deploy ID and current configuration. Rehearse restore in a disposable project.
2. With PostgreSQL connection values already supplied through the approved environment, run the following in the encrypted backup destination. Restrict access to these files and verify their contents and restore coverage before changing the hosted schema.

```shell
pg_dump --format=custom --no-owner --file=pre-pilot.dump
pg_restore --list pre-pilot.dump
# For restore rehearsal only, switch the connection environment to the isolated restore target first.
pg_restore --exit-on-error --no-owner --dbname="$PILOT_RESTORE_DB_NAME" pre-pilot.dump
```

3. Prepare a separate, reconciled deployment workspace with the four hosted-only files recovered from the reviewed ledger and a checksum-approved local tail. A dry run of `supabase db push --remote="$PILOT_PROJECT_REF" --dry-run` must show the approved manifest exactly. Any mismatch stops the procedure. Do not use migration repair, database reset, or an include-all override to bypass drift.
4. After explicit approval of the exact manifest and a maintenance window, run `supabase db push --remote="$PILOT_PROJECT_REF"` from that reconciled workspace. Read the resulting ledger and verify schema, record counts, RLS, bucket privacy and feature smoke checks before opening the pilot.
5. On failure, pause traffic and preserve diagnostics and the current database state. Roll the web service back to the previously verified image if it is compatible with the current schema. For data recovery, validate the encrypted backup in isolation first and obtain explicit approval before changing the hosted database. Prefer a forward corrective migration for additive schema problems.

## Production release checkpoint

The independent rehearsal matched the full 22-file dry run and passed 102 pgTAP checks. A synthetic backup marker was restored to a separate local database. Full hosted recovery is pending. [Current gate report](PRODUCTION_RELEASE_READINESS.md)

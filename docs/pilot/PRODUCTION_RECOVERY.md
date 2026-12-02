# Production recovery rehearsal

The existing exports cover public and Auth records and Storage metadata. The schema restore stopped with SQLSTATE `3F000` when a policy referenced `private.can_manage_course` or `private.has_course_access`. The schema exports omit the private schema. The failed restore applied zero production data rows. The live catalog reports 18 private functions, all with explicit ACLs, and 78 policies with direct dependencies on private functions.

## Capture one recovery point

Use an authorized direct or session connection to the verified Supabase project. Keep archives, connection settings, manifests and row counts in the institution's approved encrypted backup location. Pause application, Auth and Storage writes during the coordinated capture once authorized. Record the project reference, provider Postgres and extension versions, current application revision, capture interval and migration ledger.

1. Take a custom-format database archive with the application schemas, including `public` and `private`. Include the migration ledger or export it separately with checksums. Inventory dependencies on other schemas via `pg_depend`, extension requirements via `pg_extension`, and cluster roles, memberships and grants via the PostgreSQL catalogs. Capture the exact routine definitions, owners, ACLs and security-definer search paths.
2. Separately capture recoverable Auth rows and identities, Storage bucket/object metadata, managed-schema modifications, and project-level settings through supported interfaces. Include application triggers and policies on managed tables and the exact Auth and Storage engine versions. Capture `auth.schema_migrations` and `storage.migrations` explicitly. A schema and data dump alone can omit these ledgers and cause the services to replay migrations on an already-migrated schema. Record database references to stored files and independently download their object bytes. Verify object count, size and SHA-256 against the inventory while writes remain paused.
3. Check that every archive is readable, record its SHA-256, and store the backup manifest separately. Resume writes when the coordinated capture is complete.

## Isolated restore order

Use a disposable PostgreSQL/Supabase environment with no public listener, SMTP, external Auth hooks, signed webhooks or outbound application services. Production connections and provider credentials must be absent from the restore environment.

1. Install the compatible Supabase-managed schema baseline and extensions. Reconcile roles and grants with the destination's managed roles.
2. Restore application schemas, types, tables and pre-data definitions. Include the real private helpers and their dependencies. Compare routine definitions, owners and search paths against the production inventory.
3. Restore database data and supported Auth/Storage metadata using archive order and a reviewed managed-schema import list. Validate counts and required identity joins. Inspect required policies, grants and constraints before and after loading.
4. Restore post-data constraints, indexes, triggers, policies and grants in dependency order. Retain the exact policy definitions. For policies and triggers on managed tables, apply captured application changes to the initialized destination once the referenced functions and tables exist.
5. Restore object bytes through the isolated Storage service or a compatible object-store restore. Keep Auth email and external hooks disabled. Compare each restored object's checksum, bucket and path to the manifest, and verify references from Storage metadata and application records.
6. Verify administrator access locally, expected RLS allows and denials, and representative student and faculty reads. Compare table counts, FK validity, Auth identities, role grants, triggers, and RLS policy definitions against the capture.

Hosted Supabase provisions Auth, Storage, platform roles, and extensions separately. Managed object ownership and ACLs may require the provider's supported recovery workflow. Project secrets, Auth provider configuration, and actual Storage bytes require separate capture. A successful PostgreSQL import alone leaves those recovery checks open.

## Actual isolated recovery

A read-only export from project `nolqcxsitmdkeremwvqa` captured the private schema separately and the combined public, private, Auth, and Storage schema. The combined schema restored into a network-disabled Supabase PostgreSQL 17 container using its local bootstrap owner so original ownership statements could run.

The actual data export restored 12 profiles, 12 Auth users, and 12 Auth identities. All 145 foreign keys were checked with zero orphan references. Both confirmed administrators retained their identities. A restored administrator's own profile was visible under the authenticated RLS role with that administrator's local subject claim. The database retained 101 policies, two Auth triggers, and 18 private routines with explicit ACLs.

An Auth API rehearsal restored the exact 85-entry managed Auth ledger into a separate network-disabled clone. GoTrue used the recovered authenticated audience. The test set a temporary credential on one confirmed administrator in the clone, signed in, verified the existing email identity, and confirmed that a wrong password was rejected. Signup and outbound email were disabled. The original recovered credential and all hosted credentials were preserved.

The saved Storage object matched its restored bucket and object metadata and two application file references. A Storage API rehearsal used a separate network-disabled clone with the exact 82-entry Storage migration ledger. The authorized identity downloaded the saved bytes and their SHA-256 matched. An unrelated authenticated identity and an anonymous request were denied. The schema, data, ledgers, and Storage bytes were captured separately, so this result validates the tested recovery inputs without establishing an atomic recovery point.

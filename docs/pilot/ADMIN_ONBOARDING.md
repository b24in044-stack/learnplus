# Single-class pilot onboarding

The approved architecture is for Kakatiya Institute of Technology and Science, Warangal, Department of CSE Internet of Things. Obtain the official year, semester, section, subjects, and verified email lists from the college. Keep completed rosters in approved institutional storage.

## Set up the class and stage the roster

1. Sign in as the authorized administrator and choose the approved institution. Create its department and class branch in Academic Management.
2. Open College pilot class and choose the department and branch. Save the official academic year, semester, and section labels. The labels belong to this pilot class. Existing academic year and semester records remain intact.
3. Create the five or six pilot subjects in the selected branch. In invite-only mode, leave faculty unassigned at first. Each new pilot subject creates an associated course and canonical subject. Faculty allocation follows admission. The six-course limit and student auto-enrollment apply only to courses associated with this pilot class; unrelated active branch courses remain unchanged.
4. Export the Excel worksheets as UTF-8 CSV using the [student template](students.csv) and [faculty template](faculty.csv). Use the department code shown in the portal. Keep student identifiers as text. Leave faculty `employee_id` blank during staging; an administrator may add an official ID after verifying it. Faculty subject codes use a vertical bar between codes, for example `CODE1|CODE2`, and must match pilot course codes.
5. Pick the roster type, upload the CSV, and select Preview roster. Review each record and correct all errors before staging. Staging commits a batch of up to 100 entries in one transaction and records an audit event. The portal does not create Auth accounts from CSV or send mail.
6. Reconcile existing same-institution accounts before staging a roster that includes them. Duplicate institutional identifiers or emails need administrator review. Class scope is locked after staging to prevent moving a roster to another class.

## Admit individually confirmed invitees after approval

1. After approval to onboard real users, send an individual Supabase Auth invitation only to the exact verified email from a staged row. Use the institution-approved SMTP sender and configure the invitation redirect to the exact approved site with `/?pilotSetup=1`. Verify mail confirmation and password setup with an authorized test account first.
2. Each recipient opens their link and sets an individual password. The app's password setup route uses that Supabase session. A confirmed account waits for an administrator to admit it.
3. Open the staged roster and select Admit confirmed invitee. Admission matches the confirmed invited Auth account, its email, and the institution. It binds the account ID, sets the role, enrolls the student only in active pilot-associated courses or assigns the faculty member to approved pilot courses, and records the change. It does not create an employee ID.
4. Verify the actual roster and allocations. Use the student status panel to check activation and deactivation. Do not send shared passwords or reuse another person's invitation.
5. After verifying a faculty member's official employee ID, enter it on that admitted faculty row and select Save verified ID. Existing employee IDs cannot be overwritten through this flow.
6. Enable both invite-only app flags and disable public signup in hosted Supabase only after hosted configuration approval and a successful admin recovery test.

The local synthetic test generated individual invitation links without sending email. It exercised password setup through local Auth, enrollment, faculty allocation, and student deactivation. Hosted SMTP delivery and invitation redirects remain acceptance checks.

## Production release checkpoint

The real roster and hosted SMTP, redirect and password-setup checks are pending. Sending real invitations requires separate approval. [Current gate report](PRODUCTION_RELEASE_READINESS.md)

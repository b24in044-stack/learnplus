import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import type { AdminSection } from '../../types';
import { AdminOverview } from './AdminOverview';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Dialog } from '../ui/Dialog';

type ClassScope = {
  department_id: string;
  branch_id: string;
  academic_year: string;
  semester: string;
  section: string;
};
type RosterPreview = { valid: boolean; rows: Array<{ record: number; email: string; full_name: string; issues: string[] }> };
type AccountPreview = {
  valid: boolean;
  confirmation_token: string;
  rows: Array<{
    roster_id: string;
    email: string;
    full_name: string;
    account_role: string;
    existing_account: boolean;
    courses: string[];
    new_enrollments: number;
    issues: string[];
  }>;
  existing_accounts: number;
  linkable_existing_accounts: number;
  expected_new_enrollments: number;
};
type AccountLinkResult = {
  results: Array<{
    roster_id: string;
    email: string;
    account_role: string;
    status: 'linked' | 'already_linked' | 'reset' | 'failed';
    temporary_password?: string;
    detail?: string;
  }>;
};
type AccountStatus = 'not_created' | 'existing_unlinked' | 'active' | 'disabled' | 'pending_approval' | 'conflict';
type RegistrationStatus = 'not_registered' | 'email_unverified' | 'password_not_set' | 'suspended'
  | 'profile_missing' | 'profile_conflict' | 'password_change_required' | 'auth_account_mismatch'
  | 'multiple_auth_accounts' | 'ready';
type BulkOperation = 'activate_students' | 'activate_faculty' | 'activate_selected' | 'enroll_students' | 'assign_faculty_courses';
type BulkPreview = {
  operation: BulkOperation;
  rows: Array<{
    roster_id: string;
    full_name: string;
    email: string;
    account_role: string;
    registration_status: RegistrationStatus | string;
    administrative_status: string;
    eligible: boolean;
    reason: string | null;
    official_course_count: number;
    active_enrollments: number;
    assigned_courses: number;
    course_ids: string[];
  }>;
  summary: {
    total: number;
    eligible: number;
    skipped: number;
    expected_role_count: number;
    roster_complete: boolean;
    official_course_count: number;
  };
  confirmation_token: string;
};
type BulkResult = {
  operation: BulkOperation;
  results: Array<{ roster_id: string; account_role: string; status: 'success' | 'failed' | 'skipped'; detail: string | null; changed: number; skipped: number }>;
  summary: { succeeded: number; failed: number; skipped: number };
};
type Entry = {
  id: string;
  email: string;
  full_name: string;
  account_role: string;
  auth_user_id: string | null;
  account_id: string | null;
  account_linked: boolean;
  registration_status: RegistrationStatus;
  is_active: boolean;
  is_approved: boolean;
  employee_id: string | null;
  institutional_id: string | null;
  roster_identity_status: 'unverified' | 'roster_verified';
  status: AccountStatus;
  courses: Array<{ id: string; code: string; title: string; active: boolean }>;
};
type Structure = Awaited<ReturnType<typeof api.getAdminAcademicStructure>>;

const emptyClass: ClassScope = { department_id: '', branch_id: '', academic_year: '', semester: '', section: '' };
const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

export function PilotRoster({
  institutionId,
  structure,
  section,
  institutionActiveEnrollments,
  institutionName,
  agentStatus,
  onNavigateSection,
  onOpenAttendance,
}: {
  institutionId: string;
  structure: Structure;
  section: string;
  institutionActiveEnrollments?: number;
  institutionName?: string;
  agentStatus?: { agents: Array<{ agent_id: string; status: 'available' | 'degraded' | 'unavailable' }>; ragAvailable: boolean } | null;
  onNavigateSection?: (section: AdminSection) => void;
  onOpenAttendance?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<ClassScope>(emptyClass);
  const [roster, setRoster] = useState<Entry[]>([]);
  const view = section === 'Faculty' ? 'faculty' : 'student';
  const [courses, setCourses] = useState<Array<{ id: string; code: string; title: string; active_enrollments: number }>>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [role, setRole] = useState('student');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<RosterPreview>();
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [accountPreview, setAccountPreview] = useState<AccountPreview | null>(null);
  const [resetTarget, setResetTarget] = useState<Entry | null>(null);
  const [administratorPassword, setAdministratorPassword] = useState('');
  const [accountResults, setAccountResults] = useState<AccountLinkResult['results'] | null>(null);
  const [bulkPreview, setBulkPreview] = useState<BulkPreview | null>(null);
  const [bulkResults, setBulkResults] = useState<BulkResult | null>(null);
  const [employeeIdInputs, setEmployeeIdInputs] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    const state = await api.managePilot<{ scope: ClassScope | null; roster: Entry[]; courses: typeof courses }>(institutionId, 'load');
    setScope(state.scope ?? emptyClass);
    setRoster(state.roster);
    setCourses(state.courses);
    setEmployeeIdInputs({});
    setOpen(true);
  };
  const operate = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Pilot request failed.'); }
    finally { setBusy(false); }
  };
  useEffect(() => { void operate(load); }, [institutionId]);
  useEffect(() => {
    setQuery('');
    setStatus('');
    setPage(0);
    setSelectedAccountIds([]);
    setAccountPreview(null);
    setAccountResults(null);
    setBulkPreview(null);
    setBulkResults(null);
  }, [section]);

  const students = roster.filter((entry) => entry.account_role === 'student');
  const faculty = roster.filter((entry) => entry.account_role === 'faculty');
  const activePairs = students.reduce((total, entry) => total + entry.courses.filter((course) => course.active).length, 0);
  const expectedPairs = students.reduce((total, entry) => total + entry.courses.length, 0);
  const legacyEnrollments = institutionActiveEnrollments === undefined
    ? null
    : Math.max(0, institutionActiveEnrollments - activePairs);
  const visible = (view === 'student' ? students : faculty).filter((entry) =>
    (!status || entry.status === status) && [entry.full_name, entry.email, entry.institutional_id]
      .some((value) => (value ?? '').toLowerCase().includes(query.trim().toLowerCase())));
  const pageSize = Math.max(20, visible.length);
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const statusLabel = (value: AccountStatus) => ({
    not_created: 'Not created',
    existing_unlinked: 'Existing account - not linked',
    active: 'Active',
    disabled: 'Disabled',
    pending_approval: 'Pending approval',
    conflict: 'Admin review required',
  })[value];
  const registrationLabel = (value: RegistrationStatus) => ({
    not_registered: 'Not registered',
    email_unverified: 'Email not verified',
    password_not_set: 'Password setup incomplete',
    suspended: 'Auth account suspended',
    profile_missing: 'Profile missing',
    profile_conflict: 'Profile conflict',
    password_change_required: 'Password change required',
    auth_account_mismatch: 'Auth account mismatch',
    multiple_auth_accounts: 'Multiple Auth accounts',
    ready: 'Verified; password ready',
  })[value] || value;
  const bulkOperationLabel = (operation: BulkOperation) => ({
    activate_students: 'Activate all students',
    activate_faculty: 'Activate all faculty',
    activate_selected: 'Activate selected accounts',
    enroll_students: 'Enroll students in official courses',
    assign_faculty_courses: 'Assign staged faculty courses',
  })[operation];
  const previewAccountLinking = () => void operate(async () => {
    if (!selectedAccountIds.length) throw new Error('Select at least one roster member.');
    setAccountResults(null);
    setAccountPreview(await api.managePilot<AccountPreview>(institutionId, 'accountPreview', {
      rosterIds: selectedAccountIds,
    }));
  });
  const linkSelectedAccounts = () => void operate(async () => {
    if (!accountPreview) throw new Error('Preview the selected accounts before linking them.');
    const result = await api.managePilot<AccountLinkResult>(institutionId, 'accountLink', {
      rosterIds: accountPreview.rows.map((row) => row.roster_id),
      confirmation_token: accountPreview.confirmation_token,
    });
    setAccountResults(result.results);
    setSelectedAccountIds([]);
    setAccountPreview(null);
    await load();
  });
  const previewBulk = (operation: BulkOperation, rosterIds?: string[]) => void operate(async () => {
    setBulkResults(null);
    setBulkPreview(await api.managePilot<BulkPreview>(institutionId, 'bulkPreview', { operation, rosterIds }));
  });
  const executeBulk = () => void operate(async () => {
    if (!bulkPreview) throw new Error('Preview the bulk operation before confirming it.');
    const result = await api.managePilot<BulkResult>(institutionId, 'bulkExecute', {
      operation: bulkPreview.operation,
      rosterIds: bulkPreview.operation === 'activate_selected' ? bulkPreview.rows.map((row) => row.roster_id) : undefined,
      confirmation_token: bulkPreview.confirmation_token,
    });
    setBulkResults(result);
    setBulkPreview(null);
    setSelectedAccountIds([]);
    await load();
  });
  const resetAccountPassword = (entry: Entry, password: string) => void operate(async () => {
    setAccountResults(null);
    const result = await api.managePilot<{ temporaryPassword: string }>(
      institutionId,
      'accountResetPassword',
      { administratorPassword: password },
      entry.id,
    );
    setAccountResults([{
      roster_id: entry.id,
      email: entry.email,
      account_role: entry.account_role,
      status: 'reset',
      temporary_password: result.temporaryPassword,
    }]);
    setAccountPreview(null);
    setNotice('Temporary password generated. It is shown once; distribute it directly and securely.');
    await load();
  });
  const setAccountStatus = (entry: Entry, active: boolean) => void operate(async () => {
    await api.managePilot(institutionId, 'accountStatus', { active }, entry.id);
    await load();
    setNotice(active ? 'Account activated.' : 'Account deactivated.');
  });
  const allAccountIdsSelected = roster.length > 0 && selectedAccountIds.length === roster.length;
  if (section === 'Overview') {
    return (
      <AdminOverview
        institutionName={institutionName}
        roster={open ? roster : []}
        courses={open ? courses : []}
        institutionActiveEnrollments={open ? institutionActiveEnrollments : undefined}
        agentStatus={agentStatus ?? null}
        academicDataAvailable={open && !error}
        onRetry={() => void operate(load)}
        onNavigateSection={onNavigateSection}
        onOpenAttendance={onOpenAttendance}
      />
    );
  }

  return <Card className="space-y-4 p-5">
    <h2 className="text-base font-semibold">College pilot class</h2>
    {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    {notice && <p className="text-sm text-green-700" role="status">{notice}</p>}
    {!open ? <Button type="button" isLoading={busy} onClick={() => void operate(load)}>Reload pilot class</Button> : <>
      {section === "Overview" && <>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Pilot totals">
        <span><strong>{students.length}</strong> students ({students.filter((entry) => entry.status === 'active').length} active)</span>
        <span><strong>{faculty.length}</strong> faculty ({faculty.filter((entry) => entry.status === 'active').length} active)</span>
        <span><strong>{activePairs}</strong> of {expectedPairs} pilot enrollments active</span>
        {legacyEnrollments !== null && <span><strong>{legacyEnrollments}</strong> legacy enrollments</span>}
      </div>
      <p className="text-sm text-slate-600">
        {courses.length} official pilot courses / {roster.filter((entry) => entry.registration_status !== 'ready').length} accounts not ready for activation.
        {' '}Administrative activation is separate from completed registration and login readiness.
      </p>
      </>}
      {section === 'Courses' && <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50"><tr><th className="p-3">Course</th><th className="p-3">Faculty assignment</th>
            <th className="p-3">Active enrollments</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{courses.map((course) => {
            const assigned = faculty.find((entry) => entry.courses.some((item) => item.id === course.id));
            return <tr key={course.id}><th scope="row" className="p-3">{course.code} / {course.title}</th>
              <td className="p-3">{assigned?.full_name ?? 'Unassigned'}
                {assigned && <span className="block text-slate-600">{assigned.courses.find((item) => item.id === course.id)?.active ? 'Active access' : 'Staged assignment'}</span>}
              </td><td className="p-3">{course.active_enrollments} of {students.length}</td></tr>;
          })}</tbody>
        </table>
      </div>}
      {section === 'Account Management' && <>
        <p className="text-sm text-slate-600">
          Linking requires an existing Auth account with a verified email, completed password setup, and a matching profile. This does not create accounts, verify email, or bypass password setup.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allAccountIdsSelected} disabled={busy}
              onChange={(event) => setSelectedAccountIds(event.target.checked ? roster.map((entry) => entry.id) : [])} />
            Select all {roster.length} roster members
          </label>
          <Button type="button" variant="outline" disabled={!selectedAccountIds.length || busy}
            onClick={previewAccountLinking}>Preview selected links</Button>
          <Button type="button" variant="outline" disabled={!selectedAccountIds.length || busy}
            onClick={() => previewBulk('activate_selected', selectedAccountIds)}>Preview selected activation</Button>
          <span className="text-sm text-slate-600">{selectedAccountIds.length} selected</span>
        </div>
        {accountPreview && <div className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50 p-4">
          <h3 className="font-semibold text-slate-900">Verified account-link preview</h3>
          <p className="text-sm text-slate-700">
            {accountPreview.linkable_existing_accounts} verified accounts ready to link · {accountPreview.existing_accounts} existing profiles ·
            {' '}{accountPreview.expected_new_enrollments} new student-course enrollments
          </p>
          <ul className="max-h-56 space-y-1 overflow-auto text-sm">
            {accountPreview.rows.map((row) => <li key={row.roster_id}>
              {row.full_name} · {row.email} · {row.existing_account ? 'Existing account' : 'No existing account'}
              {row.courses.length > 0 && <span className="block text-slate-600">{row.courses.join(', ')}</span>}
              {row.issues.length > 0 && <span className="block text-red-700">{row.issues.join(' ')}</span>}
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || !accountPreview.valid} onClick={linkSelectedAccounts}>
              Link {accountPreview.linkable_existing_accounts} verified account{accountPreview.linkable_existing_accounts === 1 ? '' : 's'}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAccountPreview(null)}>Cancel</Button>
          </div>
        </div>}
        {bulkPreview && <div className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50 p-4">
          <h3 className="font-semibold text-slate-900">{bulkOperationLabel(bulkPreview.operation)} preview</h3>
          <p className="text-sm text-slate-700">
            {bulkPreview.summary.eligible} eligible · {bulkPreview.summary.skipped} skipped ·
            {' '}{bulkPreview.summary.total} reviewed · {bulkPreview.summary.official_course_count} official courses
            {!bulkPreview.summary.roster_complete && ' · Expected roster size is incomplete'}
          </p>
          <ul className="max-h-56 space-y-1 overflow-auto text-sm">
            {bulkPreview.rows.map((row) => <li key={row.roster_id}>
              {row.full_name} · {row.email} · {row.eligible ? 'Ready' : `Skipped: ${row.reason || 'not eligible'}`}
              <span className="block text-slate-600">
                Registration: {registrationLabel(row.registration_status as RegistrationStatus)} ·
                {' '}administrative status: {row.administrative_status} ·
                {' '}active enrollments: {row.active_enrollments} · assigned courses: {row.assigned_courses}
              </span>
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || bulkPreview.summary.eligible === 0} onClick={executeBulk}>
              Confirm and execute {bulkOperationLabel(bulkPreview.operation).toLowerCase()}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setBulkPreview(null)}>Cancel</Button>
          </div>
        </div>}
        {bulkResults && <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4" role="status">
          <h3 className="font-semibold text-slate-900">{bulkOperationLabel(bulkResults.operation)} results</h3>
          <p className="text-sm text-slate-700">
            {bulkResults.summary.succeeded} succeeded · {bulkResults.summary.failed} failed · {bulkResults.summary.skipped} skipped
          </p>
          <ul className="max-h-56 space-y-1 overflow-auto text-sm">
            {bulkResults.results.map((result) => {
              const entry = roster.find((item) => item.id === result.roster_id);
              return <li key={result.roster_id}>
                {entry?.full_name || result.roster_id} · {result.status} · {result.detail || 'Completed'}
              </li>;
            })}
          </ul>
        </div>}
        <Dialog isOpen={!!resetTarget} onClose={() => { setResetTarget(null); setAdministratorPassword(''); }}
          title="Confirm password reset" description="Re-enter your administrator password to generate a temporary credential.">
          <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            if (resetTarget) resetAccountPassword(resetTarget, administratorPassword);
            setResetTarget(null);
            setAdministratorPassword('');
          }}>
            <label className="grid gap-1 text-sm">Administrator password
              <input className={field} type="password" autoComplete="current-password" required
                value={administratorPassword} onChange={(event) => setAdministratorPassword(event.target.value)} />
            </label>
            <Button type="submit" disabled={busy}>Generate temporary password</Button>
          </form>
        </Dialog>
        {accountResults && <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4" role="status">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-slate-900">Account operation results</h3>
            <Button type="button" size="sm" variant="outline" onClick={() => setAccountResults(null)}>Clear credentials</Button>
          </div>
          <p className="text-sm text-slate-700">Linking never creates users or changes their credentials.</p>
          <ul className="space-y-2 text-sm">
            {accountResults.map((result) => <li key={result.roster_id} className="break-all rounded border border-amber-200 bg-white p-3">
              <strong>{result.email}</strong> · {result.account_role} · {result.status}
              {result.temporary_password && <div className="mt-1 font-mono">Temporary password: {result.temporary_password}</div>}
              {result.detail && <div className="mt-1 text-red-700">{result.detail}</div>}
            </li>)}
          </ul>
        </div>}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="Pilot account management">
            <thead className="border-b border-slate-200 bg-slate-50"><tr>
              <th className="p-3">Select</th><th className="p-3">Roster member</th><th className="p-3">Role and courses</th>
              <th className="p-3">Administrative status</th><th className="p-3">Registration readiness</th><th className="p-3">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{roster.map((entry) => <tr key={entry.id}>
              <td className="p-3"><input type="checkbox" aria-label={`Select ${entry.email}`}
                checked={selectedAccountIds.includes(entry.id)}
                onChange={() => setSelectedAccountIds((current) => current.includes(entry.id)
                  ? current.filter((id) => id !== entry.id) : [...current, entry.id])} /></td>
              <th scope="row" className="p-3 font-medium">{entry.full_name}<span className="block font-normal text-slate-600">{entry.email}</span></th>
              <td className="p-3 capitalize">{entry.account_role}
                {entry.courses.map((course) => <span className="block" key={course.id}>{course.code} · {course.title}</span>)}
              </td>
              <td className="p-3"><span className="inline-block rounded bg-slate-100 px-2 py-1">{statusLabel(entry.status)}</span></td>
              <td className="p-3"><span className="inline-block rounded bg-slate-100 px-2 py-1">{registrationLabel(entry.registration_status)}</span>
                <span className="mt-1 block text-xs text-slate-600">
                  {entry.roster_identity_status === 'roster_verified'
                    ? 'Roster identity verified; mailbox ownership not asserted'
                    : 'Roster identity not yet verified; mailbox ownership not asserted'}
                </span>
              </td>
              <td className="p-3"><div className="flex flex-wrap gap-2">
                {(entry.status === 'not_created' || entry.status === 'existing_unlinked') && (
                  <Button type="button" size="sm" variant="outline" disabled={busy}
                    onClick={() => { setSelectedAccountIds([entry.id]); setAccountPreview(null); }}>
                    Select to link existing account
                  </Button>
                )}
                {entry.account_linked && entry.roster_identity_status !== 'roster_verified' && (
                  <Button type="button" size="sm" variant="outline" disabled={busy}
                    onClick={() => { setSelectedAccountIds([entry.id]); setAccountPreview(null); }}>
                    Select to verify roster identity
                  </Button>
                )}
                {entry.auth_user_id && entry.account_linked && entry.status !== 'conflict' && <>
                  <Button type="button" size="sm" variant="outline" disabled={busy}
                    onClick={() => { setAccountResults(null); setResetTarget(entry); }}>Reset password</Button>
                  {entry.status === 'disabled' || entry.status === 'pending_approval'
                    ? <Button type="button" size="sm" disabled={busy} onClick={() => setAccountStatus(entry, true)}>Activate</Button>
                    : <Button type="button" size="sm" variant="outline" disabled={busy}
                      onClick={() => setAccountStatus(entry, false)}>Deactivate</Button>}
                </>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>
      </>}
      {section === 'Settings' && <div className="space-y-3 rounded-lg border border-slate-200 p-4">
        <h3 className="font-medium">Bulk pilot administration</h3>
        <p className="text-sm text-slate-600">
          Preview each operation before confirmation. Only existing accounts with verified email, completed password setup, and matching profiles are eligible.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => previewBulk('activate_students')}>Preview activation: all students</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => previewBulk('activate_faculty')}>Preview activation: all faculty</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => previewBulk('enroll_students')}>Preview student course enrollments</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => previewBulk('assign_faculty_courses')}>Preview faculty course assignments</Button>
        </div>
        {bulkPreview && <div className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50 p-4">
          <h3 className="font-semibold text-slate-900">{bulkOperationLabel(bulkPreview.operation)} preview</h3>
          <p className="text-sm text-slate-700">
            {bulkPreview.summary.eligible} eligible · {bulkPreview.summary.skipped} skipped ·
            {' '}{bulkPreview.summary.total} reviewed · {bulkPreview.summary.official_course_count} official courses
            {!bulkPreview.summary.roster_complete && ' · Expected roster size is incomplete'}
          </p>
          <ul className="max-h-56 space-y-1 overflow-auto text-sm">
            {bulkPreview.rows.map((row) => <li key={row.roster_id}>
              {row.full_name} · {row.email} · {row.eligible ? 'Ready' : `Skipped: ${row.reason || 'not eligible'}`}
              <span className="block text-slate-600">
                Registration: {registrationLabel(row.registration_status as RegistrationStatus)} ·
                {' '}administrative status: {row.administrative_status} · active enrollments: {row.active_enrollments} ·
                {' '}assigned courses: {row.assigned_courses}
              </span>
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || bulkPreview.summary.eligible === 0} onClick={executeBulk}>
              Confirm and execute {bulkOperationLabel(bulkPreview.operation).toLowerCase()}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setBulkPreview(null)}>Cancel</Button>
          </div>
        </div>}
        {bulkResults && <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4" role="status">
          <h3 className="font-semibold text-slate-900">{bulkOperationLabel(bulkResults.operation)} results</h3>
          <p className="text-sm text-slate-700">
            {bulkResults.summary.succeeded} succeeded · {bulkResults.summary.failed} failed · {bulkResults.summary.skipped} skipped
          </p>
          <ul className="max-h-56 space-y-1 overflow-auto text-sm">
            {bulkResults.results.map((result) => {
              const entry = roster.find((item) => item.id === result.roster_id);
              return <li key={result.roster_id}>
                {entry?.full_name || result.roster_id} · {result.status} · {result.detail || 'Completed'}
              </li>;
            })}
          </ul>
        </div>}
      </div>}
      {section === 'Settings' && <details className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer font-medium">Class settings and roster import</summary>
      <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
        event.preventDefault();
        void operate(async () => {
          await api.managePilot(institutionId, 'save', scope);
          setPreview(undefined);
          setNotice('Pilot class saved.');
        });
      }}>
        <label className="grid gap-1 text-sm">Pilot department
          <select className={field} required value={scope.department_id} onChange={(event) =>
            setScope({ ...scope, department_id: event.target.value, branch_id: '' })}>
            <option value="">Select department</option>
            {structure.departments.map((department) => <option key={department.id} value={department.id}>{department.code} {department.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm">Pilot branch
          <select className={field} required value={scope.branch_id} onChange={(event) => setScope({ ...scope, branch_id: event.target.value })}>
            <option value="">Select branch</option>
            {structure.branches.filter((branch) => branch.department_id === scope.department_id)
              .map((branch) => <option key={branch.id} value={branch.id}>{branch.code} {branch.name}</option>)}
          </select>
        </label>
        {([['academic_year', 'Academic year'], ['semester', 'Semester'], ['section', 'Section']] as const).map(([key, label]) => (
          <label className="grid gap-1 text-sm" key={key}>{label}
            <input className={field} value={scope[key]} maxLength={40} required onChange={(event) => setScope({ ...scope, [key]: event.target.value })} />
          </label>
        ))}
        <Button type="submit" disabled={busy}>Save pilot class</Button>
      </form>
      <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-3">
        <select className={field} aria-label="Roster type" value={role} disabled={busy} onChange={(event) => {
          setRole(event.target.value); setPreview(undefined);
        }}>
          <option value="student">Student roster</option><option value="faculty">Faculty roster</option>
        </select>
        <input aria-label="Pilot roster CSV" type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => {
          const file = event.target.files?.[0];
          void operate(async () => {
            setPreview(undefined);
            setCsv('');
            if (!file) return;
            if (file.size > 65_536) throw new Error('Choose a CSV file of no more than 64 KiB.');
            setCsv(await file.text());
          });
        }} />
        <Button type="button" variant="outline" disabled={!csv || busy} onClick={() => void operate(async () => {
          setPreview(undefined);
          setPreview(await api.managePilot<RosterPreview>(institutionId, 'preview', { role, csv }));
        })}>Preview roster</Button>
        <Button type="button" disabled={!preview?.valid || busy} onClick={() => void operate(async () => {
          setPreview(undefined);
          const result = await api.managePilot<{ count: number }>(institutionId, 'stage', { role, csv });
          setCsv('');
          setNotice(`${result.count} roster entries staged. Review verified account linking in Account Management.`);
          await load();
        })}>Stage roster</Button>
      </div>
      {role === 'faculty' && <p className="text-sm text-slate-600">
        Leave employee_id blank during staging. Add an official employee ID only after administrator verification.
      </p>}
      {preview && <ul className="max-h-64 space-y-2 overflow-auto text-sm" aria-label="Roster preview">
        {preview.rows.map((row) => <li key={row.record}>
          Record {row.record} · {row.full_name || row.email} · {row.issues.join(' ') || 'Valid'}
        </li>)}
      </ul>}
      </details>}
      {(section === 'Students' || section === 'Faculty') && <>
      <div className="flex flex-wrap gap-2">
        <input className={field} type="search" aria-label="Search roster" placeholder="Name, email or roll number"
          value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
        <select className={field} aria-label="Account status" value={status}
          onChange={(event) => { setStatus(event.target.value); setPage(0); }}>
          <option value="">All statuses</option>
          {['not_created', 'existing_unlinked', 'active', 'disabled', 'pending_approval', 'conflict'].map((state) => (
            <option key={state} value={state}>{statusLabel(state as AccountStatus)}</option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" aria-label={view === 'student' ? 'Student roster' : 'Faculty roster'}>
        <thead className="border-b border-slate-200 bg-slate-50">
          <tr><th scope="col" className="p-3">Name and email</th><th scope="col" className="p-3">Identifier</th>
            <th scope="col" className="p-3">Courses</th><th scope="col" className="p-3">Status and actions</th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
        {visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((entry) => <tr key={entry.id}>
          <th scope="row" className="p-3 font-medium">
            {entry.full_name}<span className="block font-normal text-slate-600">{entry.email}</span>
          </th>
          <td className="p-3">{entry.account_role === 'student' ? entry.institutional_id : entry.employee_id || 'Pending verification'}
            {entry.account_role === 'student' && <span className="block text-slate-600">{scope.semester} / {scope.section}</span>}
          </td>
          <td className="p-3">{entry.account_role === 'student'
            ? <details><summary>{entry.courses.filter((course) => course.active).length} of {entry.courses.length} active</summary>
                {entry.courses.map((course) => <span className="block" key={course.id}>{course.code} / {course.title}</span>)}</details>
            : entry.courses.map((course) => <span className="block" key={course.id}>
                {course.code} / {course.title} <span className="text-slate-600">({course.active ? 'active' : 'staged'})</span>
              </span>)}</td>
          <td className="p-3"><span className="mb-2 inline-block rounded bg-slate-100 px-2 py-1">{statusLabel(entry.status)}</span>
          <div className="flex flex-wrap items-center gap-2">
            {entry.account_role === 'faculty' && entry.auth_user_id && !entry.employee_id && (
              <form className="flex gap-2" onSubmit={(event) => {
                event.preventDefault();
                void operate(async () => {
                  await api.managePilot(institutionId, 'setEmployeeId', {
                    employeeId: employeeIdInputs[entry.id] || '',
                  }, entry.id);
                  await load();
                  setNotice('Verified faculty employee ID saved.');
                });
              }}>
                <input
                  aria-label={`Verified employee ID for ${entry.email}`}
                  className={field}
                  maxLength={64}
                  required
                  value={employeeIdInputs[entry.id] ?? ''}
                  onChange={(event) => setEmployeeIdInputs({
                    ...employeeIdInputs,
                    [entry.id]: event.target.value,
                  })}
                />
                <Button type="submit" size="sm" disabled={busy}>Save verified ID</Button>
              </form>
            )}
          </div>
          </td>
        </tr>)}
        </tbody>
      </table>
      </div>
      {!visible.length && <p role="status" className="text-sm text-slate-600">No roster members match these filters.</p>}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span aria-live="polite">{visible.length} matching records / Page {currentPage + 1} of {lastPage + 1}</span>
        <Button type="button" size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
        <Button type="button" size="sm" variant="outline" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>Next</Button>
      </div>
      </>}
    </>}
  </Card>;
}

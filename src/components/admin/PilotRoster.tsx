import { useState } from 'react';
import { api } from '../../services/api';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

type ClassScope = {
  department_id: string;
  branch_id: string;
  academic_year: string;
  semester: string;
  section: string;
};
type Preview = { valid: boolean; rows: Array<{ record: number; email: string; full_name: string; issues: string[] }> };
type Entry = {
  id: string;
  email: string;
  full_name: string;
  account_role: string;
  auth_user_id: string | null;
  employee_id: string | null;
};
type Structure = Awaited<ReturnType<typeof api.getAdminAcademicStructure>>;

const emptyClass: ClassScope = { department_id: '', branch_id: '', academic_year: '', semester: '', section: '' };
const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

export function PilotRoster({ institutionId, structure }: { institutionId: string; structure: Structure }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<ClassScope>(emptyClass);
  const [roster, setRoster] = useState<Entry[]>([]);
  const [role, setRole] = useState('student');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [employeeIdInputs, setEmployeeIdInputs] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    const state = await api.managePilot<{ scope: ClassScope | null; roster: Entry[] }>(institutionId, 'load');
    setScope(state.scope ?? emptyClass);
    setRoster(state.roster);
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
  return <Card className="space-y-4 p-5">
    <h2 className="text-base font-semibold">College pilot class</h2>
    {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    {notice && <p className="text-sm text-green-700" role="status">{notice}</p>}
    {!open ? <Button type="button" isLoading={busy} onClick={() => void operate(load)}>Manage pilot class and roster</Button> : <>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => {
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
          setPreview(await api.managePilot<Preview>(institutionId, 'preview', { role, csv }));
        })}>Preview roster</Button>
        <Button type="button" disabled={!preview?.valid || busy} onClick={() => void operate(async () => {
          setPreview(undefined);
          const result = await api.managePilot<{ count: number }>(institutionId, 'stage', { role, csv });
          setCsv('');
          setNotice(`${result.count} roster entries staged. Individual invitations are handled separately.`);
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
      <ul className="divide-y divide-slate-100 text-sm" aria-label="Staged roster">
        {roster.map((entry) => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="grid gap-1">
            <span>{entry.full_name} · {entry.email} · {entry.account_role}</span>
            {entry.account_role === 'faculty' && entry.auth_user_id && (
              <span className="text-xs text-slate-600">
                Employee ID: {entry.employee_id || 'not set'}
              </span>
            )}
          </div>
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
            {entry.auth_user_id ? <span>Admitted</span> : <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => void operate(async () => {
                await api.managePilot(institutionId, 'admit', undefined, entry.id);
                await load();
                setNotice('Confirmed invitee admitted.');
              })}>Admit confirmed invitee</Button>}
          </div>
        </li>)}
      </ul>
    </>}
  </Card>;
}

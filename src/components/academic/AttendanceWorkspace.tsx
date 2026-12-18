import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CalendarCheck, CheckCircle2, Download } from 'lucide-react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Course } from '../../types';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';

type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused' | '';
type AttendanceStudent = {
  student_id: string;
  profiles?: { id: string; email: string; full_name?: string; roll_number?: string };
};
type AttendanceReportRow = Awaited<ReturnType<typeof api.getAttendanceReport>>[number];

interface AttendanceWorkspaceProps { courses: Course[]; }

function downloadCsv(filename: string, rows: string[][]) {
  const content = rows.map((row) => row.map((value) => `"${value.replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function requiredAttendanceClasses(attended: number, total: number, minimum: number) {
  if (total === 0 || attended / total * 100 >= minimum) return 0;
  if (minimum === 100) return null;
  return Math.ceil((minimum * total - 100 * attended) / (100 - minimum));
}

export const AttendanceWorkspace: React.FC<AttendanceWorkspaceProps> = ({ courses }) => {
  const { role } = useAuth();
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof api.getAttendanceSummary>>>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [courseId, setCourseId] = useState(courses[0]?.id || '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [sessionTitle, setSessionTitle] = useState('Lecture');
  const [sessionId, setSessionId] = useState('');
  const [roster, setRoster] = useState<AttendanceStudent[]>([]);
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus>>({});
  const [originalStatuses, setOriginalStatuses] = useState<Record<string, AttendanceStatus>>({});
  const [correctionReason, setCorrectionReason] = useState('');
  const [courseUnits, setCourseUnits] = useState<Awaited<ReturnType<typeof api.getCourseAcademicFoundation>>['units']>([]);
  const [selectedCourseUnitIds, setSelectedCourseUnitIds] = useState<string[]>([]);
  const [minimumAttendance, setMinimumAttendance] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [attendanceBranches, setAttendanceBranches] = useState<Awaited<ReturnType<typeof api.getAttendanceBranches>>>([]);
  const [filterBranchId, setFilterBranchId] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [report, setReport] = useState<Awaited<ReturnType<typeof api.getAttendanceReport>>>([]);

  const load = async () => {
    setError('');
    try {
      if (role === 'admin') {
        const [branches, nextReport, policy] = await Promise.all([
          api.getAttendanceBranches(),
          api.getAttendanceReport({
            branchId: filterBranchId || undefined,
            from: filterFrom || undefined,
            to: filterTo || undefined,
          }),
          api.getAttendancePolicy(),
        ]);
        setAttendanceBranches(branches);
        setReport(nextReport);
        setMinimumAttendance(policy.minimumPercentage == null ? '' : String(policy.minimumPercentage));
        setSummary([]);
        setSessions([]);
        return;
      }
      const filters = { courseId: role === 'instructor' ? courseId || undefined : undefined, from: filterFrom || undefined, to: filterTo || undefined };
      const [nextSummary, nextSessions, nextReport] = await Promise.all([
        api.getAttendanceSummary(filters),
        api.getAttendance(),
        role === 'instructor' && courseId
          ? api.getAttendanceReport({ ...filters, courseId })
          : Promise.resolve([] as AttendanceReportRow[]),
      ]);
      setSummary(nextSummary);
      setSessions(nextSessions);
      if (role === 'instructor') setReport(nextReport);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Attendance could not be loaded.');
    }
  };
  useEffect(() => { void load(); }, [role, courseId, filterBranchId, filterFrom, filterTo]);

  const loadRoster = async () => {
    if (!courseId) {
      setError('Select an authorized course first.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const [nextRoster, foundation] = await Promise.all([
        api.getAttendanceRoster(courseId),
        api.getCourseAcademicFoundation(courseId),
      ]);
      if (!nextRoster.length) {
        setRoster([]);
        setStatuses({});
        setSessionId('');
        setError('This course has no active enrolled students.');
        return;
      }
      setSessionId('');
      setRoster(nextRoster);
      setCourseUnits(foundation.units);
      setSelectedCourseUnitIds([]);
      setStatuses(Object.fromEntries(nextRoster.map((student) => [student.student_id, ''])));
      setOriginalStatuses({});
      setCorrectionReason('');
      setMessage(`${nextRoster.length} enrolled students loaded. Mark every student before submitting.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The enrolled roster could not be loaded.');
    } finally {
      setBusy(false);
    }
  };

  const editSession = async (id: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { session, records, topics } = await api.getAttendanceSession(id);
      const loadedCourseId = String(session.course_id);
      const foundation = await api.getCourseAcademicFoundation(loadedCourseId);
      const nextRoster = records.map((record) => ({
        student_id: record.student_id,
        profiles: record.profiles,
      }));
      const recordStatuses = Object.fromEntries(records.map((record) => [record.student_id, record.status as AttendanceStatus]));
      setCourseId(loadedCourseId);
      setDate(String(session.session_date));
      setSessionTitle(String(session.title));
      setSessionId(id);
      setRoster(nextRoster);
      setCourseUnits(foundation.units);
      setSelectedCourseUnitIds(topics.map((topic) => topic.course_unit_id));
      setStatuses(recordStatuses);
      setOriginalStatuses(recordStatuses);
      setCorrectionReason('');
      setMessage('Review the existing marks. A reason is required if any status changes.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The attendance session could not be opened.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!roster.length) return;
    const records = roster.map((student) => ({
      studentId: student.student_id,
      status: statuses[student.student_id] || '',
    }));
    if (records.some((record) => !record.status)) {
      setError('Mark every enrolled student present, absent, late, or excused before submitting.');
      return;
    }
    const changed = sessionId && records.some((record) => originalStatuses[record.studentId] !== record.status);
    if (changed && !correctionReason.trim()) {
      setError('Enter a correction reason before changing submitted attendance.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (sessionId) {
        await api.saveAttendance(sessionId, records, correctionReason);
        await api.setAttendanceSessionTopics(sessionId, selectedCourseUnitIds);
        setMessage('Attendance correction saved and audited.');
      } else {
        const created = await api.createAttendanceSession(courseId, date, sessionTitle, records);
        const createdSessionId = String(created.session.id || '');
        if (!createdSessionId) throw new Error('The saved attendance session did not return an ID.');
        setSessionId(createdSessionId);
        await api.setAttendanceSessionTopics(createdSessionId, selectedCourseUnitIds);
        setOriginalStatuses(statuses);
        setMessage('Attendance submitted for the complete enrolled roster.');
      }
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Attendance could not be submitted.');
    } finally {
      setBusy(false);
    }
  };

  const saveMinimumAttendance = async () => {
    const value = Number(minimumAttendance);
    if (!Number.isFinite(value) || value <= 0 || value > 100) {
      setError('Enter an attendance minimum from 0.01 to 100 percent.');
      return;
    }
    setSavingPolicy(true);
    setError('');
    setMessage('');
    try {
      await api.setAttendancePolicy(value);
      setMessage(`Institutional attendance minimum set to ${value}%.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Attendance requirement could not be saved.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const overall = useMemo(() => {
    const total = summary.reduce((value, item) => value + item.total, 0);
    const attended = summary.reduce((value, item) => value + item.present + item.late + item.excused, 0);
    return { total, attended, percentage: total ? Math.round((attended / total) * 100) : 0 };
  }, [summary]);
  const overallMinimum = summary[0]?.minimumPercentage ?? null;
  const overallClassesNeeded = overallMinimum == null
    ? null
    : requiredAttendanceClasses(overall.attended, overall.total, overallMinimum);

  const classReports = attendanceBranches
    .filter((branch) => !filterBranchId || branch.id === filterBranchId)
    .map((branch) => {
      const rows = report.filter((item) => item.branchId === branch.id);
      const totals = rows.reduce((total, item) => ({
        total: total.total + item.total,
        present: total.present + item.present,
        absent: total.absent + item.absent,
        late: total.late + item.late,
        excused: total.excused + item.excused,
      }), { total: 0, present: 0, absent: 0, late: 0, excused: 0 });
      return {
        ...branch,
        ...totals,
        percentage: totals.total ? Math.round(((totals.present + totals.late + totals.excused) / totals.total) * 100) : 0,
      };
    });

  const exportReport = () => {
    downloadCsv('attendance-report.csv', [
      ['Course ID', 'Roll number', 'Student', 'Sessions', 'Present', 'Absent', 'Late', 'Excused', 'Percentage'],
      ...report.map((item) => [
        item.courseId, item.rollNumber, item.studentName, String(item.total), String(item.present),
        String(item.absent), String(item.late), String(item.excused), String(item.percentage),
      ]),
    ]);
  };

  if (role === 'student') {
    return <div className="p-6 md:p-8 max-w-5xl mx-auto space-y-5">
      <header><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Student attendance</p><h1 className="mt-1 text-xl font-bold text-slate-900">Your attendance</h1></header>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {summary.length > 0 && <Card className="p-5"><h2 className="font-semibold text-slate-900">Overall attendance</h2><p className="mt-2 text-3xl font-bold text-indigo-700">{overall.percentage}%</p><p className="mt-1 text-xs text-slate-500">{overall.total} course sessions recorded</p>{overallMinimum != null && <p className="mt-2 text-sm text-slate-700">Institutional minimum: {overallMinimum}%. {overall.percentage >= overallMinimum ? 'You meet the current minimum.' : overallClassesNeeded == null ? 'The minimum cannot be reached with future attendance alone.' : `Attend the next ${overallClassesNeeded} sessions to reach the minimum.`}</p>}</Card>}
      {!summary.length ? <Card className="p-6 text-sm text-slate-600">No attendance has been recorded yet.</Card> : <div className="grid gap-4 md:grid-cols-3">{summary.map((item) => {
        const course = courses.find((candidate) => candidate.id === item.courseId);
        return <Card key={item.courseId} className="p-5"><h2 className="font-semibold text-slate-900">{course?.code || item.courseId}</h2><p className="mt-2 text-3xl font-bold text-indigo-700">{item.percentage}%</p><p className="mt-1 text-xs text-slate-500">{item.present} present · {item.absent} absent · {item.total} sessions</p>{item.minimumPercentage != null && <p className="mt-2 text-sm text-slate-700">{item.percentage >= item.minimumPercentage ? `Meets ${item.minimumPercentage}% minimum.` : item.classesToReachMinimum == null ? 'Minimum cannot be reached through future attendance alone.' : `Attend the next ${item.classesToReachMinimum} sessions to reach ${item.minimumPercentage}%.`}</p>}</Card>;
      })}</div>}
      <Card className="p-5"><h2 className="mb-3 font-semibold text-slate-900">Session history</h2>{!sessions.length ? <p className="text-sm text-slate-600">No attendance sessions recorded.</p> : <div className="space-y-2">{sessions.map((record) => {
        const session = record.attendance_sessions as Record<string, unknown> | undefined;
        const courseIdForRecord = String(session?.course_id || '');
        const course = courses.find((candidate) => candidate.id === courseIdForRecord);
        const mappedTopics = session?.attendance_session_topics as Array<{ course_units?: { title?: string } }> | undefined;
        const missedTopics = record.status === 'absent'
          ? (mappedTopics || []).map((topic) => topic.course_units?.title).filter((title): title is string => Boolean(title))
          : [];
        return <div key={String(record.id)} className="border-b border-slate-100 py-2 text-sm"><div className="flex flex-wrap justify-between gap-2"><span>{course?.code || courseIdForRecord} · {String(session?.title || 'Session')} · {String(session?.session_date || '')}</span><strong className="capitalize">{String(record.status || '')}</strong></div>{missedTopics.length > 0 && <p className="mt-1 text-xs text-amber-800">Verified missed topics: {missedTopics.join(', ')}</p>}</div>;
      })}</div>}</Card>
    </div>;
  }

  return <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-5">
    <header><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">{role === 'admin' ? 'Administrator reports' : 'Faculty workspace'}</p><h1 className="mt-1 text-xl font-bold text-slate-900">{role === 'admin' ? 'Class attendance reports' : 'Attendance management'}</h1></header>
    {error && <div role="alert" className="flex gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700"><AlertCircle size={16} />{error}</div>}
    {message && <div role="status" className="flex gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-700"><CheckCircle2 size={16} />{message}</div>}
    {role === 'admin' && <><Card className="p-5"><h2 className="mb-3 font-semibold text-slate-900">Class attendance report</h2><div className="grid gap-3 md:grid-cols-4"><select aria-label="Filter by branch" value={filterBranchId} onChange={(event) => setFilterBranchId(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">All branches</option>{attendanceBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.departmentCode ? `${branch.departmentCode} · ` : ''}{branch.code} · {branch.name}</option>)}</select><input aria-label="From date" type="date" value={filterFrom} onChange={(event) => setFilterFrom(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" /><input aria-label="To date" type="date" value={filterTo} onChange={(event) => setFilterTo(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" /><Button type="button" variant="outline" onClick={() => { setFilterBranchId(''); setFilterFrom(''); setFilterTo(''); }}>Clear filters</Button></div></Card><Card className="p-5"><h2 className="mb-2 font-semibold text-slate-900">Minimum attendance requirement</h2><p className="mb-3 text-sm text-slate-600">Set the institution-wide attendance threshold used for student shortage calculations and low-attendance notices.</p><div className="flex max-w-md gap-3"><input aria-label="Minimum attendance percentage" type="number" min="0.01" max="100" step="0.01" value={minimumAttendance} onChange={(event) => setMinimumAttendance(event.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /><Button type="button" disabled={savingPolicy} onClick={saveMinimumAttendance}>Save requirement</Button></div></Card></>}
    {role === 'instructor' && <Card className="p-5 space-y-4">
      <h2 className="font-semibold text-slate-900">{sessionId ? 'Correct submitted attendance' : 'Take course attendance'}</h2>
      <div className="grid gap-3 md:grid-cols-4">
        <select aria-label="Attendance course" value={courseId} onChange={(event) => { setCourseId(event.target.value); setRoster([]); setSessionId(''); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="">Select course</option>{courses.map((course) => <option key={course.id} value={course.id}>{course.code} — {course.title}</option>)}</select>
        <input aria-label="Attendance date" type="date" value={date} disabled={Boolean(sessionId)} onChange={(event) => setDate(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <input aria-label="Lecture session title" value={sessionTitle} disabled={Boolean(sessionId)} onChange={(event) => setSessionTitle(event.target.value)} maxLength={200} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <Button type="button" disabled={busy || !courseId} onClick={loadRoster} icon={<CalendarCheck size={15} />}>Load enrolled roster</Button>
      </div>
      {roster.length > 0 && <div className="space-y-3">
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => setStatuses(Object.fromEntries(roster.map((student) => [student.student_id, 'present'])))}>Mark all present</Button><Button type="button" variant="outline" onClick={() => setStatuses(Object.fromEntries(roster.map((student) => [student.student_id, 'absent'])))}>Mark all absent</Button></div>
        <h3 className="text-sm font-semibold">Complete enrolled roster ({roster.length})</h3>
        <div className="max-h-[28rem] overflow-auto">
          {roster.map((student) => <div key={student.student_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-sm"><span><strong>{student.profiles?.roll_number || 'No roll number'}</strong> · {student.profiles?.full_name || student.profiles?.email || student.student_id}</span><select aria-label={`Attendance for ${student.profiles?.roll_number || student.student_id}`} value={statuses[student.student_id] || ''} onChange={(event) => setStatuses((current) => ({ ...current, [student.student_id]: event.target.value as AttendanceStatus }))} className="rounded border border-slate-300 px-2 py-1"><option value="">Select status</option><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option></select></div>)}
        </div>
        <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3"><legend className="px-1 text-sm font-semibold">Verified topics covered in this lecture</legend><p className="text-xs text-slate-600">Only faculty-confirmed course units appear as missed-topic evidence. Attendance does not establish mastery.</p>{!courseUnits.length ? <p className="text-sm text-slate-600">No course units are configured.</p> : courseUnits.map((unit) => <label key={unit.id} className="flex items-start gap-2 text-sm"><input type="checkbox" checked={selectedCourseUnitIds.includes(unit.id)} onChange={(event) => setSelectedCourseUnitIds((current) => event.target.checked ? [...current, unit.id] : current.filter((id) => id !== unit.id))} /><span>Unit {unit.unit_number}: {unit.title}</span></label>)}</fieldset>
        {sessionId && <label className="block text-sm">Correction reason<input aria-label="Correction reason" value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} maxLength={500} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" /></label>}
        <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy} onClick={save}>{sessionId ? 'Save audited correction' : 'Submit attendance'}</Button>{sessionId && <Button type="button" variant="outline" disabled={busy} onClick={() => { setSessionId(''); setRoster([]); setStatuses({}); setOriginalStatuses({}); setCorrectionReason(''); }}>Cancel correction</Button>}</div>
      </div>}
    </Card>}
    {role === 'instructor' && <Card className="p-5"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">Course attendance report</h2><Button type="button" variant="outline" disabled={!report.length} onClick={exportReport} icon={<Download size={15} />}>Export CSV</Button></div>{!report.length ? <p className="text-sm text-slate-600">No attendance records for this course and date range.</p> : <div className="space-y-2">{report.map((item) => <div key={`${item.courseId}-${item.studentId}`} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 text-sm"><span>{item.rollNumber || item.studentId} · {item.studentName}</span><span>{item.percentage}% · {item.present} present · {item.absent} absent · {item.late} late · {item.excused} excused</span></div>)}</div>}</Card>}
    {role === 'instructor' && <Card className="p-5"><h2 className="mb-3 font-semibold text-slate-900">Session history</h2>{!sessions.length ? <p className="text-sm text-slate-600">No attendance sessions recorded.</p> : <div className="space-y-2">{sessions.map((session) => <div key={String(session.id)} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-sm"><span>{String(session.title)} · {String(session.session_date)} · {courses.find((course) => course.id === String(session.course_id))?.code || String(session.course_id)}</span><Button type="button" variant="outline" disabled={busy} onClick={() => void editSession(String(session.id))}>Review / correct</Button></div>)}</div>}</Card>}
    {role === 'admin' && <Card className="space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">Branch summaries</h2><Button type="button" variant="outline" disabled={!report.length} onClick={exportReport} icon={<Download size={15} />}>Export CSV</Button></div>{!classReports.length ? <p className="text-sm text-slate-600">No branches are available for this institution.</p> : <div className="grid gap-3 md:grid-cols-2">{classReports.map((item) => <div key={item.id} className="rounded-lg border border-slate-200 p-4"><h3 className="font-medium text-slate-900">{item.departmentCode ? `${item.departmentCode} · ` : ''}{item.code} · {item.name}</h3><p className="mt-2 text-2xl font-bold text-indigo-700">{item.percentage}%</p><p className="mt-1 text-xs text-slate-600">{item.present} present · {item.absent} absent · {item.late} late · {item.excused} excused · {item.total} records</p></div>)}</div>}</Card>}
    {role === 'admin' && filterBranchId && <Card className="p-5"><h2 className="mb-3 font-semibold text-slate-900">Selected class report</h2>{!report.length ? <p className="text-sm text-slate-600">No attendance records match this class and date range.</p> : <div className="space-y-2">{report.map((item) => <div key={`${item.courseId}-${item.studentId}`} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 text-sm"><span>{item.rollNumber || item.studentId} · {item.studentName}</span><span>{item.percentage}% · {item.present} present · {item.absent} absent · {item.late} late · {item.excused} excused</span></div>)}</div>}</Card>}
  </div>;
};

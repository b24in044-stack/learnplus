import { useEffect, useState, type ReactNode } from 'react';
import { BarChart3, BookOpen, CalendarDays, ClipboardCheck, GraduationCap, TrendingUp, Users, LifeBuoy } from 'lucide-react';
import type { Course } from '../../types';
import { api } from '../../services/api';
import { Card } from '../ui/Card';
import { ErrorState } from '../ui/ErrorState';
import { LineChart, PerformanceBars } from '../learning-path/LearningCharts';
import { analyzeClass, formatChange, formatPercent, mean, percent, type ClassAnalyticsData } from './classPerformance';

type Filters = { section: string; exam: string; assignment: string; from: string; to: string };
type Report = Partial<Filters> & { courseId: string; studentId?: string };
type FacultyRecommendation = { title: string; priority: string; evidence: string; action: string };
const blankFilters: Filters = { section: '', exam: '', assignment: '', from: '', to: '' };
const colors = ['#4f46e5', '#0f766e', '#b45309', '#94a3b8'];
const control = 'min-w-0 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900';
const action = 'text-sm font-semibold text-indigo-700 hover:underline';

function Panel({ children }: { children: ReactNode }) {
  return <Card className="min-w-0 space-y-3 p-4 sm:p-5">{children}</Card>;
}

function Distribution({ title, entries }: { title: string; entries: { name: string; count: number; action?: () => void }[] }) {
  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  let offset = 0;
  return <figure className="space-y-3" aria-label={title}>
    <figcaption className="font-semibold">{title}</figcaption>
    {!total ? <p className="text-sm text-slate-600">No eligible observations.</p> : <div className="flex flex-wrap items-center gap-5">
      <svg viewBox="0 0 120 120" className="w-28 shrink-0" aria-hidden="true">
        <circle cx="60" cy="60" r="44" fill="none" stroke="#e2e8f0" strokeWidth="15" />
        {entries.map(({ count, name, action: select }, index) => {
          const portion = count / total * 100;
          const start = offset;
          offset += portion;
          return portion > 0 && <circle key={name} cx="60" cy="60" r="44" fill="none" pathLength="100"
            stroke={colors[index]} strokeWidth="15" strokeDasharray={`${portion} ${100 - portion}`}
            strokeDashoffset={-start} transform="rotate(-90 60 60)" onClick={select} className={select ? 'cursor-pointer' : ''} />;
        })}
        <text x="60" y="66" textAnchor="middle" fontSize="19" fontWeight="600" fill="currentColor">{total}</text>
      </svg>
      <ul className="space-y-2 text-sm">
        {entries.map(({ name, count, action: select }, index) => <li key={name} className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colors[index] }} />
          {select ? <button className={action} onClick={select}>{name} · {count}</button> : <span>{name} · {count}</span>}
        </li>)}
      </ul>
    </div>}
  </figure>;
}

const bar = (key: string, name: string, value: number | null, detail: string, color?: string) =>
  ({ key, name, value: value === null ? null : Number(value.toFixed(1)), detail, color });

export function FacultyAnalytics({ courses, report, onReport }: {
  courses: Course[]; report?: Report; onReport?: (report: Report) => void;
}) {
  const [selectedCourse, setCourse] = useState(report?.courseId ?? '');
  const [filters, setFilters] = useState<Filters>(() => ({
    ...blankFilters, section: report?.section ?? '', exam: report?.exam ?? '', assignment: report?.assignment ?? '',
    from: report?.from ?? '', to: report?.to ?? '',
  }));
  const [studentId, setStudentId] = useState(report?.studentId ?? '');
  const [semester, setSemester] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [recommendations, setRecommendations] = useState<{
    key: string; items?: FacultyRecommendation[]; dataSource?: string; pending?: boolean; error?: string;
  }>();
  const [snapshot, setSnapshot] = useState<{ courseId: string; data?: ClassAnalyticsData; error?: string }>();
  const courseId = courses.some((course) => course.id === selectedCourse) ? selectedCourse : courses[0]?.id;

  useEffect(() => {
    if (!courseId) return;
    let active = true;
    const refresh = () => {
      void api.getFacultyClassAnalytics(courseId).then((data) => {
        if (!active) return;
        if (![data?.students, data?.exams, data?.assignments, data?.units, data?.outcomes].every(Array.isArray)
          || data.exams.some(exam => !Array.isArray(exam.questions) || !Array.isArray(exam.marks)
            || exam.marks.some(mark => !Array.isArray(mark.question_marks)))
          || data.assignments.some(item => !Array.isArray(item.submissions))) {
          setSnapshot({ courseId, error: 'Incomplete class report. Please retry.' });
          return;
        }
        setSnapshot({ courseId, data });
      }, (error: unknown) => {
        if (active) setSnapshot({ courseId, error: error instanceof Error ? error.message : 'Class analytics is unavailable.' });
      });
    };
    refresh();
    const refreshVisible = () => { if (!document.hidden) refresh(); };
    const timer = window.setInterval(refreshVisible, 30_000);
    window.addEventListener('focus', refreshVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisible);
    };
  }, [courseId, attempt]);

  const data = snapshot?.courseId === courseId ? snapshot?.data : undefined;
  const error = snapshot?.courseId === courseId ? snapshot?.error : undefined;
  const course = courses.find((entry) => entry.id === courseId);
  const analysis = data && analyzeClass(data, filters, Date.now());
  const open = (id?: string, assignment?: string) => {
    if (courseId) onReport?.({ courseId, ...filters, studentId: id, assignment: assignment ?? filters.assignment });
  };
  const setFilter = (key: keyof Filters, value: string) => setFilters((previous) => ({ ...previous, [key]: value }));
  const selectCourse = (value: string) => {
    setCourse(value);
    setFilters(blankFilters);
    setStudentId('');
    setSemester('');
  };
  const sections = [...new Set(data?.students.map((student) => student.section ?? 'Unspecified'))].sort();
  const invalidDates = Boolean(filters.from && filters.to && filters.from > filters.to);
  const mismatchedSemester = semester !== '' && semester !== data?.semester;
  const summary = analysis && [
    { label: 'Enrolled students', value: analysis.reports.length, icon: Users },
    { label: 'MSE-1 class average', value: filters.exam === '2' ? '—' : formatPercent(analysis.mse1), icon: BookOpen },
    { label: 'MSE-2 class average', value: filters.exam === '1' ? '—' : formatPercent(analysis.mse2), icon: BookOpen },
    { label: 'Exam improvement', value: formatChange(analysis.improvement), icon: TrendingUp, detail: `${analysis.matched} matched students` },
    { label: 'Assignment average', value: formatPercent(analysis.assignmentAverage), icon: ClipboardCheck },
    { label: 'Submission rate', value: formatPercent(percent(analysis.counts.onTime + analysis.counts.late, analysis.counts.eligible)), icon: CalendarDays },
    { label: 'Class pass percentage', value: formatPercent(percent(analysis.passed, analysis.passed + analysis.failed)), icon: GraduationCap,
      detail: data?.passPercentage === null ? 'Institutional criteria unavailable' : `${analysis.passed + analysis.failed} classified students` },
    { label: 'Students to support', value: analysis.reports.filter((student) => student.support).length, icon: LifeBuoy, detail: 'Below pass criterion or overdue work' },
  ];
  const assignmentBars = (field: 'average' | 'rate') => analysis?.assignments.map((assignment) =>
    bar(assignment.id, assignment.title, assignment[field],
      `${assignment.onTime + assignment.late}/${assignment.eligible} submitted · ${assignment.graded} graded`)) ?? [];
  const evidenceBars = (items: NonNullable<typeof analysis>['units']) => items.map((item) =>
    bar(item.id, item.name, item.value, `${item.observations} mapped question results`));
  const reportStudents = analysis?.reports.filter((student) => !studentId || student.id === studentId) ?? [];
  const lowestAssignment = analysis?.assignments.filter((assignment) => assignment.average !== null)
    .sort((a, b) => (a.average ?? 0) - (b.average ?? 0))[0];
  const lowestUnit = analysis?.units[0];
  const lowestTopic = analysis?.topics[0];
  const recommendationKey = JSON.stringify([courseId, attempt]);
  const recommendation = recommendations?.key === recommendationKey ? recommendations : undefined;
  const requestRecommendations = async () => {
    if (!courseId || !analysis) return;
    setRecommendations({ key: recommendationKey, pending: true });
    try {
      const result = await api.getFacultyRecommendations(courseId);
      setRecommendations({
        key: recommendationKey,
        items: result.recommendations,
        dataSource: result.dataSource,
      });
    } catch (error) {
      setRecommendations({
        key: recommendationKey,
        error: error instanceof Error ? error.message : 'Faculty recommendations are currently unavailable.',
      });
    }
  };

  return <div className="mx-auto max-w-7xl space-y-6 px-4 pb-8 pt-3 text-slate-900 md:px-8">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{report ? 'Faculty Class Reports' : 'Class performance'}</h1>
        {course && <p className="mt-1 text-sm text-slate-600">{course.code} · {course.title}</p>}
      </div>
      <div className="flex items-center gap-3">
        {data?.demo && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">DEMO DATA</span>}
        {courseId && <button className={action} onClick={() => setAttempt((value) => value + 1)}>Refresh data</button>}
        {onReport && courseId && <button className={action} onClick={() => open()}>Open reports</button>}
      </div>
    </div>
    {!courseId ? <Panel>No assigned courses are available.</Panel> : <>
      <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        <label className="space-y-1 text-sm font-medium">Course<select className={control} value={courseId} onChange={(event) => selectCourse(event.target.value)}>
          {courses.map((entry) => <option key={entry.id} value={entry.id}>{entry.code} · {entry.title}</option>)}
        </select></label>
        <label className="space-y-1 text-sm font-medium">Section<select className={control} value={filters.section} onChange={(event) => setFilter('section', event.target.value)}>
          <option value="">All sections</option>{sections.map((section) => <option key={section}>{section}</option>)}
        </select></label>
        <label className="space-y-1 text-sm font-medium">Semester<select className={control} value={semester} onChange={(event) => setSemester(event.target.value)}>
          <option value="">Course semester</option>{data?.semester && <option>{data.semester}</option>}
        </select></label>
        <label className="space-y-1 text-sm font-medium">Exam<select className={control} value={filters.exam} onChange={(event) => setFilter('exam', event.target.value)}>
          <option value="">Both MSEs</option><option value="1">MSE-1</option><option value="2">MSE-2</option>
        </select></label>
        <label className="space-y-1 text-sm font-medium">Assignment<select className={control} value={filters.assignment} onChange={(event) => setFilter('assignment', event.target.value)}>
          <option value="">All assignments</option>{data?.assignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.title}</option>)}
        </select></label>
        <label className="space-y-1 text-sm font-medium">From<input className={control} type="date" value={filters.from} onChange={(event) => setFilter('from', event.target.value)} /></label>
        <label className="space-y-1 text-sm font-medium">To<input className={control} type="date" value={filters.to} onChange={(event) => setFilter('to', event.target.value)} /></label>
      </div>
      {error ? <ErrorState title="Class analytics unavailable" message={error} onRetry={() => setAttempt((value) => value + 1)} />
        : !analysis || !data ? <p role="status">Loading class performance…</p>
        : invalidDates || mismatchedSemester ? <Panel>Select a valid date range and semester.</Panel>
        : report ? <Panel>
          <label className="block max-w-md space-y-1 text-sm font-medium">Student<select className={control} value={studentId} onChange={(event) => setStudentId(event.target.value)}>
            <option value="">All students</option>{analysis.reports.map((student) => <option key={student.id} value={student.id}>{student.name} · {student.roll}</option>)}
          </select></label>
          {!reportStudents.length ? <p>No students match the selected filters.</p> : <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200"><tr>{['Student', 'MSE-1', 'MSE-2', 'Change', 'Assignment average', 'Submitted', 'Overdue assignments'].map((column) => <th className="px-3 py-3" key={column}>{column}</th>)}</tr></thead>
              <tbody>{reportStudents.map((student) => <tr key={student.id} className="border-b border-slate-100">
                <th scope="row" className="whitespace-nowrap px-3 py-3"><button className={action} onClick={() => setStudentId(student.id)}>{student.name}</button><span className="block text-xs font-normal">{student.roll}</span></th>
                <td className="px-3">{filters.exam === '2' ? '—' : formatPercent(student.mse1)}</td><td className="px-3">{filters.exam === '1' ? '—' : formatPercent(student.mse2)}</td>
                <td className="px-3">{formatChange(student.change)}</td><td className="px-3">{formatPercent(student.assignmentScore)}</td>
                <td className="px-3">{student.submitted}/{student.eligibleAssignments}</td><td className="min-w-40 px-3">{student.missing.join(', ') || 'None'}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </Panel> : <>
          <section aria-label="Class summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {summary?.map(({ label, value, detail, icon: Icon }) => <Card key={label} className="p-4">
              <Icon className="mb-2 h-5 w-5 text-indigo-600" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-600">{label}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
              {detail && <p className="mt-1 text-xs text-slate-600">{detail}</p>}
            </Card>)}
          </section>
          <section className="space-y-3" aria-labelledby="exam-analytics">
            <div><h2 id="exam-analytics" className="text-xl font-bold">Official examinations</h2>
              <p className="text-sm text-slate-600">{analysis.assessed} of {analysis.reports.length} students assessed · {analysis.missingResults} missing published-exam results. Scores are normalized to percentages.</p></div>
            <div className="grid gap-3 lg:grid-cols-2">
              <Panel><PerformanceBars title="MSE class averages" items={[
                ...(filters.exam === '2' ? [] : [bar('mse1', 'MSE-1', analysis.mse1, `${analysis.reports.filter((student) => student.mse1 !== null).length} assessed students`)]),
                ...(filters.exam === '1' ? [] : [bar('mse2', 'MSE-2', analysis.mse2, `${analysis.reports.filter((student) => student.mse2 !== null).length} assessed students`, colors[1])]),
              ]} /><p className="text-sm text-slate-600">Comparison uses {analysis.matched} students with both MSE results.</p></Panel>
              <Panel><Distribution title="Examination results" entries={[
                { name: 'Passed', count: analysis.passed }, { name: 'Failed', count: analysis.failed },
                { name: 'Unavailable', count: analysis.unavailable }, 
              ]} /><p className="text-sm text-slate-600">{data.passPercentage === null ? 'Institutional passing criteria are unavailable.' : `Passing criterion: ${formatPercent(data.passPercentage)}. Classification requires all selected published results.`}</p></Panel>
              <Panel><PerformanceBars title="Student marks distribution" items={analysis.scores.length ? [0, 25, 50, 75].map((floor) => {
                const count = analysis.scores.filter((value) => value >= floor && (floor === 75 || value < floor + 25)).length;
                return bar(String(floor), floor === 75 ? '75–100%' : `${floor}–<${floor + 25}%`, percent(count, analysis.scores.length), `${count} students`);
              }) : []} />
              <p className="text-sm text-slate-600">Highest {formatPercent(analysis.scores.length ? Math.max(...analysis.scores) : null)} · Lowest {formatPercent(analysis.scores.length ? Math.min(...analysis.scores) : null)} · Average {formatPercent(mean(analysis.scores))}</p></Panel>
              <Panel><h3 className="font-semibold">Student improvement or decline</h3>
                <div className="max-h-52 space-y-2 overflow-y-auto pr-2">
                  {analysis.reports.filter((student) => student.change !== null).sort((a, b) => (a.change ?? 0) - (b.change ?? 0)).map((student) =>
                    <button key={student.id} className="grid w-full grid-cols-[minmax(4rem,1fr)_minmax(4rem,2fr)_4.5rem] items-center gap-2 text-left text-sm hover:text-indigo-700" onClick={() => open(student.id)}>
                      <span className="truncate">{student.roll || student.name}</span>
                      <span className="relative h-2 rounded bg-slate-100"><span className="absolute inset-y-0 left-1/2 border-l border-slate-400" />
                        <span className="absolute inset-y-0 rounded" style={{ width: `${Math.abs(student.change ?? 0) / 2}%`,
                          left: `${50 + Math.min(0, student.change ?? 0) / 2}%`, backgroundColor: (student.change ?? 0) < 0 ? colors[2] : colors[1] }} /></span>
                      <span className="text-right tabular-nums">{formatChange(student.change)}</span>
                    </button>)}
                  {!analysis.matched && <p className="text-sm text-slate-600">No students have results for both MSEs.</p>}
                </div>
              </Panel>
              <Panel><PerformanceBars title="Unit-wise class performance" items={evidenceBars(analysis.units)} /></Panel>
              <Panel><PerformanceBars title="Course outcome attainment" items={evidenceBars(analysis.outcomes)} /></Panel>
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="assignment-analytics">
            <div><h2 id="assignment-analytics" className="text-xl font-bold">Assignments</h2>
              <p className="text-sm text-slate-600">{analysis.counts.onTime + analysis.counts.late} submissions across {analysis.counts.eligible} eligible student assignments · {analysis.counts.upcoming} awaiting deadline.</p></div>
            <div className="grid gap-3 lg:grid-cols-2">
              <Panel><PerformanceBars title="Average marks by assignment" items={assignmentBars('average')} /></Panel>
              <Panel><PerformanceBars title="Submission percentage by assignment" items={assignmentBars('rate')} /></Panel>
              <Panel><Distribution title="Submission timing" entries={[
                { name: 'On time', count: analysis.counts.onTime }, { name: 'Late', count: analysis.counts.late },
                { name: 'Missing', count: analysis.counts.missing, action: () => open() },
              ]} /></Panel>
              <Panel><Distribution title="Grading status" entries={[
                { name: 'Graded', count: analysis.counts.graded }, { name: 'Pending grade', count: analysis.counts.pending },
              ]} /></Panel>
              <Panel><LineChart title="Assignment performance over time" points={analysis.assignments.map((assignment, index) => ({
                number: index + 1, label: assignment.title, value: assignment.average,
                detail: `${assignment.title} · ${formatPercent(assignment.average)} · ${assignment.graded} graded`,
                select: () => open(undefined, assignment.id),
              }))} /></Panel>
              <Panel><h3 className="font-semibold">Incomplete assignments</h3>
                <p className="text-sm text-slate-600">{analysis.reports.filter((student) => student.missing.length).length} students with missing work.</p>
                <div className="max-h-44 space-y-2 overflow-y-auto">{analysis.reports.filter((student) => student.missing.length).map((student) =>
                  <button key={student.id} className={`block ${action}`} onClick={() => open(student.id)}>{student.roll || student.name} · {student.missing.length} missing</button>)}</div>
              </Panel>
            </div>
          </section>
          <section className="space-y-3" aria-labelledby="class-insights">
            <h2 id="class-insights" className="text-xl font-bold">Class insights</h2>
            <div className="grid gap-3 lg:grid-cols-2">
              <Panel><h3 className="font-semibold"><BarChart3 className="mr-2 inline h-4 w-4 text-indigo-600" />Evidence from this class</h3>
                <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
                  <li>{analysis.improvement === null ? 'Class improvement requires matched MSE results.' : `Class change was ${formatChange(analysis.improvement)} across ${analysis.matched} matched students.`}</li>
                  <li>{lowestUnit ? `${lowestUnit.name} had the lowest mapped unit score at ${formatPercent(lowestUnit.value)} across ${lowestUnit.observations} question results.` : 'Unit-level evidence is unavailable.'}
                    {lowestTopic && ` The lowest mapped concept was ${lowestTopic.name} at ${formatPercent(lowestTopic.value)}.`}</li>
                  <li>{lowestAssignment ? `${lowestAssignment.title} had the lowest assignment average, ${formatPercent(lowestAssignment.average)} across ${lowestAssignment.graded} grades.` : 'Assignment performance requires graded work.'}</li>
                </ul>
              </Panel>
              <Panel><h3 className="font-semibold">Revision and follow-up</h3>
                <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
                  {lowestUnit && <li>Schedule a revision session on {lowestUnit.name}{lowestTopic ? ` and review ${lowestTopic.name}` : ''} using the mapped exam questions.</li>}
                  {lowestAssignment && <li>Prepare a targeted follow-up exercise using the rubric for {lowestAssignment.title}.</li>}
                  <li>Review students flagged by the configured pass criterion or overdue work.</li>
                </ul>
                <button className={action} onClick={() => open()}>Review student reports</button>
                <button className={`block ${action}`} disabled={recommendation?.pending || !analysis.reports.length} onClick={() => void requestRecommendations()}>
                  {recommendation?.pending ? 'Generating recommendations…' : 'Generate AI recommendations'}
                </button>
                {recommendation?.error && <p role="status" className="text-sm text-slate-600">{recommendation.error}</p>}
                {recommendation?.items && <div className="space-y-3 rounded-lg bg-slate-50 p-3 text-sm">
                  <h4 className="font-semibold">AI recommendations</h4>
                  <ul className="space-y-3">
                    {recommendation.items.map((item) => <li key={item.title} className="space-y-1">
                      <p className="font-semibold">{item.title} <span className="font-normal text-slate-600">· {item.priority} priority</span></p>
                      <p className="text-slate-700">{item.evidence}</p>
                      <p><span className="font-medium">Teaching action:</span> {item.action}</p>
                    </li>)}
                  </ul>
                  <p className="text-xs text-slate-500">{recommendation.dataSource} No missing or unmapped results are inferred.</p>
                </div>}
              </Panel>
            </div>
          </section>
        </>}
    </>}
  </div>;
}

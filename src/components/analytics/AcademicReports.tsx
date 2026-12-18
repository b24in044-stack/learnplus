import { useEffect, useMemo, useState } from 'react';
import type { AnalyticsData, Course, OfficialExamStudentResult } from '../../types';
import { api } from '../../services/api';
import { StudentOfficialExams } from '../academic/OfficialExams';
import { Card } from '../ui/Card';
import { buildAcademicExamSummary } from './academicPerformance';
import type { NavTab } from '../layout/Sidebar';

type ReportView = 'overview' | 'mse1' | 'mse2' | 'practice' | 'assignments' | 'attendance';
type Assignment = Awaited<ReturnType<typeof api.getAssignments>>[number];
type AssignmentRow = {
  id: string;
  courseId: string;
  title: string;
  maximumMarks: number;
  status: string;
  grade: number | null;
  submissionStatus: string | null;
  submittedAt: string | null;
};
type AttendanceRecord = {
  status: string;
  attendance_sessions?: {
    course_id?: string;
    session_date?: string;
    title?: string;
  } | null;
};

interface AcademicReportsProps {
  courses: Course[];
  analytics: AnalyticsData | null;
  onNavigate: (tab: NavTab, params?: { courseId?: string; topicQuery?: string }) => void;
  onPracticeOfficialTopic: (courseId: string, topicId: string, topicTitle: string) => Promise<void>;
}

const views: Array<{ value: ReportView; label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'mse1', label: 'MSE-1' },
  { value: 'mse2', label: 'MSE-2' },
  { value: 'practice', label: 'Practice Quizzes' },
  { value: 'assignments', label: 'Assignments' },
  { value: 'attendance', label: 'Attendance' },
];

const formatPercent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readAttendanceRows(records: Array<Record<string, unknown>>): AttendanceRecord[] {
  return records.flatMap((record) => {
    if (typeof record.status !== 'string' || !isRecord(record.attendance_sessions)) return [];
    return [{
      status: record.status,
      attendance_sessions: {
        course_id: typeof record.attendance_sessions.course_id === 'string' ? record.attendance_sessions.course_id : undefined,
        session_date: typeof record.attendance_sessions.session_date === 'string' ? record.attendance_sessions.session_date : undefined,
        title: typeof record.attendance_sessions.title === 'string' ? record.attendance_sessions.title : undefined,
      },
    }];
  });
}

function readGrade(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const grade = Number(value);
  return Number.isFinite(grade) ? grade : null;
}

function createAssignmentRows(
  assignments: Assignment[],
  submissionGroups: Array<Array<Record<string, unknown>> | null>,
): AssignmentRow[] {
  return assignments.map((assignment, index) => {
    const submission = submissionGroups[index]?.[0];
    return {
      id: assignment.id,
      courseId: assignment.course_id,
      title: assignment.title,
      maximumMarks: Number(assignment.max_points),
      status: assignment.status,
      grade: readGrade(submission?.grade),
      submissionStatus: typeof submission?.status === 'string' ? submission.status : null,
      submittedAt: typeof submission?.submitted_at === 'string' ? submission.submitted_at : null,
    };
  });
}

function RateBar({ label, percentage, detail, source }: {
  label: string;
  percentage: number | null;
  detail: string;
  source: string;
}) {
  return (
    <div className="space-y-1" title={`${detail} · ${source}`}>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate">{label}</span>
        <strong className="shrink-0 tabular-nums">{formatPercent(percentage)}</strong>
      </div>
      <div className="h-2 overflow-hidden rounded bg-slate-100" aria-hidden="true">
        <div className="h-full rounded bg-indigo-600" style={{ width: `${percentage === null ? 0 : Math.max(0, Math.min(100, percentage))}%` }} />
      </div>
    </div>
  );
}

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-semibold text-slate-600">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{value}</p>
      <p className="mt-1 text-[11px] text-slate-500">{detail}</p>
    </Card>
  );
}

export function AcademicReports({ courses, analytics, onNavigate, onPracticeOfficialTopic }: AcademicReportsProps) {
  const [view, setView] = useState<ReportView>('overview');
  const [courseFilter, setCourseFilter] = useState('all');
  const [semesterFilter, setSemesterFilter] = useState('all');
  const [officialResults, setOfficialResults] = useState<OfficialExamStudentResult[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [assignmentRows, setAssignmentRows] = useState<AssignmentRow[]>([]);
  const [officialError, setOfficialError] = useState('');
  const [attendanceError, setAttendanceError] = useState('');
  const [assignmentError, setAssignmentError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setIsLoading(true);
      setOfficialError('');
      setAttendanceError('');
      setAssignmentError('');
      const [examResult, attendanceResult, assignmentResult] = await Promise.allSettled([
        api.getOfficialExamResults(),
        api.getAttendance(),
        api.getAssignments(),
      ]);
      if (!active) return;
      if (examResult.status === 'fulfilled') setOfficialResults(examResult.value);
      else {
        setOfficialResults([]);
        setOfficialError(examResult.reason instanceof Error ? examResult.reason.message : 'Published examination results could not be loaded.');
      }
      if (attendanceResult.status === 'fulfilled') setAttendanceRecords(readAttendanceRows(attendanceResult.value));
      else {
        setAttendanceRecords([]);
        setAttendanceError(attendanceResult.reason instanceof Error ? attendanceResult.reason.message : 'Attendance records could not be loaded.');
      }
      if (assignmentResult.status === 'fulfilled') {
        const currentCourseIds = new Set(courses.map((course) => course.id));
        const currentAssignments = assignmentResult.value.filter((assignment) =>
          currentCourseIds.has(assignment.course_id) && ['published', 'closed'].includes(assignment.status));
        const submissionResults = await Promise.allSettled(
          currentAssignments.map((assignment) => api.getAssignmentSubmissions(assignment.id)),
        );
        if (!active) return;
        const groups = submissionResults.map((result) => result.status === 'fulfilled' ? result.value : null);
        setAssignmentRows(createAssignmentRows(currentAssignments, groups));
        if (submissionResults.some((result) => result.status === 'rejected')) {
          setAssignmentError('Some assignment submissions could not be loaded; available grades are shown.');
        }
      } else {
        setAssignmentRows([]);
        setAssignmentError(assignmentResult.reason instanceof Error ? assignmentResult.reason.message : 'Assignments could not be loaded.');
      }
      setIsLoading(false);
    };
    void load();
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') setRefreshVersion((version) => version + 1);
    };
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [courses, refreshVersion]);

  const semesterOptions = useMemo(
    () => [...new Set(courses.map((course) => course.semesterId).filter((value): value is string => Boolean(value)))],
    [courses],
  );
  const filteredCourses = useMemo(() => courses.filter((course) =>
    (courseFilter === 'all' || course.id === courseFilter)
    && (semesterFilter === 'all' || course.semesterId === semesterFilter)),
  [courses, courseFilter, semesterFilter]);
  const filteredCourseIds = new Set(filteredCourses.map((course) => course.id));
  const filteredResults = officialResults.filter((result) => filteredCourseIds.has(result.courseId));
  const examSummary = buildAcademicExamSummary(filteredResults, filteredCourses);
  const practiceAttempts = (analytics?.scoreProgression || []).filter((item) => {
    if (!item.courseId) return courseFilter === 'all' && semesterFilter === 'all';
    return filteredCourseIds.has(item.courseId);
  });
  const practiceAttemptCount = practiceAttempts.length;
  const practiceAccuracy = practiceAttempts.length
    ? practiceAttempts.reduce((total, attempt) => total + attempt.score, 0) / practiceAttempts.length
    : null;
  const scopedAssignments = assignmentRows.filter((assignment) => filteredCourseIds.has(assignment.courseId));
  const gradedAssignments = scopedAssignments.filter((assignment) =>
    assignment.grade !== null && Number.isFinite(assignment.grade) && assignment.maximumMarks > 0);
  const assignmentEarnedMarks = gradedAssignments.reduce((total, assignment) => total + (assignment.grade || 0), 0);
  const assignmentMaximumMarks = gradedAssignments.reduce((total, assignment) => total + assignment.maximumMarks, 0);
  const assignmentAverage = assignmentMaximumMarks > 0 ? assignmentEarnedMarks / assignmentMaximumMarks * 100 : null;
  const submittedAssignments = scopedAssignments.filter((assignment) => Boolean(assignment.submittedAt)
    || ['submitted', 'late', 'returned'].includes(assignment.submissionStatus || ''));
  const assignmentCompletion = scopedAssignments.length
    ? submittedAssignments.length / scopedAssignments.length * 100
    : null;

  const scopedAttendance = attendanceRecords.filter((record) => {
    const courseId = record.attendance_sessions?.course_id;
    return Boolean(courseId && filteredCourseIds.has(courseId));
  });
  const attendanceCounts = scopedAttendance.reduce((counts, record) => {
    counts.total += 1;
    if (['present', 'late', 'excused'].includes(record.status)) counts.attended += 1;
    return counts;
  }, { total: 0, attended: 0 });
  const attendancePercentage = attendanceCounts.total
    ? attendanceCounts.attended / attendanceCounts.total * 100
    : null;
  const attendanceByCourse = filteredCourses.map((course) => {
    const rows = scopedAttendance.filter((record) => record.attendance_sessions?.course_id === course.id);
    const attended = rows.filter((record) => ['present', 'late', 'excused'].includes(record.status)).length;
    return {
      course,
      total: rows.length,
      attended,
      percentage: rows.length ? attended / rows.length * 100 : null,
    };
  });
  const weeklyAttendance = scopedAttendance.reduce((weeks, record) => {
    const sessionDate = record.attendance_sessions?.session_date;
    if (!sessionDate || !/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)) return weeks;
    const day = new Date(`${sessionDate}T00:00:00Z`);
    const offset = (day.getUTCDay() + 6) % 7;
    day.setUTCDate(day.getUTCDate() - offset);
    const weekStart = day.toISOString().slice(0, 10);
    const current = weeks.get(weekStart) || { weekStart, total: 0, attended: 0 };
    current.total += 1;
    if (['present', 'late', 'excused'].includes(record.status)) current.attended += 1;
    weeks.set(weekStart, current);
    return weeks;
  }, new Map<string, { weekStart: string; total: number; attended: number }>());
  const attendanceTrend = [...weeklyAttendance.values()].sort((left, right) => left.weekStart.localeCompare(right.weekStart));
  const assignmentByCourse = filteredCourses.map((course) => {
    const rows = gradedAssignments.filter((assignment) => assignment.courseId === course.id);
    const earned = rows.reduce((total, assignment) => total + (assignment.grade || 0), 0);
    const possible = rows.reduce((total, assignment) => total + assignment.maximumMarks, 0);
    return { course, earned, possible, percentage: possible ? earned / possible * 100 : null };
  });

  const filteredPracticeAttempts = practiceAttempts
    .filter((attempt) => typeof attempt.score === 'number' && Number.isFinite(attempt.score))
    .slice(-12);

  if (isLoading) {
    return <p className="p-8 text-center text-sm text-slate-600" role="status">Loading academic reports…</p>;
  }

  const reportFilter = view === 'mse1' ? 'mse1' : view === 'mse2' ? 'mse2' : 'overview';
  const showExamReport = ['overview', 'mse1', 'mse2'].includes(view);
  const showOverviewCharts = view === 'overview';
  return (
    <section className="mx-auto max-w-7xl space-y-6 p-6 md:p-8" aria-label="Learning analytics and reports">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Learning Analytics &amp; Reports</h1>
          <p className="mt-1 text-xs text-slate-600">Official examination, practice, assignment and attendance evidence are shown separately.</p>
        </div>
        <button type="button" className="text-xs font-semibold text-indigo-700 underline" onClick={() => setRefreshVersion((version) => version + 1)}>
          Refresh academic data
        </button>
      </header>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Analytics category">
          {views.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={view === item.value}
              className={`rounded-lg px-3 py-2 text-xs font-semibold ${view === item.value ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
              onClick={() => setView(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <label className="grid gap-1 text-[11px] text-slate-500">
            Subject
            <select aria-label="Subject filter" className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
              value={courseFilter} onChange={(event) => setCourseFilter(event.target.value)}>
              <option value="all">All current subjects</option>
              {courses.map((course) => <option key={course.id} value={course.id}>{course.code} · {course.title}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-[11px] text-slate-500">
            Semester
            <select aria-label="Semester filter" className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
              value={semesterFilter} onChange={(event) => setSemesterFilter(event.target.value)}
              disabled={semesterOptions.length < 2}>
              <option value="all">{semesterOptions.length ? 'All current semesters' : 'Current semester'}</option>
              {semesterOptions.map((semesterId) => <option key={semesterId} value={semesterId}>{semesterId}</option>)}
            </select>
          </label>
        </div>
      </div>

      {officialError && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800" role="status">Official examination data unavailable: {officialError}</p>}
      {assignmentError && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800" role="status">{assignmentError}</p>}
      {attendanceError && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800" role="status">Attendance data unavailable: {attendanceError}</p>}

      {view === 'overview' && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard label="MSE-1 average" value={formatPercent(examSummary.mse1?.percentage ?? null)}
              detail={examSummary.mse1 ? `${examSummary.mse1.earnedMarks}/${examSummary.mse1.maximumMarks} published marks` : 'No published marks'} />
            <MetricCard label="MSE-2 average" value={formatPercent(examSummary.mse2?.percentage ?? null)}
              detail={examSummary.mse2 ? `${examSummary.mse2.earnedMarks}/${examSummary.mse2.maximumMarks} published marks` : 'No published marks'} />
            <MetricCard label="Examination improvement" value={examSummary.improvement === null ? '—' : `${examSummary.improvement >= 0 ? '+' : ''}${examSummary.improvement.toFixed(1)} pp`}
              detail="Mean change across subjects with both MSEs" />
            <MetricCard label="Practice quiz accuracy" value={formatPercent(practiceAccuracy)}
              detail={`${practiceAttemptCount} graded practice assessment${practiceAttemptCount === 1 ? '' : 's'}`} />
            <MetricCard label="Assignment performance" value={formatPercent(assignmentAverage)}
              detail={`${gradedAssignments.length} graded of ${scopedAssignments.length} published assignments`} />
            <MetricCard label="Assignment completion" value={formatPercent(assignmentCompletion)}
              detail={`${submittedAssignments.length} submitted of ${scopedAssignments.length} published`} />
            <MetricCard label="Attendance" value={formatPercent(attendancePercentage)}
              detail={`${attendanceCounts.attended}/${attendanceCounts.total} attended sessions`} />
            <MetricCard label="Highest-performing subject" value={examSummary.highestSubject?.courseCode || '—'}
              detail={examSummary.highestSubject ? `${examSummary.highestSubject.overall?.percentage.toFixed(1)}% published MSE average` : 'No published marks'} />
            <MetricCard label="Lowest-performing subject" value={examSummary.lowestSubject?.courseCode || '—'}
              detail={examSummary.lowestSubject ? `${examSummary.lowestSubject.overall?.percentage.toFixed(1)}% published MSE average` : 'No published marks'} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="space-y-4 p-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">MSE-1 versus MSE-2 by subject</h2>
                <p className="mt-1 text-xs text-slate-500">Each bar uses obtained marks divided by the published maximum marks.</p>
              </div>
              <div className="space-y-4" role="img" aria-label="MSE comparison across current subjects">
                {examSummary.subjects.map((subject) => (
                  <div key={subject.courseId} className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700">{subject.courseCode} · {subject.courseTitle}</p>
                    <RateBar label="MSE-1" percentage={subject.mse1?.percentage ?? null}
                      detail={subject.mse1 ? `${subject.mse1.earnedMarks}/${subject.mse1.maximumMarks}` : 'No published mark'} source="Official examination" />
                    <RateBar label="MSE-2" percentage={subject.mse2?.percentage ?? null}
                      detail={subject.mse2 ? `${subject.mse2.earnedMarks}/${subject.mse2.maximumMarks}` : 'No published mark'} source="Official examination" />
                    <p className="text-right text-[11px] text-slate-500">
                      Improvement: {subject.improvement === null ? '—' : `${subject.improvement >= 0 ? '+' : ''}${subject.improvement.toFixed(1)} pp`}
                    </p>
                  </div>
                ))}
                {!examSummary.subjects.length && <p className="text-xs text-slate-500">No authorized current-semester subjects.</p>}
              </div>
            </Card>

            <Card className="space-y-4 p-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Official examination versus practice</h2>
                <p className="mt-1 text-xs text-slate-500">These independent data sources are not combined into a synthetic score.</p>
              </div>
              <RateBar label="MSE-1 average" percentage={examSummary.mse1?.percentage ?? null}
                detail={examSummary.mse1 ? `${examSummary.mse1.earnedMarks}/${examSummary.mse1.maximumMarks}` : 'No published marks'} source="Published MSE-1 marks" />
              <RateBar label="MSE-2 average" percentage={examSummary.mse2?.percentage ?? null}
                detail={examSummary.mse2 ? `${examSummary.mse2.earnedMarks}/${examSummary.mse2.maximumMarks}` : 'No published marks'} source="Published MSE-2 marks" />
              <RateBar label="Practice quiz accuracy" percentage={practiceAccuracy}
                detail={`${practiceAttemptCount} graded attempts`} source="Practice assessment submissions" />
              <div className="border-t border-slate-100 pt-4">
                <h3 className="mb-3 text-xs font-semibold text-slate-800">Assignment performance by subject</h3>
                <div className="space-y-3">
                  {assignmentByCourse.map(({ course, earned, possible, percentage }) => (
                    <RateBar key={course.id} label={`${course.code} · ${course.title}`} percentage={percentage}
                      detail={`${earned}/${possible} graded marks`} source="Graded course assignments" />
                  ))}
                  {!assignmentByCourse.length && <p className="text-xs text-slate-500">No published assignments for the selected courses.</p>}
                </div>
              </div>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="space-y-4 p-5">
              <h2 className="text-sm font-semibold text-slate-900">Attendance trends</h2>
              <div className="space-y-3">
                {attendanceTrend.map((week) => (
                  <RateBar key={week.weekStart} label={`Week of ${week.weekStart}`}
                    percentage={week.total ? week.attended / week.total * 100 : null}
                    detail={`${week.attended}/${week.total} attended`} source="Attendance sessions" />
                ))}
                {!attendanceTrend.length && <p className="text-xs text-slate-500">No attendance sessions for the selected courses.</p>}
              </div>
            </Card>
            <Card className="space-y-4 p-5">
              <h2 className="text-sm font-semibold text-slate-900">Learning progress over time</h2>
              {courseFilter !== 'all' || semesterFilter !== 'all'
                ? <p className="text-xs text-slate-500">The activity log is not tagged by course, so it cannot be narrowed with the selected filters.</p>
                : analytics?.weeklyActivity.length ? analytics.weeklyActivity.map((day) => (
                <RateBar key={day.date} label={`${day.day} · ${day.date}`}
                  percentage={Math.min(100, day.minutes / Math.max(30, ...analytics.weeklyActivity.map((item) => item.minutes)) * 100)}
                  detail={`${day.minutes} minutes · ${day.eventsCount} activity events`} source="Learning activity log" />
              )) : <p className="text-xs text-slate-500">No activity time series is available yet.</p>}
            </Card>
          </div>
        </>
      )}

      {view === 'mse1' && (
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold text-slate-900">MSE-1 subject performance</h2>
          <div className="space-y-3">
            {examSummary.subjects.map((subject) => (
              <RateBar key={subject.courseId} label={`${subject.courseCode} · ${subject.courseTitle}`}
                percentage={subject.mse1?.percentage ?? null}
                detail={subject.mse1 ? `${subject.mse1.earnedMarks}/${subject.mse1.maximumMarks}` : 'No published MSE-1 mark'}
                source="Published MSE-1 examination results" />
            ))}
          </div>
        </Card>
      )}

      {view === 'mse2' && (
        <Card className="space-y-4 p-5">
          <h2 className="text-sm font-semibold text-slate-900">MSE-2 subject performance</h2>
          <div className="space-y-3">
            {examSummary.subjects.map((subject) => (
              <RateBar key={subject.courseId} label={`${subject.courseCode} · ${subject.courseTitle}`}
                percentage={subject.mse2?.percentage ?? null}
                detail={subject.mse2 ? `${subject.mse2.earnedMarks}/${subject.mse2.maximumMarks}` : 'No published MSE-2 mark'}
                source="Published MSE-2 examination results" />
            ))}
          </div>
        </Card>
      )}

      {view === 'practice' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Practice quiz performance</h2>
            <MetricCard label="Practice accuracy" value={formatPercent(practiceAccuracy)}
              detail={`${practiceAttemptCount} graded assessments`} />
            {filteredPracticeAttempts.map((attempt, index) => (
              <RateBar key={`${attempt.date}-${attempt.assessmentTitle}-${index}`}
                label={`${attempt.courseCode || 'Practice'} · ${attempt.assessmentTitle}`}
                percentage={attempt.score}
                detail={`${attempt.date} · ${attempt.score.toFixed(1)}%`} source="Practice assessment result" />
            ))}
            {!filteredPracticeAttempts.length && <p className="text-xs text-slate-500">No practice quiz attempts for the selected subject.</p>}
          </Card>
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Practice evidence: strengths and focus areas</h2>
            {analytics?.conceptMasteryList.filter((item) =>
              filteredCourses.some((course) => course.code === item.courseCode)).map((item) => (
              <RateBar key={`${item.courseCode}-${item.concept}`} label={`${item.courseCode} · ${item.concept}`}
                percentage={item.mastery} detail={`${item.totalAttempts} attempts · ${item.status}`}
                source="Practice-based concept mastery" />
            ))}
            {analytics?.weakTopics.filter((item) => filteredCourseIds.has(item.courseId)).map((topic) => (
              <p key={topic.id} className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                {topic.courseCode} · {topic.concept}: {topic.performanceScore}% across {topic.attempts} practice attempts. {topic.suggestedAction}
              </p>
            ))}
            {!analytics?.conceptMasteryList.length && !analytics?.weakTopics.length
              && <p className="text-xs text-slate-500">No topic-level practice evidence is available.</p>}
          </Card>
        </div>
      )}

      {view === 'assignments' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Assignment completion and grades</h2>
            <MetricCard label="Graded assignment average" value={formatPercent(assignmentAverage)}
              detail={`${gradedAssignments.length} graded submissions; ungraded work is excluded`} />
            <MetricCard label="Completion" value={formatPercent(assignmentCompletion)}
              detail={`${submittedAssignments.length}/${scopedAssignments.length} published assignments submitted`} />
            <div className="space-y-3">
              {scopedAssignments.map((assignment) => (
                <RateBar key={assignment.id} label={`${assignment.courseId === courseFilter ? '' : `${courses.find((course) => course.id === assignment.courseId)?.code || ''} · `}${assignment.title}`}
                  percentage={assignment.grade === null || assignment.maximumMarks <= 0 ? null : assignment.grade / assignment.maximumMarks * 100}
                  detail={assignment.grade === null ? 'No published grade' : `${assignment.grade}/${assignment.maximumMarks}`}
                  source="Course assignment grade" />
              ))}
            </div>
            {!scopedAssignments.length && <p className="text-xs text-slate-500">No published assignments for the selected subjects.</p>}
          </Card>
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Subject assignment performance</h2>
            {assignmentByCourse.map(({ course, earned, possible, percentage }) => (
              <RateBar key={course.id} label={`${course.code} · ${course.title}`} percentage={percentage}
                detail={`${earned}/${possible} graded marks`} source="Course assignments" />
            ))}
          </Card>
        </div>
      )}

      {view === 'attendance' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Attendance by subject</h2>
            {attendanceByCourse.map(({ course, attended, total, percentage }) => (
              <RateBar key={course.id} label={`${course.code} · ${course.title}`} percentage={percentage}
                detail={`${attended}/${total} sessions attended`} source="Attendance records" />
            ))}
          </Card>
          <Card className="space-y-4 p-5">
            <h2 className="text-sm font-semibold text-slate-900">Weekly attendance trend</h2>
            {attendanceTrend.map((week) => (
              <RateBar key={week.weekStart} label={`Week of ${week.weekStart}`}
                percentage={week.total ? week.attended / week.total * 100 : null}
                detail={`${week.attended}/${week.total} attended`} source="Attendance sessions" />
            ))}
            {!attendanceTrend.length && <p className="text-xs text-slate-500">No attendance sessions for the selected subjects.</p>}
          </Card>
        </div>
      )}

      {showExamReport && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {examSummary.subjects.filter((subject) => subject.overall).map((subject) => (
              <MetricCard key={subject.courseId} label={`${subject.courseCode} subject performance`}
                value={formatPercent(subject.overall?.percentage ?? null)}
                detail={`MSE marks ${subject.overall?.earnedMarks}/${subject.overall?.maximumMarks}`} />
            ))}
            {examSummary.lowestSubject && <MetricCard label="Lowest published subject"
              value={examSummary.lowestSubject.courseCode}
              detail={`${examSummary.lowestSubject.overall?.percentage.toFixed(1)}% across published MSE marks`} />}
          </div>
          <StudentOfficialExams
            courses={filteredCourses}
            results={filteredResults}
            filter={reportFilter}
            showFilters={false}
            onTutor={(courseId, topicQuery) => onNavigate('tutor', { courseId, topicQuery })}
            onPractice={onPracticeOfficialTopic}
          />
        </>
      )}

      {showOverviewCharts && !officialResults.length && !officialError && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-900">Examination data</h2>
          <p className="mt-2 text-xs text-slate-600">No published MSE marks are available for the selected current-semester courses. Missing results are not counted as zero.</p>
        </Card>
      )}
    </section>
  );
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  GraduationCap,
  Search,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import {
  AnalyticsData,
  Course,
  Recommendation,
  StudyPlannerTask,
  WeakTopic,
  OfficialExamStudentResult,
} from '../../types';
import { NavTab } from '../layout/Sidebar';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { LoadingSkeleton } from '../ui/LoadingSkeleton';
import { buildAcademicExamSummary, buildUnitExamPerformance } from '../analytics/academicPerformance';

interface StudentDashboardProps {
  onNavigate: (tab: NavTab, params?: { courseId?: string; topicQuery?: string }) => void;
}

type ActivityPeriod = 'week' | 'month';
type CourseFilter = 'ongoing' | 'completed';

const localDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const parseTaskDate = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatTaskDate = (value: string) => {
  const date = parseTaskDate(value);
  return date
    ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : value;
};

const getCourseColor = (index: number) =>
  ['course-art-lavender', 'course-art-blue', 'course-art-pink', 'course-art-mint'][index % 4];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function mapAgentRecommendations(
  workflow: unknown,
  courses: Course[],
): Recommendation[] {
  if (!isRecord(workflow) || !isRecord(workflow.data)) return [];
  const raw = workflow.data.recommendations;
  const recommendations = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.recommendations)
      ? raw.recommendations
      : [];
  return recommendations.flatMap((item, index) => {
    if (!isRecord(item) || typeof item.topic !== 'string' || typeof item.reason !== 'string') return [];
    const course = typeof item.courseId === 'string'
      ? courses.find((candidate) => candidate.id === item.courseId)
      : typeof item.courseCode === 'string'
        ? courses.find((candidate) => candidate.code === item.courseCode)
        : undefined;
    if (!course) return [];
    return [{
      id: typeof item.id === 'string' ? item.id : `agent-${course.id}-${index}`,
      topic: item.topic,
      courseId: course.id,
      courseCode: course.code,
      courseTitle: course.title,
      reason: item.reason,
      estimatedMinutes: typeof item.estimatedMinutes === 'number' ? item.estimatedMinutes : 20,
      priority: item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium',
      type: item.type === 'practice' || item.type === 'deep_dive' ? item.type : 'revision',
    }];
  });
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const [courses, setCourses] = useState<Course[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [tasks, setTasks] = useState<StudyPlannerTask[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [practice, setPractice] = useState<Awaited<ReturnType<typeof api.getPracticeSummary>>>();
  const [officialResults, setOfficialResults] = useState<OfficialExamStudentResult[]>([]);
  const [officialResultsError, setOfficialResultsError] = useState('');
  const [plannerMessage, setPlannerMessage] = useState('');
  const [plannedRecommendationIds, setPlannedRecommendationIds] = useState<string[]>([]);
  const [pendingTaskIds, setPendingTaskIds] = useState<string[]>([]);
  const [courseFilter, setCourseFilter] = useState<CourseFilter>('ongoing');
  const [activityPeriod, setActivityPeriod] = useState<ActivityPeriod>('week');
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(() => localDateKey(new Date()));
  const dashboardRequest = useRef(0);

  const loadDashboardData = async (showLoading = true) => {
    const request = ++dashboardRequest.current;
    const isCurrent = () => dashboardRequest.current === request;
    if (showLoading) setIsLoading(true);
    setError(null);
    setTasksError(null);
    try {
      const [courseData, analyticsData] = await Promise.all([
        api.getCourses(),
        api.getAnalytics(),
      ]);
      if (!isCurrent()) return;
      setCourses(courseData);
      setAnalytics(analyticsData);
      setIsLoading(false);

      void api.getStudyTasks().then((taskData) => {
        if (isCurrent()) setTasks(taskData);
      }, (taskError: unknown) => {
        if (!isCurrent()) return;
        setTasks([]);
        setTasksError(taskError instanceof Error ? taskError.message : 'Tasks could not be loaded.');
      });
      const agentRecommendationRequest = courseData.length
        ? api.getAgentRecommendations().catch(() => null)
        : Promise.resolve(null);
      const [examResult, savedRecommendationResult] = await Promise.allSettled([
        api.getOfficialExamResults(),
        api.getRecommendations(),
      ]);
      if (!isCurrent()) return;
      const examData = examResult.status === 'fulfilled' ? examResult.value : [];
      setOfficialResults(examData);
      setOfficialResultsError(examResult.status === 'rejected'
        ? examResult.reason instanceof Error ? examResult.reason.message : 'Published examination results could not be loaded.'
        : '');
      const allowedCourseIds = new Set(courseData.map((course) => course.id));
      const savedRecommendations = savedRecommendationResult.status === 'fulfilled'
        ? savedRecommendationResult.value.filter((recommendation) => allowedCourseIds.has(recommendation.courseId))
        : [];
      const unitRecommendations = buildUnitExamPerformance(examData)
        .filter((unit) => unit.mseNumber !== null && unit.percentage < 70)
        .sort((left, right) => left.percentage - right.percentage)
        .map((unit): Recommendation | null => {
          const course = courseData.find((candidate) => candidate.id === unit.courseId);
          if (!course) return null;
          return {
            id: `official-unit-${unit.resultId}-${unit.unitId}`,
            topic: unit.unitTitle,
            courseId: unit.courseId,
            courseCode: course.code,
            courseTitle: course.title,
            reason: `${unit.examinationTitle}: ${unit.earnedMarks}/${unit.maximumMarks} marks (${unit.percentage.toFixed(1)}%) on confirmed unit mappings.`,
            estimatedMinutes: 20,
            priority: unit.percentage < 50 ? 'high' as const : 'medium' as const,
            type: 'revision' as const,
          };
        })
        .filter((recommendation): recommendation is Recommendation => recommendation !== null);
      const practiceRecommendations = analyticsData.weakTopics
        .filter((topic) => allowedCourseIds.has(topic.courseId))
        .map((topic) => ({
          id: `practice-${topic.id}`,
          topic: topic.concept,
          courseId: topic.courseId,
          courseCode: topic.courseCode,
          courseTitle: courseData.find((course) => course.id === topic.courseId)?.title || topic.courseCode,
          reason: topic.suggestedAction,
          estimatedMinutes: 20,
          priority: 'medium' as const,
          type: 'practice' as const,
        }));
      const updateRecommendations = (agentRecommendations: Recommendation[]) => {
        const next = [...savedRecommendations, ...agentRecommendations];
        const keys = new Set(next.map((item) => `${item.courseId}:${item.topic.toLowerCase()}`));
        for (const candidate of [...unitRecommendations, ...practiceRecommendations]) {
          const key = `${candidate.courseId}:${candidate.topic.toLowerCase()}`;
          if (!keys.has(key)) {
            next.push(candidate);
            keys.add(key);
          }
        }
        setRecommendations(next.slice(0, 6));
      };
      updateRecommendations([]);
      const agentResult = await agentRecommendationRequest;
      if (isCurrent() && agentResult) updateRecommendations(mapAgentRecommendations(agentResult, courseData));
    } catch (loadError: unknown) {
      if (isCurrent()) setError(loadError instanceof Error ? loadError.message : 'Dashboard data could not be loaded.');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboardData();
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') void loadDashboardData(false);
    };
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      dashboardRequest.current++;
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const until = Date.now() + 90_000;
    async function read() {
      try {
        const value = await api.getPracticeSummary();
        if (!active) return;
        setPractice(value);
        if (Date.now() < until && (value.pendingEvidence || ['PENDING', 'PROCESSING', 'STALE'].includes(value.status))) {
          timer = window.setTimeout(() => void read(), 5000);
        }
      } catch {
        // The practice workspace is optional and uses a separate local availability gate.
      }
    }
    void read();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);

  const handleToggleTask = async (taskId: string) => {
    setTasksError(null);
    setPendingTaskIds((current) => [...current, taskId]);
    try {
      setTasks(await api.toggleStudyTask(taskId));
    } catch (toggleError) {
      setTasksError(toggleError instanceof Error ? toggleError.message : 'Task status could not be saved.');
    } finally {
      setPendingTaskIds((current) => current.filter((id) => id !== taskId));
    }
  };

  const today = new Date();
  const weekActivity = analytics?.weeklyActivity ?? [];
  const hoursThisWeek = weekActivity.reduce((sum, day) => sum + day.minutes, 0) / 60;
  const lessonsAvailable = courses.reduce((sum, course) => sum + (course.topicsCount || 0), 0);
  const examSummary = buildAcademicExamSummary(officialResults, courses);
  const practiceIsAssessed = Boolean(
    practice?.performance
    && practice.performance.completedAssignments > 0
    && practice.performance.maximumMarks > 0
    && practice.performance.accuracy !== null,
  );
  const addRecommendationToPlanner = async (recommendation: Recommendation) => {
    setPlannerMessage('');
    try {
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 1);
      await api.addStudyTask({
        courseId: recommendation.courseId,
        courseCode: recommendation.courseCode,
        title: `Review ${recommendation.topic}`,
        dueDate: dueDate.toISOString().slice(0, 10),
        dueTime: '18:00',
        type: 'review',
        priority: recommendation.priority,
      });
      setPlannedRecommendationIds((current) => [...current, recommendation.id]);
      setPlannerMessage(`Added ${recommendation.topic} to your Study Planner.`);
    } catch (taskError) {
      setPlannerMessage(taskError instanceof Error ? taskError.message : 'The revision task could not be added.');
    }
  };
  const filteredCourses = courses.filter((course) =>
    courseFilter === 'completed' ? course.progress >= 100 : course.progress < 100
  );
  const orderedTasks = [...tasks].sort((left, right) => left.dueDate.localeCompare(right.dueDate));
  const tasksForSelectedDate = orderedTasks.filter((task) => task.dueDate.slice(0, 10) === selectedDate);
  const visibleTasks = tasksForSelectedDate.length > 0
    ? tasksForSelectedDate
    : orderedTasks.filter((task) => !task.completed).slice(0, 4);
  const taskListLabel = tasksForSelectedDate.length > 0 ? 'Selected day' : 'Upcoming tasks';
  const calendarDays = useMemo(() => {
    const firstDay = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    const startOffset = firstDay.getDay();
    const daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
    return Array.from({ length: Math.ceil((startOffset + daysInMonth) / 7) * 7 }, (_, index) => {
      const dayNumber = index - startOffset + 1;
      if (dayNumber < 1 || dayNumber > daysInMonth) return null;
      const date = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), dayNumber);
      return { date, key: localDateKey(date), number: dayNumber };
    });
  }, [calendarMonth]);
  const taskDates = useMemo(
    () => new Set(tasks.map((task) => task.dueDate.slice(0, 10)).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))),
    [tasks]
  );

  if (isLoading) {
    return (
      <div className="dashboard-loading" role="status" aria-label="Loading dashboard">
        <LoadingSkeleton className="h-24 w-full rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <LoadingSkeleton className="h-28 w-full rounded-2xl" count={3} />
        </div>
        <LoadingSkeleton className="h-80 w-full rounded-2xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="dashboard-error">
        <ErrorState title="Dashboard unavailable" message={error} onRetry={() => void loadDashboardData()} />
      </div>
    );
  }

  return (
    <div className="dashboard-grid">
      <div className="dashboard-main-column">
        {practice && <section className="rounded-xl border border-slate-200 bg-white p-4" aria-label="AI practice summary">
          <h2 className="font-semibold">AI practice</h2>
          <p>{practice.performance?.completedAssignments ?? 0} eligible assignments · {practiceIsAssessed ? `${practice.performance?.accuracy}% accuracy` : 'Not yet assessed'}</p>
          {practice.pendingEvidence && <p role="status">Learning evidence is processing.</p>}
          <button className="text-indigo-700 underline" onClick={() => onNavigate('learning-path')}>Open Learning Agent</button>
        </section>}
        <section className="dashboard-stat-grid" aria-label="Learning summary">
          <article className="dashboard-stat stat-lavender">
            <div className="stat-icon"><BookOpen size={19} aria-hidden="true" /></div>
            <p>Lessons</p>
            <strong>{lessonsAvailable}</strong>
            <span>Topics in your courses</span>
          </article>
          <article className="dashboard-stat stat-sky">
            <div className="stat-icon"><Clock3 size={19} aria-hidden="true" /></div>
            <p>Hours spent</p>
            <strong>{weekActivity.length ? hoursThisWeek.toFixed(1) : '—'}</strong>
            <span>{weekActivity.length ? 'Recorded this week' : 'No activity data yet'}</span>
          </article>
          <article className="dashboard-stat stat-rose">
            <div className="stat-icon"><Award size={19} aria-hidden="true" /></div>
            <p>Concepts mastered</p>
            <strong>{analytics && analytics.totalConceptsCount > 0 ? `${analytics.conceptsMasteredCount}/${analytics.totalConceptsCount}` : '—'}</strong>
            <span>Practice evidence only</span>
          </article>
        </section>

        <section className="dashboard-analytics-grid" aria-label="Learning analytics">
          <article className="dashboard-panel hours-panel">
            <div className="panel-heading">
              <div>
                <h2>Hours spent</h2>
                <p>Study time recorded from your activity</p>
              </div>
              <div className="period-toggle" role="group" aria-label="Activity period">
                <button
                  type="button"
                  aria-pressed={activityPeriod === 'week'}
                  className={activityPeriod === 'week' ? 'selected' : ''}
                  onClick={() => setActivityPeriod('week')}
                >Week</button>
                <button
                  type="button"
                  aria-pressed={activityPeriod === 'month'}
                  className={activityPeriod === 'month' ? 'selected' : ''}
                  onClick={() => setActivityPeriod('month')}
                >Month</button>
              </div>
            </div>
            {activityPeriod === 'week' && weekActivity.length > 0 ? (
              <>
                <div className="activity-chart" role="img" aria-label="Recorded study minutes by day this week">
                  {weekActivity.map((day) => {
                    const maxMinutes = Math.max(30, ...weekActivity.map((item) => item.minutes));
                    const height = day.minutes > 0 ? Math.max(8, (day.minutes / maxMinutes) * 100) : 0;
                    return (
                      <div className="activity-day" key={`${day.date}-${day.day}`}>
                        <span className="activity-value">{day.minutes ? `${Math.round(day.minutes / 60 * 10) / 10}h` : ''}</span>
                        <div className="activity-track">
                          <div className="activity-fill" style={{ height: `${height}%` }} />
                        </div>
                        <span className="activity-label">{day.day}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="chart-caption">
                  <span><i className="chart-legend-dot" /> Study time</span>
                  <strong>{hoursThisWeek.toFixed(1)} hrs total</strong>
                </div>
              </>
            ) : (
              <div className="chart-empty">
                <Clock3 size={23} aria-hidden="true" />
                <p>{activityPeriod === 'month'
                  ? 'Monthly activity is not provided by your analytics data yet.'
                  : 'No recorded study activity for this week.'}</p>
              </div>
            )}
          </article>

          <article className="dashboard-panel performance-panel academic-performance-panel">
            <div className="panel-heading">
              <div>
                <h2>Academic performance</h2>
                <p>Official examinations and practice are reported separately</p>
              </div>
              <span className="panel-icon"><TrendingUp size={17} aria-hidden="true" /></span>
            </div>
            <div className="academic-summary-grid" aria-label="Academic performance summaries">
              <div><span>MSE-1</span><strong>{examSummary.mse1 ? `${examSummary.mse1.percentage.toFixed(1)}%` : '—'}</strong></div>
              <div><span>MSE-2</span><strong>{examSummary.mse2 ? `${examSummary.mse2.percentage.toFixed(1)}%` : '—'}</strong></div>
              <div><span>Exam improvement</span><strong>{examSummary.improvement === null ? '—' : `${examSummary.improvement >= 0 ? '+' : ''}${examSummary.improvement.toFixed(1)} pp`}</strong></div>
              <div><span>Practice quiz average</span><strong>{analytics && analytics.assessmentsCompleted > 0 ? `${analytics.averageScore}%` : '—'}</strong></div>
            </div>
            {officialResultsError && <p className="text-[10px] text-amber-700" role="status">Official results unavailable: {officialResultsError}</p>}
            <div className="academic-subject-chart" role="img" aria-label="MSE-1 and MSE-2 performance across authorized current courses">
              {examSummary.subjects.map((subject) => (
                <div className="academic-subject-row" key={subject.courseId}>
                  <div className="academic-subject-title"><strong>{subject.courseCode}</strong><span>{subject.courseTitle}</span></div>
                  <div className="academic-grouped-bars">
                    <div className="academic-bar-line" title={subject.mse1 ? `MSE-1: ${subject.mse1.earnedMarks}/${subject.mse1.maximumMarks} (${subject.mse1.percentage.toFixed(1)}%)` : 'No published MSE-1 marks'}>
                      <span>MSE-1</span><i><b className="mse1-fill" style={{ width: `${subject.mse1 ? Math.min(100, subject.mse1.percentage) : 0}%` }} /></i>
                      <strong>{subject.mse1 ? `${subject.mse1.percentage.toFixed(0)}%` : '—'}</strong>
                    </div>
                    <div className="academic-bar-line" title={subject.mse2 ? `MSE-2: ${subject.mse2.earnedMarks}/${subject.mse2.maximumMarks} (${subject.mse2.percentage.toFixed(1)}%)` : 'No published MSE-2 marks'}>
                      <span>MSE-2</span><i><b className="mse2-fill" style={{ width: `${subject.mse2 ? Math.min(100, subject.mse2.percentage) : 0}%` }} /></i>
                      <strong>{subject.mse2 ? `${subject.mse2.percentage.toFixed(0)}%` : '—'}</strong>
                    </div>
                    <div className="academic-bar-line" title={subject.overall ? `Published MSE marks: ${subject.overall.earnedMarks}/${subject.overall.maximumMarks}` : 'No published MSE marks'}>
                      <span>Subject</span><i><b className="subject-fill" style={{ width: `${subject.overall ? Math.min(100, subject.overall.percentage) : 0}%` }} /></i>
                      <strong>{subject.overall ? `${subject.overall.percentage.toFixed(0)}%` : '—'}</strong>
                    </div>
                  </div>
                </div>
              ))}
              {examSummary.subjects.length === 0 && <p className="chart-empty">No current authorized courses are available.</p>}
            </div>
            <button type="button" className="text-link" onClick={() => onNavigate('analytics')}>
              Open detailed reports <ArrowRight size={14} aria-hidden="true" />
            </button>
            {examSummary.highestSubject && examSummary.lowestSubject && (
              <p className="performance-footnote">
                Highest: {examSummary.highestSubject.courseCode} · {examSummary.highestSubject.overall?.percentage.toFixed(1)}%
                {' · '}Lowest: {examSummary.lowestSubject.courseCode} · {examSummary.lowestSubject.overall?.percentage.toFixed(1)}%
              </p>
            )}
          </article>
        </section>

        <section className="dashboard-panel courses-panel">
          <div className="panel-heading courses-heading">
            <div>
              <h2>My courses</h2>
              <p>Your current learning progress</p>
            </div>
            <button type="button" className="text-link" onClick={() => onNavigate('courses')}>
              All courses <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
          <div className="course-filter" role="tablist" aria-label="Filter courses">
            <button
              type="button"
              role="tab"
              aria-selected={courseFilter === 'ongoing'}
              className={courseFilter === 'ongoing' ? 'selected' : ''}
              onClick={() => setCourseFilter('ongoing')}
            >Ongoing <span>{courses.filter((course) => course.progress < 100).length}</span></button>
            <button
              type="button"
              role="tab"
              aria-selected={courseFilter === 'completed'}
              className={courseFilter === 'completed' ? 'selected' : ''}
              onClick={() => setCourseFilter('completed')}
            >Completed <span>{courses.filter((course) => course.progress >= 100).length}</span></button>
          </div>
          {filteredCourses.length > 0 ? (
            <div className="course-card-list">
              {filteredCourses.slice(0, 4).map((course, index) => (
                <button
                  type="button"
                  className="course-row"
                  key={course.id}
                  onClick={() => onNavigate('courses', { courseId: course.id })}
                >
                  <span className={`course-art ${getCourseColor(index)}`} aria-hidden="true">
                    <BookOpen size={23} strokeWidth={1.6} />
                    <small>{course.code}</small>
                  </span>
                  <span className="course-details">
                    <span className="course-title">{course.title}</span>
                    <span className="course-meta">
                      <span>{course.code}</span>
                      <i />
                      <span>{course.progress >= 100 ? 'Completed' : `${course.progress}% complete`}</span>
                    </span>
                    <span className="course-progress-track">
                      <span
                        className={`course-progress-fill ${course.progress >= 100 ? 'is-complete' : ''}`}
                        style={{ width: `${Math.max(0, Math.min(100, course.progress))}%` }}
                      />
                    </span>
                  </span>
                  <ArrowRight size={17} className="course-arrow" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<BookOpen className="w-6 h-6" />}
              title={courseFilter === 'completed' ? 'No completed courses yet' : 'No courses available'}
              description={courseFilter === 'completed'
                ? 'Courses will appear here after their progress reaches 100%.'
                : 'Courses assigned to your account will appear here.'}
              actionLabel={courseFilter === 'ongoing' ? 'Explore courses' : undefined}
              onAction={courseFilter === 'ongoing' ? () => onNavigate('courses') : undefined}
            />
          )}
        </section>

        <section className="dashboard-bottom-grid">
          <article className="dashboard-panel insight-panel">
            <div className="panel-heading">
              <div><h2>Focus areas</h2><p>Topics flagged by your assessment data</p></div>
              <Target size={18} className="soft-icon" aria-hidden="true" />
            </div>
            {analytics?.weakTopics?.length ? (
              analytics.weakTopics.slice(0, 3).map((topic: WeakTopic) => (
                <button
                  type="button"
                  className="insight-row"
                  key={topic.id}
                  onClick={() => onNavigate('tutor', { topicQuery: `Help me understand ${topic.concept}.` })}
                >
                  <span><strong>{topic.concept}</strong><small>{topic.courseCode} · {topic.attempts} attempts recorded</small></span>
                  <span className="insight-score">{topic.performanceScore}%</span>
                </button>
              ))
            ) : (
              <p className="small-empty">No focus areas are available from your assessment data.</p>
            )}
          </article>
          <article className="dashboard-panel insight-panel">
            <div className="panel-heading">
              <div><h2>Recommended next</h2><p>Recommendations grounded in course evidence</p></div>
              <Sparkles size={18} className="soft-icon" aria-hidden="true" />
            </div>
            {recommendations.length ? (
              recommendations.slice(0, 3).map((recommendation) => (
                <div className="recommendation-row" key={recommendation.id}>
                  <span>
                    <strong>{recommendation.topic}</strong>
                    <small>{recommendation.courseCode} · about {recommendation.estimatedMinutes} min</small>
                    <small>{recommendation.reason}</small>
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="text-xs font-semibold text-indigo-700 underline"
                      onClick={() => onNavigate('tutor', { courseId: recommendation.courseId, topicQuery: `Help me review ${recommendation.topic} in ${recommendation.courseCode}. ${recommendation.reason}` })}>
                      Tutor
                    </button>
                    <button type="button" className="text-xs font-semibold text-indigo-700 underline"
                      onClick={() => onNavigate('assessments', { courseId: recommendation.courseId })}>
                      Practice
                    </button>
                    <button type="button" className="text-xs font-semibold text-indigo-700 underline"
                      disabled={plannedRecommendationIds.includes(recommendation.id)}
                      onClick={() => void addRecommendationToPlanner(recommendation)}>
                      {plannedRecommendationIds.includes(recommendation.id) ? 'Planned' : 'Add to planner'}
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <p className="small-empty">No recommendations are available right now.</p>
            )}
            {plannerMessage && <p className="small-empty" role="status">{plannerMessage}</p>}
          </article>
        </section>
      </div>

      <aside className="dashboard-profile-column" aria-label="Student profile and tasks">
        <section className="profile-card">
          <div className="profile-card-top">
            <div className="profile-avatar">
              {user.avatarUrl
                ? <img src={user.avatarUrl} alt="" />
                : <span aria-hidden="true">{(user.name || 'S').trim().charAt(0).toUpperCase()}</span>}
            </div>
            <h2>{user.name || 'Student'}</h2>
            <p>{user.role === 'instructor' ? 'Faculty' : 'Student'}{user.department ? ` · ${user.department}` : ''}</p>
            {user.email && <span className="profile-email">{user.email}</span>}
          </div>

          <div className="calendar-section">
            <div className="calendar-heading">
              <h3>{calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h3>
              <div>
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}
                ><ChevronLeft size={17} /></button>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}
                ><ChevronRight size={17} /></button>
              </div>
            </div>
            <div className="calendar-grid" role="grid" aria-label="Calendar">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
                <span className="calendar-weekday" role="columnheader" key={day}>{day}</span>
              ))}
              {calendarDays.map((day, index) => day ? (
                <button
                  type="button"
                  role="gridcell"
                  key={day.key}
                  aria-label={`${day.date.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}${taskDates.has(day.key) ? ', has tasks' : ''}`}
                  aria-selected={selectedDate === day.key}
                  className={`calendar-day ${selectedDate === day.key ? 'is-selected' : ''} ${localDateKey(today) === day.key ? 'is-today' : ''}`}
                  onClick={() => setSelectedDate(day.key)}
                >
                  {day.number}
                  {taskDates.has(day.key) && <i aria-hidden="true" />}
                </button>
              ) : <span className="calendar-blank" key={`blank-${index}`} />)}
            </div>
            <button type="button" className="calendar-today" onClick={() => {
              const now = new Date();
              setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
              setSelectedDate(localDateKey(now));
            }}>Go to today</button>
          </div>

          <div className="tasks-section">
            <div className="tasks-heading">
              <div><h3>{taskListLabel}</h3><span>{visibleTasks.length} {visibleTasks.length === 1 ? 'task' : 'tasks'}</span></div>
              <button type="button" aria-label="Open study planner" onClick={() => onNavigate('planner')}>
                <CalendarDays size={17} />
              </button>
            </div>
            {tasksError && <p className="tasks-error" role="alert">{tasksError}</p>}
            {visibleTasks.length ? (
              <ul className="task-list">
                {visibleTasks.map((task) => (
                  <li key={task.id}>
                    <label className={`task-item ${task.completed ? 'is-complete' : ''}`}>
                      <input
                        type="checkbox"
                        checked={task.completed}
                        disabled={pendingTaskIds.includes(task.id)}
                        onChange={() => void handleToggleTask(task.id)}
                        aria-label={`Mark ${task.title} ${task.completed ? 'incomplete' : 'complete'}`}
                      />
                      <span className="task-check"><Check size={12} aria-hidden="true" /></span>
                      <span className="task-copy">
                        <strong>{task.title}</strong>
                        <small>{task.courseCode} · {formatTaskDate(task.dueDate)}</small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="tasks-empty">
                <FileText size={20} aria-hidden="true" />
                <p>{tasksError ? 'Tasks are unavailable until the service reconnects.' : 'No upcoming tasks in your planner.'}</p>
              </div>
            )}
            <button type="button" className="planner-link" onClick={() => onNavigate('planner')}>
              Open study planner <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </section>

        <button type="button" className="learning-path-card" onClick={() => onNavigate('learning-path')}>
          <span className="learning-path-icon"><GraduationCap size={20} aria-hidden="true" /></span>
          <span><strong>Keep your momentum</strong><small>Explore your personalized learning path</small></span>
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </aside>
    </div>
  );
};

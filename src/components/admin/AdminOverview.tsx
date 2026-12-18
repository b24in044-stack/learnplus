import {
  Activity,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  CircleCheck,
  Clock3,
  KeyRound,
  Settings,
  ShieldCheck,
  UserCheck,
  UserRound,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AdminSection } from '../../types';

type OverviewRosterEntry = {
  account_role: string;
  status: string;
  registration_status?: string;
  courses: Array<{ id: string; code: string; title: string; active: boolean }>;
};

type OverviewCourse = {
  id: string;
  code: string;
  title: string;
  active_enrollments: number;
};

type AgentStatus = {
  agents: Array<{ agent_id: string; status: 'available' | 'degraded' | 'unavailable' }>;
  ragAvailable: boolean;
};

type AdminOverviewProps = {
  institutionName?: string;
  roster: OverviewRosterEntry[];
  courses: OverviewCourse[];
  institutionActiveEnrollments?: number;
  agentStatus: AgentStatus | null;
  academicDataAvailable?: boolean;
  onRetry?: () => void;
  onNavigateSection?: (section: AdminSection) => void;
  onOpenAttendance?: () => void;
};

const panelClass = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const mutedClass = 'text-sm text-slate-500';

function ActivationProgress({ label, active, total, tone }: {
  label: string;
  active: number;
  total: number;
  tone: 'teal' | 'indigo';
}) {
  const percent = total > 0 ? Math.round((active / total) * 100) : 0;
  const barColor = tone === 'teal' ? 'bg-teal-500' : 'bg-indigo-500';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="tabular-nums text-slate-600">
          {total > 0 ? `${active} / ${total} · ${percent}%` : 'No roster data'}
        </span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={active}
      >
        <div className={`h-full rounded-full transition-[width] duration-500 ${barColor}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function AdminOverview({
  institutionName,
  roster,
  courses,
  institutionActiveEnrollments,
  agentStatus,
  academicDataAvailable = true,
  onRetry,
  onNavigateSection,
  onOpenAttendance,
}: AdminOverviewProps) {
  const unavailableValue = '—';
  const students = roster.filter((entry) => entry.account_role === 'student');
  const faculty = roster.filter((entry) => entry.account_role === 'faculty');
  const activeStudents = students.filter((entry) => entry.status === 'active').length;
  const activeFaculty = faculty.filter((entry) => entry.status === 'active').length;
  const activePilotEnrollments = students.reduce(
    (count, student) => count + student.courses.filter((course) => course.active).length,
    0,
  );
  const activeEnrollmentTotal = typeof institutionActiveEnrollments === 'number'
    && Number.isFinite(institutionActiveEnrollments)
    ? institutionActiveEnrollments
    : null;
  const otherActiveEnrollments = activeEnrollmentTotal !== null
    && activeEnrollmentTotal >= activePilotEnrollments
    ? activeEnrollmentTotal - activePilotEnrollments
    : null;
  const enrollmentCountsConsistent = otherActiveEnrollments !== null;
  const readyAccounts = roster.filter((entry) => entry.registration_status === 'ready').length;
  const registrationPending = Math.max(0, roster.length - readyAccounts);
  const currentDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(new Date());
  const availableAgents = agentStatus?.agents.filter((agent) => agent.status === 'available').length ?? 0;

  const stats: Array<{
    label: string;
    value: string;
    detail: string;
    icon: LucideIcon;
    accent: string;
    iconAccent: string;
  }> = [
    {
      label: 'Total students',
      value: academicDataAvailable ? students.length.toLocaleString() : unavailableValue,
      detail: academicDataAvailable ? `${activeStudents} active in the pilot roster` : 'Academic data unavailable',
      icon: Users,
      accent: 'border-l-teal-500',
      iconAccent: 'bg-teal-50 text-teal-700',
    },
    {
      label: 'Active students',
      value: academicDataAvailable ? activeStudents.toLocaleString() : unavailableValue,
      detail: academicDataAvailable
        ? (students.length ? `${Math.round((activeStudents / students.length) * 100)}% of roster` : 'No student roster data')
        : 'Academic data unavailable',
      icon: UserCheck,
      accent: 'border-l-emerald-500',
      iconAccent: 'bg-emerald-50 text-emerald-700',
    },
    {
      label: 'Total faculty',
      value: academicDataAvailable ? faculty.length.toLocaleString() : unavailableValue,
      detail: academicDataAvailable ? `${activeFaculty} active in the pilot roster` : 'Academic data unavailable',
      icon: UserRound,
      accent: 'border-l-blue-500',
      iconAccent: 'bg-blue-50 text-blue-700',
    },
    {
      label: 'Active faculty',
      value: academicDataAvailable ? activeFaculty.toLocaleString() : unavailableValue,
      detail: academicDataAvailable
        ? (faculty.length ? `${Math.round((activeFaculty / faculty.length) * 100)}% of roster` : 'No faculty roster data')
        : 'Academic data unavailable',
      icon: ShieldCheck,
      accent: 'border-l-indigo-500',
      iconAccent: 'bg-indigo-50 text-indigo-700',
    },
    {
      label: 'Official courses',
      value: academicDataAvailable ? courses.length.toLocaleString() : unavailableValue,
      detail: academicDataAvailable
        ? (courses.length ? 'Pilot curriculum' : 'No course data available')
        : 'Academic data unavailable',
      icon: BookOpen,
      accent: 'border-l-cyan-500',
      iconAccent: 'bg-cyan-50 text-cyan-700',
    },
    {
      label: 'Active enrollments',
      value: !academicDataAvailable || activeEnrollmentTotal === null ? unavailableValue : activeEnrollmentTotal.toLocaleString(),
      detail: !academicDataAvailable
        ? 'Academic data unavailable'
        : (activeEnrollmentTotal === null ? 'Enrollment total unavailable' : `${activePilotEnrollments} in pilot courses`),
      icon: Activity,
      accent: 'border-l-violet-500',
      iconAccent: 'bg-violet-50 text-violet-700',
    },
  ];

  const quickActions: Array<{
    label: string;
    description: string;
    icon: LucideIcon;
    onClick: () => void;
    accent: string;
  }> = [
    {
      label: 'Manage students',
      description: 'Review the student roster',
      icon: Users,
      onClick: () => onNavigateSection?.('Students'),
      accent: 'text-teal-700 bg-teal-50',
    },
    {
      label: 'Manage faculty',
      description: 'View faculty and assignments',
      icon: UserRound,
      onClick: () => onNavigateSection?.('Faculty'),
      accent: 'text-blue-700 bg-blue-50',
    },
    {
      label: 'Manage courses',
      description: 'Review official courses',
      icon: BookOpen,
      onClick: () => onNavigateSection?.('Courses'),
      accent: 'text-indigo-700 bg-indigo-50',
    },
    {
      label: 'Account management',
      description: 'Check registration readiness',
      icon: KeyRound,
      onClick: () => onNavigateSection?.('Account Management'),
      accent: 'text-violet-700 bg-violet-50',
    },
    {
      label: 'Attendance reports',
      description: 'Open attendance reporting',
      icon: CalendarDays,
      onClick: () => onOpenAttendance?.(),
      accent: 'text-cyan-700 bg-cyan-50',
    },
    {
      label: 'System settings',
      description: 'Review institution and system settings',
      icon: Settings,
      onClick: () => onNavigateSection?.('Settings'),
      accent: 'text-slate-700 bg-slate-100',
    },
  ];

  const enrollmentMix = otherActiveEnrollments === null
    ? []
    : [
      { name: 'Pilot courses', value: activePilotEnrollments, color: '#0f766e' },
      { name: 'Other courses', value: otherActiveEnrollments, color: '#6366f1' },
    ].filter((item) => item.value > 0);
  const pilotEnrollmentPercent = activeEnrollmentTotal && activeEnrollmentTotal > 0
    ? Math.round((activePilotEnrollments / activeEnrollmentTotal) * 100)
    : 0;
  const maxCourseEnrollment = courses.reduce(
    (maximum, course) => Math.max(maximum, course.active_enrollments),
    0,
  );

  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 space-y-5">
      <header className="relative overflow-hidden rounded-3xl border border-teal-100 bg-gradient-to-br from-white via-teal-50 to-indigo-50 px-6 py-7 text-slate-900 shadow-sm sm:px-8">
        <div className="pointer-events-none absolute -right-14 -top-20 h-64 w-64 rounded-full bg-teal-200/35 blur-3xl" />
        <div className="pointer-events-none absolute bottom-[-5rem] right-1/3 h-48 w-48 rounded-full bg-indigo-200/35 blur-3xl" />
        <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <p className="mb-2 text-sm font-semibold tracking-wide text-teal-700">LEARNPULSE · ADMINISTRATION</p>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Welcome, Administrator.</h1>
            <p className="mt-2 text-sm text-slate-600 sm:text-base">
              {institutionName || 'Institution details unavailable'}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start rounded-xl border border-white bg-white/80 px-3 py-2 text-sm text-slate-700 shadow-sm sm:self-auto">
            <CalendarDays size={16} className="text-teal-700" aria-hidden="true" />
            <time dateTime={new Date().toISOString().slice(0, 10)}>{currentDate}</time>
          </div>
        </div>
      </header>

      {!academicDataAvailable && (
        <div role="alert" className="relative z-20 scroll-mt-24 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <ShieldCheck size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="font-medium">Academic data is temporarily unavailable.</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
            >
              Retry
            </button>
          )}
        </div>
      )}

      <section aria-label="Institution statistics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {stats.map(({ label, value, detail, icon: Icon, accent, iconAccent }) => (
          <article
            key={label}
            className={`group rounded-2xl border border-slate-200 border-l-4 ${accent} bg-white p-4 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md sm:p-5`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-500">{label}</p>
                <p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{value}</p>
                <p className="mt-1 text-xs text-slate-500">{detail}</p>
              </div>
              <span className={`rounded-xl p-2.5 ${iconAccent}`}>
                <Icon size={20} aria-hidden="true" />
              </span>
            </div>
          </article>
        ))}
      </section>

      <section aria-label="Visual analytics" className="grid min-w-0 gap-5 xl:grid-cols-2">
        <article className={panelClass}>
          <div className="mb-3">
            <h2 className="font-semibold text-slate-900">Enrollment distribution</h2>
            <p className={mutedClass}>Pilot-course enrollments compared with other institution enrollments</p>
          </div>
          {activeEnrollmentTotal === null ? (
            <div className="flex min-h-60 items-center justify-center rounded-xl bg-slate-50 text-center">
              <p className={mutedClass}>Enrollment distribution is unavailable.</p>
            </div>
          ) : !enrollmentCountsConsistent ? (
            <div className="flex min-h-60 items-center justify-center rounded-xl bg-amber-50 px-5 text-center">
              <p className="text-sm text-amber-800">
                Enrollment totals are inconsistent. Refresh the dashboard to load current records.
              </p>
            </div>
          ) : activeEnrollmentTotal === 0 ? (
            <div className="flex min-h-60 items-center justify-center rounded-xl bg-slate-50 text-center">
              <p className={mutedClass}>No active enrollments are recorded yet.</p>
            </div>
          ) : (
            <div className="flex min-h-64 flex-wrap items-center justify-center gap-8 px-2">
              <div
                className="relative h-44 w-44 shrink-0 rounded-full"
                style={{
                  background: `conic-gradient(#0f766e 0 ${pilotEnrollmentPercent}%, #6366f1 ${pilotEnrollmentPercent}% 100%)`,
                }}
                role="img"
                aria-label={`Pilot courses ${activePilotEnrollments}, other courses ${otherActiveEnrollments ?? 0}`}
              >
                <div className="absolute inset-[18px] flex flex-col items-center justify-center rounded-full bg-white">
                  <p className="text-2xl font-semibold tabular-nums text-slate-900">
                    {activeEnrollmentTotal.toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-500">active</p>
                </div>
              </div>
              <div className="min-w-32 space-y-3">
                {enrollmentMix.map((item) => (
                  <div key={item.name} className="flex items-center gap-2 text-sm">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                    <span className="text-slate-600">{item.name}</span>
                    <strong className="ml-auto tabular-nums text-slate-900">{item.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </article>

        <article className={panelClass}>
          <div className="mb-5">
            <h2 className="font-semibold text-slate-900">Activation progress</h2>
            <p className={mutedClass}>Administrative activation is separate from account registration.</p>
          </div>
          <div className="space-y-6 rounded-xl bg-slate-50 p-5">
            <ActivationProgress label="Students" active={activeStudents} total={students.length} tone="teal" />
            <ActivationProgress label="Faculty" active={activeFaculty} total={faculty.length} tone="indigo" />
          </div>
          <div className="mt-4 flex items-start gap-2 text-xs text-slate-500">
            <CircleCheck size={15} className="mt-0.5 shrink-0 text-teal-600" aria-hidden="true" />
            <span>Counts reflect the current roster and profile activation status.</span>
          </div>
        </article>
      </section>

      <section aria-label="Course enrollment chart" className={panelClass}>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-900">Course-wise enrollment</h2>
            <p className={mutedClass}>Active enrollment counts for official pilot courses</p>
          </div>
          {courses.length > 0 && <span className="text-xs text-slate-500">{courses.length} courses</span>}
        </div>
        {!courses.length ? (
          <div className="flex min-h-48 items-center justify-center rounded-xl bg-slate-50 text-center">
            <p className={mutedClass}>Course enrollment data is not available yet.</p>
          </div>
        ) : (
          <div className="grid min-h-64 grid-cols-[repeat(auto-fit,minmax(64px,1fr))] items-end gap-3 rounded-xl bg-slate-50 px-4 py-5">
            {courses.map((course) => {
              const height = maxCourseEnrollment > 0
                ? Math.max(8, Math.round((course.active_enrollments / maxCourseEnrollment) * 180))
                : 8;
              return (
                <div key={course.id} className="flex h-52 min-w-0 flex-col items-center justify-end gap-2" title={course.title}>
                  <span className="text-xs font-semibold tabular-nums text-slate-700">
                    {course.active_enrollments}
                  </span>
                  <div
                    className="w-full max-w-12 rounded-t-lg bg-teal-600 transition-[height] duration-500"
                    style={{ height }}
                    aria-label={`${course.code}: ${course.active_enrollments} active enrollments`}
                  />
                  <span className="max-w-full truncate text-xs font-medium text-slate-500">
                    {course.code}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section aria-label="Quick actions" className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <div className={panelClass}>
          <div className="mb-4">
            <h2 className="font-semibold text-slate-900">Quick actions</h2>
            <p className={mutedClass}>Jump to a workspace</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {quickActions.map(({ label, description, icon: Icon, onClick, accent }) => (
              <button
                type="button"
                key={label}
                onClick={onClick}
                className="group flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 p-3 text-left transition hover:border-teal-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              >
                <span className={`shrink-0 rounded-lg p-2 ${accent}`}><Icon size={17} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-slate-800">{label}</span>
                  <span className="block truncate text-xs text-slate-500">{description}</span>
                </span>
                <ArrowUpRight size={15} className="shrink-0 text-slate-400 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>

        <article className={panelClass}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Account registration</h2>
              <p className={mutedClass}>Login readiness, separate from activation</p>
            </div>
            <KeyRound size={19} className="text-violet-600" aria-hidden="true" />
          </div>
          {roster.length ? (
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-teal-50 p-4">
                <p className="text-xs font-medium text-teal-800">Ready to sign in</p>
                <p className="mt-1 text-2xl font-semibold text-teal-900">{readyAccounts.toLocaleString()}</p>
              </div>
              <div className="rounded-xl bg-amber-50 p-4">
                <p className="text-xs font-medium text-amber-800">Needs follow-up</p>
                <p className="mt-1 text-2xl font-semibold text-amber-900">{registrationPending.toLocaleString()}</p>
              </div>
              <p className="col-span-2 text-xs text-slate-500">
                Readiness requires a verified email, completed password setup, and a matching profile.
              </p>
            </div>
          ) : (
            <div className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
              Registration details will appear when roster records are available.
            </div>
          )}
        </article>
      </section>

      <section aria-label="System and administration activity" className="grid gap-4 lg:grid-cols-2">
        <article className={panelClass}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">AI agent & system health</h2>
              <p className={mutedClass}>Live status from the existing agent health API</p>
            </div>
            <Activity size={19} className="text-teal-700" aria-hidden="true" />
          </div>
          {!agentStatus ? (
            <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
              Checking system health…
            </p>
          ) : agentStatus.agents.length === 0 ? (
            <p className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
              Agent health is currently unavailable. Try again from System Settings.
            </p>
          ) : (
            <>
              <p className="mt-4 text-sm text-slate-700">
                <span className="font-semibold">{availableAgents} / {agentStatus.agents.length}</span> agents available
                <span className="mx-2 text-slate-300">·</span>
                RAG {agentStatus.ragAvailable ? 'available' : 'unavailable'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {agentStatus.agents.map((agent) => (
                  <span
                    key={agent.agent_id}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                      agent.status === 'available'
                        ? 'bg-emerald-50 text-emerald-800'
                        : agent.status === 'degraded'
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-rose-50 text-rose-800'
                    }`}
                  >
                    {agent.agent_id.replaceAll('_', ' ')} · {agent.status}
                  </span>
                ))}
              </div>
            </>
          )}
        </article>

        <article className={panelClass}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Recent administrative activity</h2>
              <p className={mutedClass}>Institution audit feed</p>
            </div>
            <Clock3 size={19} className="text-indigo-600" aria-hidden="true" />
          </div>
          <div className="mt-5 flex min-h-24 items-center gap-3 rounded-xl bg-slate-50 p-4">
            <Clock3 size={18} className="shrink-0 text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-600">
              Recent activity is not available through the current Admin APIs.
            </p>
          </div>
        </article>
      </section>
    </div>
  );
}

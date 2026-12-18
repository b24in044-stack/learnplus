/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ApiStatusProvider } from './context/ApiStatusContext';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { CommandPalette } from './components/layout/CommandPalette';
import { NotificationDrawer } from './components/layout/NotificationDrawer';
import { ForcedPasswordChangePage, LoginPage } from './components/auth/LoginPage';
import { RegistrationPage } from './components/auth/RegistrationPage';

import { Assessment, AssessmentResult, UserRole } from './types';
import type { AdminSection } from './types';
import { useAuthenticatedData } from './hooks/useAuthenticatedData';
import { api } from './services/api';
import { ErrorState } from './components/ui/ErrorState';
import { EmptyState } from './components/ui/EmptyState';
import { BookOpen } from 'lucide-react';

const SettingsModal = lazy(() => import('./components/settings/SettingsModal').then(({ SettingsModal: component }) => ({ default: component })));
const StudentDashboard = lazy(() => import('./components/dashboard/StudentDashboard').then(({ StudentDashboard: component }) => ({ default: component })));
const CourseList = lazy(() => import('./components/courses/CourseList').then(({ CourseList: component }) => ({ default: component })));
const CourseDetail = lazy(() => import('./components/courses/CourseDetail').then(({ CourseDetail: component }) => ({ default: component })));
const AITutorWorkspace = lazy(() => import('./components/tutor/AITutorWorkspace').then(({ AITutorWorkspace: component }) => ({ default: component })));
const StudyMaterials = lazy(() => import('./components/materials/StudyMaterials').then(({ StudyMaterials: component }) => ({ default: component })));
const AssessmentList = lazy(() => import('./components/assessments/AssessmentList').then(({ AssessmentList: component }) => ({ default: component })));
const AssignmentWorkspace = lazy(() => import('./components/assessments/AssignmentWorkspace').then(({ AssignmentWorkspace: component }) => ({ default: component })));
const LearningIntelligence = lazy(() => import('./components/learning-path/LearningIntelligence').then(({ LearningIntelligence: component }) => ({ default: component })));
const QuizRunner = lazy(() => import('./components/assessments/QuizRunner').then(({ QuizRunner: component }) => ({ default: component })));
const QuizResultsView = lazy(() => import('./components/assessments/QuizResultsView').then(({ QuizResultsView: component }) => ({ default: component })));
const LearningAnalytics = lazy(() => import('./components/analytics/LearningAnalytics').then(({ LearningAnalytics: component }) => ({ default: component })));
const FacultyAnalytics = lazy(() => import('./components/analytics/FacultyAnalytics').then(({ FacultyAnalytics: component }) => ({ default: component })));
const PersonalizedLearningPath = lazy(() => import('./components/learning-path/PersonalizedLearningPath').then(({ PersonalizedLearningPath: component }) => ({ default: component })));
const InstructorWorkspace = lazy(() => import('./components/instructor/InstructorWorkspace').then(({ InstructorWorkspace: component }) => ({ default: component })));
const AdminWorkspace = lazy(() => import('./components/admin/AdminWorkspace').then(({ AdminWorkspace: component }) => ({ default: component })));
const StudyPlanner = lazy(() => import('./components/planner/StudyPlanner').then(({ StudyPlanner: component }) => ({ default: component })));
const CodingLab = lazy(() => import('./components/lab/CodingLab').then(({ CodingLab: component }) => ({ default: component })));
const AttendanceWorkspace = lazy(() => import('./components/academic/AttendanceWorkspace').then(({ AttendanceWorkspace: component }) => ({ default: component })));
const FacultyOfficialExams = lazy(() => import('./components/academic/OfficialExams').then(({ FacultyOfficialExams: component }) => ({ default: component })));
const ProjectResearchWorkspace = lazy(() => import('./components/academic/ProjectResearchWorkspace').then(({ ProjectResearchWorkspace: component }) => ({ default: component })));

const routes: Record<UserRole, readonly NavTab[]> = {
  student: ['dashboard', 'courses', 'tutor', 'assessments', 'assignment-generation', 'analytics', 'learning-path', 'planner', 'attendance', 'projects', 'lab', 'settings'],
  instructor: ['instructor', 'courses', 'materials', 'analytics', 'attendance', 'projects', 'settings'],
  admin: ['admin', 'attendance', 'projects'],
};

function authorizedTab(role: UserRole, hash: string): NavTab {
  return routes[role].find(tab => tab === hash) ?? routes[role][0];
}

function MainApp() {
  const {
    role,
    isAuthenticated,
    isRestoringSession,
    isPasswordRecovery,
    user,
    sessionVersion,
    completeRequiredPasswordChange,
  } = useAuth();
  const [currentTab, setCurrentTab] = useState<NavTab>(() => authorizedTab(role, window.location.hash.replace(/^#\/?/, '')));
  const [adminSection, setAdminSection] = useState<AdminSection>('Overview');
  const [facultyReport, setFacultyReport] = useState<{ courseId: string; studentId?: string; section?: string; assignment?: string; exam?: string; from?: string; to?: string }>();
  const [facultyTools, setFacultyTools] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isNotificationDrawerOpen, setIsNotificationDrawerOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const lastAdminTab = useRef<NavTab>('admin');

  // Authentication routing check
  const [isLoginRoute, setIsLoginRoute] = useState<boolean>(() => {
    const hash = window.location.hash;
    return !isAuthenticated || hash.includes('login/');
  });
  const [isRegistrationRoute, setIsRegistrationRoute] = useState<boolean>(() =>
    window.location.hash.replace('#', '').replace(/^\//, '').startsWith('register')
  );

  const [loginRole, setLoginRole] = useState<UserRole>(() => {
    if (window.location.hash.includes('admin')) return 'admin';
    return window.location.hash.includes('faculty') ? 'instructor' : 'student';
  });

  // Global course & assessment state
  const { courses, assessments, isLoading: isLoadingUserData, error: userDataError, retry: retryUserData } = useAuthenticatedData();
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [assignmentLaunch, setAssignmentLaunch] = useState<import('./types/learningAnalysis').AssignmentLaunch>();

  // Active quiz runner state
  const [activeQuiz, setActiveQuiz] = useState<Assessment | null>(null);
  const [quizResult, setQuizResult] = useState<AssessmentResult | null>(null);
  const isPublicDemo = import.meta.env.VITE_PUBLIC_DEMO_MODE === 'true';

  // Navigation query parameter (for AI tutor or course deep-links)
  const [tutorQuery, setTutorQuery] = useState<string>('');

  useEffect(() => {
    setSelectedCourseId(null);
    setActiveQuiz(null);
    setQuizResult(null);
    setIsMobileMenuOpen(false);
  }, [sessionVersion, role, user.id]);

  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const sidebar = document.getElementById('app-mobile-navigation');
    const focusableItems = () => Array.from(
      sidebar?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)') ?? []
    );
    (sidebar?.querySelector<HTMLElement>('nav button:not(:disabled)') ?? focusableItems()[0])?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsMobileMenuOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;

      const items = focusableItems();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      if (window.innerWidth <= 820) {
        document.getElementById('mobile-menu-toggle')?.focus();
      }
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const closeOnDesktopResize = () => {
      if (window.innerWidth > 820) setIsMobileMenuOpen(false);
    };
    window.addEventListener('resize', closeOnDesktopResize);
    return () => window.removeEventListener('resize', closeOnDesktopResize);
  }, []);

  // Sync tab with URL hash for browser back/forward and refresh durability
  useEffect(() => {
    const handleHashChange = () => {
      setIsMobileMenuOpen(false);
      const hash = window.location.hash.replace('#', '').replace(/^\//, '');

      if (hash.startsWith('register') && !isAuthenticated) {
        setIsLoginRoute(true);
        setIsRegistrationRoute(true);
        return;
      }
      setIsRegistrationRoute(false);
      if (hash.startsWith('login/faculty')) {
        setIsLoginRoute(true);
        setLoginRole('instructor');
        return;
      }
      if (hash.startsWith('login/admin')) {
        setIsLoginRoute(true);
        setLoginRole('admin');
        return;
      }
      if (hash.startsWith('login/student') || hash === 'login') {
        setIsLoginRoute(true);
        setLoginRole('student');
        return;
      }

      if (!isAuthenticated) {
        setIsLoginRoute(true);
        return;
      }
      setIsLoginRoute(false);
      if (role === 'admin') {
        setIsNotificationDrawerOpen(hash === 'inbox');
        setIsSettingsOpen(hash === 'settings');
        if (hash === 'inbox' || hash === 'settings') {
          setCurrentTab(lastAdminTab.current);
          return;
        }
      }
      const tab = authorizedTab(role, hash);
      if (role === 'admin') lastAdminTab.current = tab;
      setCurrentTab(tab);
      if (hash !== tab) window.history.replaceState(null, '', '#' + tab);
    };

    handleHashChange();

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [isAuthenticated, role]);

  useEffect(() => {
    if (currentTab !== 'instructor') setFacultyTools(false);
  }, [currentTab]);

  const handleNavigate = (
    tab: NavTab,
    params?: { courseId?: string; assessmentId?: string; topicQuery?: string; assignmentLaunch?: import('./types/learningAnalysis').AssignmentLaunch }
  ) => {
    tab = authorizedTab(role, tab);
    if (tab === 'instructor') setFacultyTools(false);
    if (tab === 'assignment-generation') setAssignmentLaunch(params?.assignmentLaunch);
    if (params?.courseId) {
      setSelectedCourseId(params.courseId);
    }
    if (params?.topicQuery) {
      setTutorQuery(params.topicQuery);
    }
    if (role === 'student' && params?.assessmentId) {
      const targetAsmt = assessments.find((a) => a.id === params.assessmentId);
      if (targetAsmt) {
        setActiveQuiz(targetAsmt);
        setQuizResult(null);
        setCurrentTab('assessments');
        window.location.hash = 'assessments';
        return;
      }
    }

    // Reset quiz active states when navigating elsewhere
    if (tab !== 'assessments') {
      setActiveQuiz(null);
      setQuizResult(null);
    }

    setCurrentTab(tab);
    window.location.hash = tab;
    setIsMobileMenuOpen(false);
  };

  const selectAdminSection = (section: AdminSection) => {
    setAdminSection(section);
    setIsMobileMenuOpen(false);
    setIsNotificationDrawerOpen(false);
    setIsSettingsOpen(false);
    lastAdminTab.current = 'admin';
    setCurrentTab('admin');
    if (window.location.hash !== '#admin') window.location.hash = 'admin';
  };

  const startOfficialTopicPractice = async (courseId: string, topicId: string, topicTitle: string) => {
    if (!courses.some((item) => item.id === courseId)) {
      throw new Error('The course for this verified topic is no longer available.');
    }
    handleNavigate('assignment-generation', {
      assignmentLaunch: { courseId, topicId, difficulty: 'Easy' },
    });
  };

  const openNotifications = () => {
    if (role === 'admin') {
      window.location.hash = 'inbox';
      return;
    }
    setIsNotificationDrawerOpen(true);
  };

  const openSettings = () => {
    if (role === 'admin') {
      window.location.hash = 'settings';
      return;
    }
    setIsSettingsOpen(true);
  };

  const closeAdminOverlay = (overlay: 'inbox' | 'settings') => {
    if (role !== 'admin' || window.location.hash !== `#${overlay}`) return;
    const returnTab = lastAdminTab.current;
    setCurrentTab(returnTab);
    setIsNotificationDrawerOpen(false);
    setIsSettingsOpen(false);
    window.history.replaceState(
      null,
      document.title,
      `${window.location.pathname}${window.location.search}#${returnTab}`
    );
  };

  const getPageTitle = () => {
    switch (currentTab) {
      case 'dashboard':
        return 'Overview Dashboard';
      case 'courses':
        return selectedCourseId ? 'Course Details' : 'Enrolled Courses';
      case 'tutor':
        return 'Academic AI Tutor';
      case 'materials':
        return 'Study Materials';
      case 'assessments':
        return activeQuiz ? 'Assessment in Progress' : quizResult ? 'Assessment Results' : 'Assessments & Quizzes';
      case 'assignment-generation':
        return 'Assignment Generation Agent';
      case 'analytics':
        return role === 'instructor' ? 'Faculty Class Reports' : 'Learning Analytics';
      case 'learning-path':
        return 'Personalized Learning Path';
      case 'lab':
        return 'Coding Practice Lab';
      case 'planner':
        return 'Study Planner & Calendar';
      case 'attendance':
        return 'Attendance';
      case 'projects':
        return 'Projects & Research';
      case 'instructor':
        return 'Faculty Portal & Agent Telemetry';
      case 'admin':
        return adminSection;
      case 'settings':
        return 'Settings & API Configuration';
      default:
        return 'Student Agent AI';
    }
  };

  if (isRestoringSession) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-[#64748B]" role="status">Restoring your session…</div>;
  }

  if (isAuthenticated && user.passwordChangeRequired) {
    return <ForcedPasswordChangePage onSubmit={completeRequiredPasswordChange} />;
  }

  // If user is on a login route or unauthenticated, show the dedicated LoginPage
  if (isRegistrationRoute && import.meta.env.VITE_PILOT_INVITE_ONLY !== 'true' && !isAuthenticated && !isPasswordRecovery) {
    return (
      <RegistrationPage
        initialRole={loginRole}
        onSignIn={(signInRole) => {
          setLoginRole(signInRole);
          window.location.hash = signInRole === 'instructor' ? 'login/faculty' : 'login/student';
        }}
        onSuccess={(registeredRole) => {
          setIsRegistrationRoute(false);
          setIsLoginRoute(false);
          setIsMobileMenuOpen(false);
          const tab = registeredRole === 'admin' ? 'admin' : registeredRole === 'instructor' ? 'instructor' : 'dashboard';
          setCurrentTab(tab);
          window.location.hash = tab;
        }}
      />
    );
  }

  if (isPasswordRecovery || (isLoginRoute && !isRegistrationRoute) || !isAuthenticated) {
    return (
      <LoginPage key={loginRole}
        initialRole={loginRole}
        onRegister={() => { window.location.hash = 'register'; }}
        onSuccess={(authedRole) => {
          setIsLoginRoute(false);
          setIsMobileMenuOpen(false);
          const tab = authedRole === 'admin' ? 'admin' : authedRole === 'instructor' ? 'instructor' : 'dashboard';
          setCurrentTab(tab);
          window.location.hash = tab;
        }}
      />
    );
  }

  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;

  return (
    <div className={`app-shell ${isSidebarCollapsed ? 'sidebar-is-collapsed' : ''}`}>
      {/* Desktop & Mobile Collapsible Sidebar */}
      {isMobileMenuOpen && (
        <button
          type="button"
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => setIsMobileMenuOpen(false)}
          className="mobile-navigation-backdrop"
        />
      )}
      <Sidebar
        currentTab={currentTab}
        adminSection={adminSection}
        onSelectTab={(tab) => handleNavigate(tab)}
        onSelectAdminSection={selectAdminSection}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        onOpenSettings={() => {
          openSettings();
          setIsMobileMenuOpen(false);
        }}
        onOpenNotifications={() => {
          openNotifications();
          setIsMobileMenuOpen(false);
        }}
        isMobileOpen={isMobileMenuOpen}
      />

      {/* Main Content Viewport */}
      <div className="app-workspace">
        <Header
          pageTitle={getPageTitle()}
          isDashboard={currentTab === 'dashboard' || (currentTab === 'admin' && adminSection === 'Overview')}
          courses={courses}
          onNavigate={(tab, params) => handleNavigate(tab, params)}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenNotifications={openNotifications}
          onOpenSettings={openSettings}
          isMobileMenuOpen={isMobileMenuOpen}
          onToggleMobileMenu={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
        />

        <main className="app-main">
        {isPublicDemo && (
          <div className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-medium text-amber-900" role="status">
            DEMO DATA · Synthetic records · Academic data is read-only · Do not enter personal information
          </div>
        )}


          <Suspense fallback={<div className="p-8 text-center text-sm text-[#64748B]" role="status">Loading page…</div>}>
          {currentTab === 'dashboard' && (
            <StudentDashboard
              onNavigate={(tab, params) => handleNavigate(tab, params)}
            />
          )}

          {currentTab === 'courses' && (
            userDataError ? (
              <ErrorState message={userDataError} onRetry={retryUserData} className="mt-12" />
            ) : isLoadingUserData ? (
              <div className="p-8 text-center text-sm text-[#64748B]" role="status">Loading your courses…</div>
            ) : courses.length === 0 ? (
              <EmptyState icon={<BookOpen className="w-5 h-5" />} title="No courses available" description="Your courses will appear here when they are assigned to your account." />
            ) : (
              <>
              {selectedCourse ? (
                <CourseDetail
                  course={selectedCourse}
                  onBack={() => setSelectedCourseId(null)}
                  onNavigate={(tab, params) => handleNavigate(tab, params)}
                />
              ) : (
                <CourseList
                  courses={courses}
                  onSelectCourse={(c) => setSelectedCourseId(c.id)}
                />
              )}
              </>
            )
          )}

          {currentTab === 'tutor' && (
            <AITutorWorkspace
              initialQuery={tutorQuery}
              courses={courses}
              activeCourseId={selectedCourseId}
            />
          )}

          {currentTab === 'materials' && (
            <StudyMaterials
              courses={courses}
            />
          )}

          {currentTab === 'assessments' && (
            userDataError ? (
              <ErrorState message={userDataError} onRetry={retryUserData} className="mt-12" />
            ) : isLoadingUserData ? (
              <div className="p-8 text-center text-sm text-[#64748B]" role="status">Loading your assessments…</div>
            ) : assessments.length === 0 ? (
              <EmptyState icon={<BookOpen className="w-5 h-5" />} title="No assessments available" description="Assessments assigned to your courses will appear here." />
            ) : (
              <>
              {activeQuiz ? (
                <QuizRunner
                  assessment={activeQuiz}
                  onCancel={() => {
                    setActiveQuiz(null);
                    setQuizResult(null);
                  }}
                  onComplete={(res) => {
                    setActiveQuiz(null);
                    setQuizResult(res);
                  }}
                />
              ) : quizResult ? (
                <QuizResultsView
                  result={quizResult}
                  onRetake={() => {
                    const asmt = assessments.find((a) => a.id === quizResult.assessmentId);
                    if (asmt) {
                      setQuizResult(null);
                      setActiveQuiz(asmt);
                    }
                  }}
                  onNavigate={(tab, params) => handleNavigate(tab, params)}
                />
              ) : (
                <AssessmentList
                  courses={courses}
                  onOpenGenerator={() => handleNavigate('assignment-generation')}
                  onStartQuiz={(asmt) => {
                    setQuizResult(null);
                    setActiveQuiz(asmt);
                  }}
                />
              )}
              </>
            )
          )}

          {currentTab === 'assignment-generation' && role === 'student' && (
            <AssignmentWorkspace launch={assignmentLaunch} onLearning={(courseId) => handleNavigate('learning-path', { courseId })} />
          )}

          {currentTab === 'analytics' && (
            role === 'instructor' ? (
              <FacultyAnalytics courses={courses} report={facultyReport ?? { courseId: '' }} />
            ) : (
              <LearningAnalytics
                courses={courses}
                onNavigate={(tab, params) => handleNavigate(tab, params)}
                onPracticeOfficialTopic={startOfficialTopicPractice}
              />
            )
          )}

          {currentTab === 'learning-path' && (
            <>
            {role === 'student' && <LearningIntelligence
              onAssignment={(launch) => handleNavigate('assignment-generation', { assignmentLaunch: launch })}
              onTutor={(courseId, topicQuery) => handleNavigate('tutor', { courseId, topicQuery })}
            />}
            <PersonalizedLearningPath
              courses={courses}
              activeCourseId={selectedCourseId}
              onNavigate={(tab, params) => handleNavigate(tab, params)}
            />
            </>
          )}

          {currentTab === 'planner' && (
            <StudyPlanner
              courses={courses}
              onNavigate={(tab, params) => handleNavigate(tab, params)}
            />
          )}

          {currentTab === 'attendance' && <AttendanceWorkspace courses={courses} />}
          {currentTab === 'projects' && <ProjectResearchWorkspace />}

          {currentTab === 'lab' && (
            <CodingLab
              onNavigate={(tab, params) => handleNavigate(tab, params)}
            />
          )}

          {currentTab === 'instructor' && role === 'instructor' && (
            <>
              <div className="mx-auto flex max-w-7xl justify-end px-4 pt-4 md:px-8">
                <button type="button" className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold" onClick={() => setFacultyTools(!facultyTools)}>
                  {facultyTools ? 'Back to class overview' : 'Manage course work'}
                </button>
              </div>
              {facultyTools ? <>
                <InstructorWorkspace courses={courses} />
                <div className="mx-auto max-w-7xl px-6 pb-6"><FacultyOfficialExams courses={courses} /></div>
              </> : userDataError ? (
                <ErrorState message={userDataError} onRetry={retryUserData} className="mx-auto mt-8 max-w-xl" />
              ) : isLoadingUserData ? (
                <p className="p-8 text-center text-sm text-slate-600" role="status">Loading assigned courses…</p>
              ) : <FacultyAnalytics courses={courses} onReport={(report) => {
                setFacultyReport(report);
                handleNavigate('analytics');
              }} />}
            </>
          )}
          {currentTab === 'admin' && role === 'admin' && (
            <AdminWorkspace
              section={adminSection}
              onOpenSettings={openSettings}
              onNavigateSection={selectAdminSection}
              onOpenAttendance={() => handleNavigate('attendance')}
            />
          )}

          {currentTab === 'settings' && (
            <div className="p-8 max-w-4xl mx-auto space-y-4">
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 shadow-xs space-y-4">
                <h2 className="text-base font-bold text-[#0F172A]">Platform Configuration</h2>
                <p className="text-xs text-[#64748B]">
                  Manage backend connectivity and academic session settings.
                </p>
                <button
                  onClick={() => setIsSettingsOpen(true)}
                  className="px-4 py-2 bg-[#4338CA] text-white rounded-lg text-xs font-semibold hover:bg-[#3730A3] transition-colors cursor-pointer"
                >
                  Configure API & Agent Telemetry
                </button>
              </div>
            </div>
          )}
          </Suspense>
        </main>
      </div>

      {/* Global Overlays & Modals */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onNavigate={(tab, params) => handleNavigate(tab, params)}
        courses={courses}
        assessments={assessments}
        role={role}
      />

      <NotificationDrawer
        isOpen={isNotificationDrawerOpen}
        onClose={() => {
          if (role === 'admin') closeAdminOverlay('inbox');
          else setIsNotificationDrawerOpen(false);
        }}
        onNavigate={(tab) => handleNavigate(tab)}
      />

      {isSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => {
              if (role === 'admin') closeAdminOverlay('settings');
              else setIsSettingsOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function Session() {
  const { user, role, sessionVersion, isAuthenticated } = useAuth();
  return <ApiStatusProvider key={JSON.stringify([user.id, role, sessionVersion, isAuthenticated])}>
    <MainApp />
  </ApiStatusProvider>;
}

export class AppBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main role="alert" className="mx-auto max-w-lg space-y-4 p-6 text-slate-800">
      <h1 className="text-xl font-bold">This page could not load</h1>
      <p>Retry the page or return to your dashboard. Unsaved changes may be lost.</p>
      <button className="rounded-lg bg-indigo-600 px-4 py-2 text-white" onClick={() => window.location.reload()}>Retry</button>
      <button className="ml-3 text-indigo-700" onClick={() => {
        window.history.replaceState(null, '', '#overview');
        window.location.reload();
      }}>Return to dashboard</button>
    </main>;
  }
}

export default function App() {
  return <AppBoundary><AuthProvider><Session /></AuthProvider></AppBoundary>;
}

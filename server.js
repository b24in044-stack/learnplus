import 'dotenv/config';
import { previewPilotRoster } from './server/pilot-roster.js';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authenticateSupabaseToken,
  assertLocalSupabaseUrl,
  getAdminSupabaseClient,
  isSupabaseSchemaUnavailable,
  isSupabaseConfigured,
  provisionSupabaseProfile,
  getSupabaseRequestClient,
  runWithSupabaseRequestClient,
  updateAuthenticatedAccountPassword,
  verifyCurrentAccountPassword,
  writeAuditLog,
} from './server/supabase.js';
import { proxyAgentRequest } from './server/ai-proxy.js';
import {
  createPublicDemoLoginHandler,
  isPublicDemoPrivateChatRead,
  isPublicDemoWriteBlocked,
} from './server/public-demo.js';
import { currentPilotEnrollmentIds, handleApiRequest, publishOfficialSyllabus } from './server/api.js';
import {
  prepareBranchCourseEnrollments,
  prepareCourseStudentEnrollments,
  saveBranchCourseEnrollments,
} from './server/branch-enrollment.js';

assertLocalSupabaseUrl();
if (process.env.NODE_ENV === 'production' && (
    process.env.SUPABASE_URL !== 'https://wusnihjvxcfimalvnavr.supabase.co'
    || process.env.PUBLIC_DEMO_READ_ONLY !== 'true' || process.env.PUBLIC_DEMO_LOGIN_ENABLED !== 'true'
)) throw new Error('This release requires the isolated read-only LearnPlus demo.');

const app = express();
const port = Number(process.env.PORT || 8000);
const frontendBuildPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const DEMO_MODE = process.env.DEMO_MODE === 'true';
const facultyInviteCode = process.env.FACULTY_INVITE_CODE?.trim() || '';
const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0) {
  throw new Error('TRUST_PROXY_HOPS must be a non-negative integer.');
}
app.set('trust proxy', trustedProxyHops);
if (DEMO_MODE && process.env.NODE_ENV === 'production') {
  throw new Error('DEMO_MODE cannot be enabled in production.');
}
if (process.env.NODE_ENV === 'production' && !existsSync(path.join(frontendBuildPath, 'index.html'))) {
  throw new Error('The production frontend build is missing. Run npm run build before starting the server.');
}
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
});

const configuredOrigins = process.env.CORS_ORIGINS
  || 'http://localhost:3000,http://127.0.0.1:3000';
const developmentOrigins = process.env.NODE_ENV === 'production'
  ? []
  : ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3003', 'http://127.0.0.1:3003'];
const allowedOrigins = new Set([...configuredOrigins.split(','), ...developmentOrigins]
  .map((origin) => origin.trim())
  .filter(Boolean));
const apiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { detail: 'Too many requests. Please try again later.' },
});
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { detail: 'Too many authentication attempts. Please try again later.' },
});
const publicDemoLoginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { detail: 'Too many demo sign-in attempts. Please try again later.' },
});
const uploadRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { detail: 'Too many upload attempts. Please try again later.' },
});

app.use('/api/v1', cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }
    callback(null, false);
  },
  credentials: true,
}));
app.use('/api/v1', (req, res, next) => {
  const suppliedId = req.get('x-request-id');
  req.requestId = suppliedId && /^[A-Za-z0-9._-]{1,128}$/.test(suppliedId)
    ? suppliedId
    : randomUUID();
  res.set('X-Request-ID', req.requestId);
  next();
});
app.use('/api/v1', apiRateLimit);
app.use('/api/v1', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.path === '/pilot/access') return res.json({ inviteOnly: true });
  next();
});
app.use(express.json({
  limit: '2mb',
  verify(req, _res, buffer) {
    if (/^\/api\/v1\/agents\/assignments\/[0-9a-f-]+\/(?:draft|submit)$/i.test(req.path)) {
      req.secureAssignmentBody = buffer;
    }
  },
}));
app.use('/api/v1', (req, res, next) => {
  if (!isPublicDemoWriteBlocked(req.method, req.path, process.env.PUBLIC_DEMO_READ_ONLY === 'true')) {
    return next();
  }
  return res.status(403).json({
    detail: 'This public demo is read-only. Shared academic records and administration cannot be changed.',
    code: 'PUBLIC_DEMO_READ_ONLY',
  });
});

const DEMO_USERS = {
  'a.chen@university.edu': {
    role: 'student',
    password: 'AcademicPass2026!',
    user: {
      id: 'usr_student_alex_01',
      name: 'Alex Chen',
      email: 'a.chen@university.edu',
      role: 'student',
      avatarUrl: '/src/assets/images/avatar_student_alex_1791648182699.jpg',
      department: 'Computer Science & Software Engineering',
      studentId: 'CS-2027-8492',
      enrolledSince: 'Fall 2024',
    },
  },
  'elena.rostova@university.edu': {
    role: 'instructor',
    password: 'FacultyPass2026!',
    user: {
      id: 'usr_inst_elena_02',
      name: 'Dr. Elena Rostova',
      email: 'elena.rostova@university.edu',
      role: 'instructor',
      avatarUrl: '/src/assets/images/avatar_professor_elena_1791648194876.jpg',
      department: 'Faculty of Computer Science',
      enrolledSince: 'Fall 2019',
    },
  },
};

const sessions = new Map();

const courseCatalog = [
  {
    id: 'course_cs201',
    code: 'CS 201',
    title: 'Data Structures & Algorithms',
    description: 'Fundamental abstractions, asymptotic runtime analysis, tree structures, balanced search trees, graph traversals, and dynamic programming.',
    instructor: 'Dr. Elena Rostova',
    facultyIds: [DEMO_USERS['elena.rostova@university.edu'].user.id],
    credits: 4,
    progress: 68,
    enrolledStudents: 142,
    topicsCount: 8,
    materialsCount: 6,
    lastStudied: 'Yesterday, 4:20 PM',
    nextTopic: 'AVL Tree Rotations & Balance Invariants',
    topics: [
      { id: 'top_1', courseId: 'course_cs201', title: 'Asymptotic Analysis & Big-O Notation', order: 1, isCompleted: true, masteryScore: 92, prerequisites: [], estimatedMinutes: 45, resourcesCount: 3 },
      { id: 'top_2', courseId: 'course_cs201', title: 'Dynamic Arrays & Linked Lists', order: 2, isCompleted: true, masteryScore: 88, prerequisites: ['top_1'], estimatedMinutes: 60, resourcesCount: 2 },
      { id: 'top_3', courseId: 'course_cs201', title: 'Stacks, Queues, & Deques', order: 3, isCompleted: true, masteryScore: 95, prerequisites: ['top_2'], estimatedMinutes: 50, resourcesCount: 2 },
      { id: 'top_4', courseId: 'course_cs201', title: 'Binary Search Trees & Traversal Orders', order: 4, isCompleted: true, masteryScore: 81, prerequisites: ['top_3'], estimatedMinutes: 65, resourcesCount: 4 },
      { id: 'top_5', courseId: 'course_cs201', title: 'AVL Trees & Self-Balancing Invariants', order: 5, isCompleted: false, masteryScore: 48, prerequisites: ['top_4'], estimatedMinutes: 90, resourcesCount: 3 },
    ],
  },
  {
    id: 'course_cs305',
    code: 'CS 305',
    title: 'Computer Systems & Architecture',
    description: 'Hardware-software interface, virtual memory, cache hierarchy, pipelining, race conditions, POSIX threads, and memory models.',
    instructor: 'Prof. Marcus Vance',
    facultyIds: [],
    credits: 4,
    progress: 44,
    enrolledStudents: 98,
    topicsCount: 6,
    materialsCount: 4,
    lastStudied: '3 days ago',
    nextTopic: 'Direct-Mapped vs Set-Associative Caching',
    topics: [
      { id: 'top_sys1', courseId: 'course_cs305', title: 'Bit Manipulation & Floating Point Representation', order: 1, isCompleted: true, masteryScore: 84, prerequisites: [], estimatedMinutes: 55, resourcesCount: 2 },
      { id: 'top_sys2', courseId: 'course_cs305', title: 'x86-64 Machine-Level Assembly Calling Conventions', order: 2, isCompleted: true, masteryScore: 76, prerequisites: ['top_sys1'], estimatedMinutes: 80, resourcesCount: 3 },
      { id: 'top_sys3', courseId: 'course_cs305', title: 'Cache Memory Hierarchy & Locality of Reference', order: 3, isCompleted: false, masteryScore: 52, prerequisites: ['top_sys2'], estimatedMinutes: 95, resourcesCount: 4 },
    ],
  },
];

const defaultDocuments = [
  {
    id: 'doc_1',
    courseId: 'course_cs201',
    courseCode: 'CS 201',
    title: 'Lecture-06-Self-Balancing-Binary-Trees.pdf',
    fileType: 'pdf',
    fileSize: '3.4 MB',
    pages: 38,
    status: 'UPLOADED',
    uploadedAt: 'Oct 6, 2026',
    chunksCount: 0,
    vectorStatus: 'Demo sample metadata only; storage and document processing are unavailable.',
    ownerId: 'usr_student_alex_01',
  },
];

const assessments = [
  {
    id: 'asmt_avl_01',
    courseId: 'course_cs201',
    courseCode: 'CS 201',
    title: 'AVL Trees Fundamentals',
    topic: 'AVL Balancing',
    difficulty: 'Intermediate',
    questionCount: 3,
    durationMinutes: 15,
    passingScore: 70,
    attemptsCount: 0,
    questions: [
      {
        id: 'q1',
        questionText: 'Which condition defines an AVL tree imbalance?',
        options: ['|hL - hR| >= 1', '|hL - hR| >= 2', 'height(root) <= 10', 'left subtree empty'],
        correctOptionIndex: 1,
        explanation: 'AVL trees require the balance factor to stay within -1, 0, 1. A difference of 2 triggers rebalancing.',
        topicTag: 'AVL Trees',
      },
      {
        id: 'q2',
        questionText: 'Which rotation repairs an LR imbalance?',
        options: ['Single left rotation', 'Single right rotation', 'Double left-right rotation', 'Double right-left rotation'],
        correctOptionIndex: 2,
        explanation: 'An LR imbalance requires a left rotation on the left child followed by a right rotation at the ancestor.',
        topicTag: 'AVL Trees',
      },
      {
        id: 'q3',
        questionText: 'Which balance factors are permitted at every node of an AVL tree?',
        options: ['-2, -1, 0', '-1, 0, 1', '0, 1, 2', 'Any integer'],
        correctOptionIndex: 1,
        explanation: 'AVL nodes must have a balance factor of -1, 0, or 1 to satisfy the height-balance invariant.',
        topicTag: 'AVL Trees',
      },
    ],
  },
];

const chatSessions = [{
  id: 'session_01',
  ownerId: 'usr_student_alex_01',
  title: 'AVL balancing',
  courseId: 'course_cs201',
  courseCode: 'CS 201',
  createdAt: 'Just now',
  updatedAt: 'Just now',
  messageCount: 0,
}];

const chatMessages = {
  session_01: [],
};

const recommendations = [
  { id: 'rec_1', topic: 'AVL rotation proof drills', courseId: 'course_cs201', courseCode: 'CS 201', courseTitle: 'Data Structures & Algorithms', reason: 'Your recent quiz showed uneven balance-factor confidence.', estimatedMinutes: 25, priority: 'high', type: 'practice' },
];

const analytics = {
  averageScore: 86,
  assessmentsCompleted: 4,
  enrolledCoursesCount: 3,
  conceptsMasteredCount: 12,
  totalConceptsCount: 14,
  weeklyActivity: [
    { day: 'Mon', date: '2026-10-05', minutes: 55, eventsCount: 3 },
    { day: 'Tue', date: '2026-10-06', minutes: 90, eventsCount: 4 },
  ],
  scoreProgression: [
    { date: '2026-09-28', score: 83, assessmentTitle: 'Trees Diagnostic' },
    { date: '2026-10-04', score: 89, assessmentTitle: 'Binary Search Tree Quiz' },
  ],
  weakTopics: [],
  conceptMasteryList: [],
};

const learningPath = [
  {
    id: 'lp_1',
    title: 'Review balance factors',
    sequenceNumber: 1,
    status: 'in_progress',
    masteryScore: 48,
    prerequisites: [],
    estimatedMinutes: 30,
    relatedResources: ['Lecture-06-Self-Balancing-Binary-Trees.pdf'],
    whyNextReason: 'Review balance-factor invariants before practicing AVL rotations.',
    practicePrompt: 'Explain how a balance factor identifies an AVL tree imbalance.',
  },
  {
    id: 'lp_2',
    title: 'Practice AVL rotations',
    sequenceNumber: 2,
    status: 'locked',
    prerequisites: ['lp_1'],
    estimatedMinutes: 45,
    relatedResources: [],
    whyNextReason: 'Practice rotations after reviewing balance-factor invariants.',
    practicePrompt: 'Identify the rotation needed for an LR imbalance.',
  },
];

const plannerSessions = [
  { id: 'plan_sess_1', ownerId: 'usr_student_alex_01', courseId: 'course_cs201', courseCode: 'CS 201', title: 'AVL revision sprint', date: '2026-10-14', startTime: '17:00', durationMinutes: 60, completed: false, notes: 'Review LR/RL rotation cases.', type: 'review' },
];
const studyTasks = [
  { id: 'task_1', ownerId: 'usr_student_alex_01', courseId: 'course_cs201', courseCode: 'CS 201', title: 'Quiz 4: AVL Tree Balance & Rotations', dueDate: 'Tomorrow', dueTime: '11:59 PM', type: 'quiz', completed: false, priority: 'high' },
  { id: 'task_2', ownerId: 'usr_student_alex_01', courseId: 'course_cs305', courseCode: 'CS 305', title: 'Review cache locality', dueDate: 'In 3 days', dueTime: '5:00 PM', type: 'review', completed: false, priority: 'medium' },
];

function buildUserPayload(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    passwordChangeRequired: user.passwordChangeRequired === true,
    avatarUrl: user.avatarUrl,
    department: user.department,
    institutionId: user.institutionId || '',
    studentId: user.studentId,
    enrolledSince: user.enrolledSince,
  };
}

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ detail: 'A valid bearer access token is required.' });
  }
  if (DEMO_MODE) {
    const demoUser = sessions.get(token);
    if (!demoUser) return res.status(401).json({ detail: 'The demo session is invalid or has expired.' });
    req.user = demoUser;
    req.isDemoSession = true;
    return next();
  }
  if (isSupabaseConfigured()) {
    void (async () => {
      try {
        const authenticated = await authenticateSupabaseToken(token);
        if (!authenticated) {
          return res.status(403).json({
            detail: 'No trusted application profile exists for this account.',
            code: 'APP_PROFILE_MISSING',
          });
        }
        if (authenticated.user.isApproved === false) {
          return res.status(403).json({
            detail: 'This account is awaiting administrator approval.',
            code: 'ACCOUNT_NOT_APPROVED',
          });
        }
        if (authenticated.user.isActive === false) {
          return res.status(403).json({
            detail: 'This account has been deactivated. Contact your institution administrator.',
            code: 'ACCOUNT_INACTIVE',
          });
        }
        req.user = authenticated.user;
        if (req.user.passwordChangeRequired) {
          const allowedDuringPasswordChange =
            (req.method === 'GET' && req.path === '/api/v1/me')
            || (req.method === 'POST' && req.path === '/api/v1/auth/password-change')
            || (req.method === 'POST' && req.path === '/api/v1/auth/logout');
          if (!allowedDuringPasswordChange) {
            return res.status(403).json({
              detail: 'Change your temporary password before accessing the application.',
              code: 'PASSWORD_CHANGE_REQUIRED',
            });
          }
        }
        const pilotMode = process.env.PILOT_INVITE_ONLY === 'true';
        if (pilotMode && !UUID_PATTERN.test(process.env.PILOT_INSTITUTION_ID || '')) {
          return res.status(503).json({ detail: 'The pilot institution must be configured.' });
        }
        if (pilotMode && req.user.role !== 'admin') {
          const verifiedEmail = authenticated.verifiedEmail?.trim().toLowerCase();
          if (req.user.institutionId !== process.env.PILOT_INSTITUTION_ID
            || !/^[^@\s]+@kitsw[.]ac[.]in$/.test(verifiedEmail || '')
            || req.user.isApproved !== true || req.user.isActive !== true) {
            return res.status(403).json({ detail: 'This account has no approved pilot admission.' });
          }
          const { data: admission, error } = await getAdminSupabaseClient()
            .from('pilot_roster').select('id').eq('auth_user_id', req.user.id)
            .eq('institution_id', req.user.institutionId)
            .eq('account_role', req.user.role === 'instructor' ? 'faculty' : 'student')
            .eq('email', verifiedEmail).maybeSingle();
          if (error) throw error;
          if (!admission) return res.status(403).json({ detail: 'This account has no approved pilot admission.' });
        }
        if (req.user.role === 'admin') {
          const institutionContext = await getInstitutionSetupContext(req.user.id);
          req.user = await activateSingleAdminInstitution(req.user, institutionContext);
        }
        req.authSource = 'supabase';
        return runWithSupabaseRequestClient(authenticated.client, next);
      } catch (error) {
        const status = Number(error?.status);
        const code = typeof error?.code === 'string' ? error.code : 'auth_error';
        console.error('Supabase authentication request failed:', code);
        if (status >= 500 || !status) {
          return res.status(503).json({ detail: 'Supabase authentication is temporarily unavailable.' });
        }
        if (status === 403 || status === 409) {
          return res.status(status).json({ detail: error.message });
        }
        return res.status(401).json({ detail: 'The Supabase access token is invalid or expired.' });
      }
    })().catch((error) => {
      console.error('Supabase authentication request failed:', error?.code || 'auth_error');
      if (!res.headersSent) res.status(503).json({ detail: 'Supabase authentication is temporarily unavailable.' });
    });
    return;
  }
  return res.status(503).json({ detail: 'Supabase Authentication is not configured on this server.' });
}

function requireRole(role) {
  return (req, res, next) => {
    if (req.user.role !== role) {
      return res.status(403).json({ detail: 'You do not have permission to perform this action.' });
    }
    next();
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getInstitutionSetupContext(userId) {
  const client = getAdminSupabaseClient();
  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('id,role,institution_id')
    .eq('id', userId)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || profile.role !== 'admin') return { profile: null, institutions: [] };

  const results = await Promise.all([
    client.from('institutions').select('id,name,code,created_by').eq('created_by', userId),
    client.from('institution_admins').select('institution_id').eq('profile_id', userId),
  ]);
  for (const result of results) {
    if (result.error) throw result.error;
  }
  const created = results[0].data || [];
  const administeredIds = results[1].data?.map((row) => row.institution_id) || [];
  const institutions = [...created];
  if (administeredIds.length) {
    const { data, error } = await client
      .from('institutions')
      .select('id,name,code,created_by')
      .in('id', administeredIds);
    if (error) throw error;
    for (const institution of data || []) {
      if (!institutions.some((item) => item.id === institution.id)) institutions.push(institution);
    }
  }
  return { profile, institutions };
}

function requireInstitutionSetupAccess(context, institutionId) {
  return context.institutions.some((institution) => institution.id === institutionId);
}

function resolveAdminInstitutionId(context, preferredInstitutionId) {
  if (preferredInstitutionId) {
    if (!requireInstitutionSetupAccess(context, preferredInstitutionId)) {
      throw Object.assign(new Error('This administrator is not authorized to manage that institution.'), { status: 403 });
    }
    return preferredInstitutionId;
  }
  if (context.institutions.length === 1) return context.institutions[0].id;
  if (context.institutions.length > 1) {
    throw Object.assign(new Error('This administrator manages multiple institutions; contact the platform owner to set the active institution.'), { status: 409 });
  }
  return null;
}

async function activateSingleAdminInstitution(user, context) {
  const institutionId = resolveAdminInstitutionId(context, user.institutionId);
  if (!institutionId) return user;
  if (!context.profile.institution_id) {
    const client = getAdminSupabaseClient();
    const { error: grantError } = await client.from('institution_admins').upsert({
      institution_id: institutionId,
      profile_id: user.id,
      granted_by: user.id,
    }, { onConflict: 'institution_id,profile_id' });
    if (grantError) throw grantError;
    const { data, error } = await client.from('profiles')
      .update({ institution_id: institutionId })
      .eq('id', user.id)
      .is('institution_id', null)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      const { data: current, error: currentError } = await client.from('profiles')
        .select('institution_id').eq('id', user.id).maybeSingle();
      if (currentError) throw currentError;
      if (current?.institution_id !== institutionId) {
        throw Object.assign(new Error('The administrator institution assignment changed. Refresh and retry.'), { status: 409 });
      }
    }
    await writeAuditLog({
      institutionId,
      actorId: user.id,
      action: 'administrator_assigned_to_owned_institution',
      entityType: 'profile',
      entityId: user.id,
      details: {},
    });
  }
  return { ...user, institutionId };
}

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

app.get('/api/v1/health', asyncRoute(async (_req, res) => {
  let supabaseConnected = false;
  let supabaseErrorCode;
  if (isSupabaseConfigured()) {
    const { error } = await getAdminSupabaseClient().from('profiles').select('id').limit(1);
    supabaseConnected = !error;
    supabaseErrorCode = error?.code;
  }
  res.status(isSupabaseConfigured() && supabaseConnected ? 200 : 503).json({
    status: isSupabaseConfigured() && supabaseConnected ? 'ok' : 'degraded',
    service: 'student-agent-ai',
    demo_mode: DEMO_MODE,
    supabase_configured: isSupabaseConfigured(),
    supabase_connected: supabaseConnected,
    ...(supabaseErrorCode ? { supabase_error_code: supabaseErrorCode } : {}),
    timestamp: new Date().toISOString(),
  });
}));

app.post('/api/v1/auth/login', authRateLimit, (req, res) => {
  const { email, password, role } = req.body || {};

  if (!DEMO_MODE) {
    return res.status(410).json({ detail: 'Use Supabase Authentication from the frontend; server-side password login is disabled.' });
  }
  if (!email || !password || !role) {
    return res.status(400).json({ detail: 'Email, password, and role are required.' });
  }

  const known = DEMO_USERS[String(email).trim().toLowerCase()];
  if (!known || known.role !== role || known.password !== password) {
    return res.status(401).json({ detail: 'Invalid academic credentials for the selected portal.' });
  }

  const token = randomUUID();
  sessions.set(token, { ...known.user, token });
  return res.json({ token, user: buildUserPayload(known.user) });
});

app.post(
  '/api/v1/auth/demo-login',
  publicDemoLoginRateLimit,
  asyncRoute(createPublicDemoLoginHandler({ getAdminSupabaseClient })),
);

function validFacultyInvite(candidate) {
  if (!facultyInviteCode || typeof candidate !== 'string' || candidate.length > 256) return false;
  const expected = Buffer.from(facultyInviteCode);
  const received = Buffer.from(candidate);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

app.post('/api/v1/auth/faculty-invite/validate', authRateLimit, (req, res) => {
  if (process.env.PILOT_INVITE_ONLY === 'true') {
    return res.status(410).json({ detail: 'Faculty accounts are provisioned by the institution administrator.' });
  }
  if (!facultyInviteCode) {
    return res.status(503).json({ detail: 'Faculty invitations are not configured on this server.' });
  }
  if (!validFacultyInvite(req.body?.inviteCode)) {
    return res.status(403).json({ detail: 'The faculty invite code is invalid.' });
  }
  return res.json({ valid: true });
});

app.post('/api/v1/auth/provision', authRateLimit, asyncRoute(async (req, res) => {
  if (process.env.PILOT_INVITE_ONLY === 'true') {
    return res.status(403).json({ detail: 'Public account provisioning is disabled. Contact your institution administrator.' });
  }
  const authorization = req.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) return res.status(401).json({ detail: 'A bearer access token is required.' });
  const fullName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
  if (!fullName || fullName.length > 120) {
    return res.status(400).json({ detail: 'A name between 1 and 120 characters is required.' });
  }
  const requestedRole = req.body?.role ?? 'student';
  if (!['student', 'instructor'].includes(requestedRole)) {
    return res.status(400).json({ detail: 'Unsupported account role.' });
  }

  if (isSupabaseConfigured()) {
    try {
      const authenticated = await authenticateSupabaseToken(token);
      if (!authenticated) {
        return res.status(503).json({ detail: 'The Supabase profile trigger has not provisioned this account yet.' });
      }
      if (requestedRole === 'student' && authenticated.user.role !== 'student') {
        return res.status(403).json({ detail: 'Public registration is limited to student accounts.' });
      }
      if (requestedRole === 'instructor') {
        if (authenticated.user.role === 'instructor') {
          return res.status(200).json(buildUserPayload(authenticated.user));
        }
        if (authenticated.requestedRole !== 'faculty') {
          return res.status(403).json({ detail: 'This account did not request faculty access.' });
        }
        if (!validFacultyInvite(req.body?.facultyInviteCode)) {
          return res.status(403).json({
            detail: 'A valid faculty invite code is required to enable faculty access.',
            code: 'FACULTY_INVITE_REQUIRED',
          });
        }
        await provisionSupabaseProfile(authenticated.user.id, 'faculty');
        return res.status(200).json(buildUserPayload({
          ...authenticated.user,
          role: 'instructor',
          name: fullName,
        }));
      }
      return res.status(201).json(buildUserPayload(authenticated.user));
    } catch (error) {
      console.error('Supabase profile provisioning check failed:', error?.code || 'profile_error');
      if (Number(error?.status) === 403) {
        return res.status(403).json({ detail: error.message, code: error.code });
      }
      return res.status(503).json({ detail: 'The Supabase profile could not be loaded.' });
    }
  }

  return res.status(503).json({ detail: 'Supabase Authentication is not configured on this server.' });
}));

app.get('/api/v1/me', requireAuth, (req, res) => {
  res.json(buildUserPayload(req.user));
});

app.post('/api/v1/auth/password-change', authRateLimit, requireAuth, asyncRoute(async (req, res) => {
  if (!req.user.passwordChangeRequired) {
    return res.status(409).json({ detail: 'A required password change is not pending.' });
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 12 || password.length > 128 || !/[a-z]/.test(password)
    || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return res.status(400).json({
      detail: 'Use at least 12 characters with uppercase, lowercase, a number and a symbol.',
    });
  }
  const accessToken = req.get('authorization').slice('Bearer '.length);
  const changedUser = await updateAuthenticatedAccountPassword(accessToken, password);
  if (changedUser.id !== req.user.id) {
    return res.status(502).json({ detail: 'Password change was not confirmed by the authentication service.' });
  }
  const { error: profileError } = await getAdminSupabaseClient()
    .from('profiles').update({ password_change_required: false }).eq('id', req.user.id);
  if (profileError) throw profileError;
  return res.json({ success: true });
}));

app.get('/api/v1/me/notifications', requireAuth, asyncRoute(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const { data, error } = await getSupabaseRequestClient()
    .from('notifications')
    .select('id,type,title,body,entity_type,entity_id,read_at,created_at')
    .eq('recipient_id', req.user.id)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return res.json(data || []);
}));

app.patch('/api/v1/me/notifications/:notificationId', requireAuth, asyncRoute(async (req, res) => {
  if (!UUID_PATTERN.test(req.params.notificationId)) {
    return res.status(400).json({ detail: 'A valid notification is required.' });
  }
  const { data, error } = await getSupabaseRequestClient()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', req.params.notificationId)
    .eq('recipient_id', req.user.id)
    .select('id,read_at')
    .maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ detail: 'Notification not found.' });
  return res.json(data);
}));

app.post('/api/v1/me/notifications/read-all', requireAuth, asyncRoute(async (req, res) => {
  const { error } = await getSupabaseRequestClient()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('recipient_id', req.user.id)
    .is('read_at', null);
  if (error) throw error;
  return res.json({ success: true });
}));

app.get('/api/v1/pilot/access', (_req, res) => {
  res.json({ inviteOnly: process.env.PILOT_INVITE_ONLY === 'true' });
});

app.post('/api/v1/pilot/activate', asyncRoute(async (req, res) => {
  if (process.env.PILOT_INVITE_ONLY === 'true') {
    return res.status(410).json({ detail: 'Email-based pilot activation is disabled; contact your institution administrator.' });
  }
  const institution = process.env.PILOT_INSTITUTION_ID;
  if (DEMO_MODE || process.env.PILOT_INVITE_ONLY !== 'true' || !UUID_PATTERN.test(institution || '')) {
    return res.status(404).json({ detail: 'Pilot activation is unavailable.' });
  }
  const bearer = req.get('authorization')?.match(/^Bearer ([^ ]+)$/i);
  if (!bearer) return res.status(401).json({ detail: 'Sign in to activate your roster account.' });
  let identity;
  try {
    identity = await authenticateSupabaseToken(bearer[1]);
  } catch (error) {
    if (Number(error?.status) >= 400 && Number(error?.status) < 500) {
      return res.status(403).json({ detail: 'A verified college session is required.' });
    }
    throw error;
  }
  const email = identity?.verifiedEmail?.trim().toLowerCase() || '';
  if (!identity || identity.user.role === 'admin' || !identity.user.isActive
    || !/^[^@\s]+@kitsw[.]ac[.]in$/.test(email)) {
    return res.status(403).json({ detail: 'This account is not eligible for pilot activation.' });
  }
  const client = getAdminSupabaseClient();
  const { data: entry, error } = await client.from('pilot_roster')
    .select('id,auth_user_id,staged_by').eq('institution_id', institution).eq('email', email).maybeSingle();
  if (error) throw error;
  if (!entry || (entry.auth_user_id && entry.auth_user_id !== identity.user.id)) {
    return res.status(403).json({ detail: 'This account is not eligible for pilot activation.' });
  }
  const { error: admissionError } = await client.rpc('admit_pilot_user', {
    target_institution: institution, roster_id: entry.id, actor: entry.staged_by,
  });
  if (['42501', '55000', '23505', 'P0002'].includes(admissionError?.code)) {
    return res.status(409).json({ detail: 'The invitation or roster assignment needs administrator review.' });
  }
  if (admissionError) throw admissionError;
  return res.json({ activated: true });
}));

async function pilotAdminClient(req, res) {
  const { institutionId } = req.params;
  if (!UUID_PATTERN.test(institutionId)) {
    res.status(400).json({ detail: 'A valid institution is required.' });
    return null;
  }
  if (process.env.PILOT_INVITE_ONLY === 'true' && institutionId !== process.env.PILOT_INSTITUTION_ID) {
    res.status(403).json({ detail: 'You cannot manage this institution.' });
    return null;
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    res.status(403).json({ detail: 'You cannot manage this institution.' });
    return null;
  }
  return getAdminSupabaseClient();
}

async function findAuthUsersByEmail(client, institution, actor, emails) {
  if (!emails.length) return new Map();
  const { data, error } = await client.rpc('pilot_auth_accounts_by_email', {
    target_institution: institution,
    actor,
    target_emails: emails.map((email) => email.trim().toLowerCase()),
  });
  if (error) throw error;
  const matches = new Map();
  for (const user of data || []) {
    const email = user.email?.trim().toLowerCase();
    if (email) matches.set(email, [...(matches.get(email) || []), user]);
  }
  return matches;
}

function isProfileEligibleForRoster(profile, entry, institution, scope) {
  return profile
    && profile.role === entry.account_role
    && (!profile.institution_id || profile.institution_id === institution)
    && (!profile.department_id || profile.department_id === scope.department_id)
    && (!profile.branch_id || profile.branch_id === scope.branch_id)
    && (entry.account_role !== 'student' || !profile.roll_number
      || profile.roll_number.trim().toLowerCase() === entry.institutional_id?.trim().toLowerCase())
    && (entry.account_role !== 'faculty' || !entry.institutional_id || !profile.employee_id
      || profile.employee_id.trim().toLowerCase() === entry.institutional_id?.trim().toLowerCase())
    && profile.password_change_required !== true;
}

function createTemporaryPassword() {
  return `${randomBytes(32).toString('base64url')}Aa1!`;
}

function createPilotPreviewToken(rows, scope) {
  const snapshot = {
    scope: scope.updated_at,
    rows: rows.map((row) => ({
      roster: [
        row.entry.id,
        row.entry.email,
        row.entry.full_name,
        row.entry.account_role,
        row.entry.institutional_id,
        row.entry.auth_user_id,
        row.entry.course_ids,
      ],
      profile: row.profile && [
        row.profile.id,
        row.profile.email,
        row.profile.role,
        row.profile.institution_id,
        row.profile.department_id,
        row.profile.branch_id,
        row.profile.is_active,
        row.profile.is_approved,
        row.profile.roll_number,
        row.profile.employee_id,
        row.profile.password_change_required,
        row.profile.roster_identity_status,
      ],
      auth: row.authUser && [
        row.authUser.id,
        row.authUser.email,
        row.authUser.email_confirmed_at,
        row.authUser.banned_until,
        row.authUser.has_password,
      ],
      courses: row.courseIds,
      courseDisplay: row.courses,
      existingEnrollments: row.existingCourseIds,
      newEnrollments: row.new_enrollments,
      issues: row.issues,
    })),
  };
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

function matchesPilotPreviewToken(candidate, actual) {
  if (typeof candidate !== 'string' || !/^[0-9a-f]{64}$/i.test(candidate)) return false;
  const provided = Buffer.from(candidate, 'hex');
  const current = Buffer.from(actual, 'hex');
  return provided.length === current.length && timingSafeEqual(provided, current);
}

async function previewPilotAccounts(client, institution, actor, rosterIds) {
  const [scopeResult, rosterResult, linksResult] = await Promise.all([
    client.from('pilot_classes').select('*').eq('institution_id', institution).maybeSingle(),
    client.from('pilot_roster').select('id,email,full_name,institutional_id,account_role,auth_user_id,course_ids')
      .eq('institution_id', institution).in('id', rosterIds),
    client.from('pilot_class_courses').select('course_id').eq('institution_id', institution),
  ]);
  for (const result of [scopeResult, rosterResult, linksResult]) if (result.error) throw result.error;
  if (!scopeResult.data) return { error: 'Save the pilot class before provisioning accounts.' };
  if (rosterResult.data.length !== rosterIds.length) return { error: 'One or more selected roster entries are unavailable.' };

  const emails = [...new Set(rosterResult.data.map((entry) => entry.email))];
  const linkedIds = rosterResult.data.map((entry) => entry.auth_user_id).filter(Boolean);
  const courseIds = linksResult.data.map((link) => link.course_id);
  const [linkedProfilesResult, matchingProfilesResult, coursesResult] = await Promise.all([
    linkedIds.length
      ? client.from('profiles').select('id,email,role,institution_id,department_id,branch_id,is_active,is_approved,roll_number,employee_id,password_change_required,roster_identity_status').in('id', linkedIds)
      : { data: [], error: null },
    emails.length
      ? client.from('profiles').select('id,email,role,institution_id,department_id,branch_id,is_active,is_approved,roll_number,employee_id,password_change_required,roster_identity_status').in('email', emails)
      : { data: [], error: null },
    courseIds.length
      ? client.from('courses').select('id,code,title').eq('institution_id', institution).eq('branch_id', scopeResult.data.branch_id)
        .eq('status', 'active').in('id', courseIds)
      : { data: [], error: null },
  ]);
  for (const result of [linkedProfilesResult, matchingProfilesResult, coursesResult]) if (result.error) throw result.error;
  const profileById = new Map([...linkedProfilesResult.data, ...matchingProfilesResult.data]
    .map((profile) => [profile.id, profile]));
  const profilesByEmail = new Map();
  for (const profile of profileById.values()) {
    const email = profile.email.trim().toLowerCase();
    profilesByEmail.set(email, [...(profilesByEmail.get(email) || []), profile]);
  }
  const authUsersByEmail = await findAuthUsersByEmail(client, institution, actor, emails);
  const authUserIds = [...new Set([
    ...profileById.keys(),
    ...[...authUsersByEmail.values()].flatMap((users) => users.map((user) => user.id)),
  ])];
  const [otherRosterLinksResult, enrollmentsResult] = await Promise.all([
    authUserIds.length
      ? client.from('pilot_roster').select('id,auth_user_id').eq('institution_id', institution).in('auth_user_id', authUserIds)
      : { data: [], error: null },
    authUserIds.length && courseIds.length
      ? client.from('enrollments').select('student_id,course_id')
        .in('student_id', authUserIds).in('course_id', courseIds)
      : { data: [], error: null },
  ]);
  for (const result of [otherRosterLinksResult, enrollmentsResult]) if (result.error) throw result.error;
  const existingEnrollments = new Set(enrollmentsResult.data.map((row) => `${row.student_id}:${row.course_id}`));
  const rosterLinks = otherRosterLinksResult.data;
  const coursesById = new Map(coursesResult.data.map((course) => [course.id, course]));
  const rows = rosterResult.data.map((entry) => {
    const matchingProfiles = profilesByEmail.get(entry.email) || [];
    const linkedProfile = entry.auth_user_id ? profileById.get(entry.auth_user_id) : null;
    const profile = linkedProfile || matchingProfiles[0] || null;
    const matchingAuthUsers = authUsersByEmail.get(entry.email) || [];
    const authUser = matchingAuthUsers.length === 1 ? matchingAuthUsers[0] : null;
    const issues = [];
    if (!/^[^@\s]+@kitsw[.]ac[.]in$/i.test(entry.email)) {
      issues.push('Roster email is outside the approved KITS Warangal domain.');
    }
    if (matchingProfiles.length > 1) issues.push('Multiple profiles use this roster email; reconcile manually.');
    if (matchingAuthUsers.length > 1) issues.push('Multiple Auth accounts use this roster email; reconcile manually.');
    if (authUser && (!profile || profile.id !== authUser.id)) issues.push('Auth account/profile mismatch; reconcile manually.');
    if (profile && !authUser) issues.push('Profile has no active Auth account; reconcile manually.');
    if (!authUser) issues.push('No existing authentication account is registered for this roster email.');
    else if (!authUser.email_confirmed_at) issues.push('Email verification is not complete.');
    else if (!authUser.has_password) issues.push('Password setup is not complete.');
    if (entry.auth_user_id && (!profile || profile.id !== entry.auth_user_id)) {
      issues.push('Roster is linked to a different or unavailable account.');
    }
    if (profile && !isProfileEligibleForRoster(profile, entry, institution, scopeResult.data)) {
      issues.push('Existing account profile conflicts with the approved roster.');
    }
    if (authUser?.banned_until && new Date(authUser.banned_until).getTime() > Date.now()) {
      issues.push('Auth account is suspended; reconcile manually.');
    }
    if (profile?.password_change_required) issues.push('Complete the required password change before activation.');
    if (profile && rosterLinks.some((link) => link.auth_user_id === profile.id && link.id !== entry.id)) {
      issues.push('Auth account is linked to another roster entry.');
    }
    if (coursesResult.data.length !== courseIds.length
      || (entry.account_role === 'faculty' && entry.course_ids.some((id) => !coursesById.has(id)))) {
      issues.push('One or more assigned pilot courses are unavailable.');
    }
    const targetCourses = entry.account_role === 'student'
      ? coursesResult.data
      : entry.course_ids.map((id) => coursesById.get(id)).filter(Boolean);
    const existingCourseIds = profile && entry.account_role === 'student'
      ? targetCourses.filter((course) => existingEnrollments.has(`${profile.id}:${course.id}`)).map((course) => course.id)
      : [];
    const newEnrollments = entry.account_role === 'student'
      ? targetCourses.length - existingCourseIds.length
      : 0;
    return {
      roster_id: entry.id,
      email: entry.email,
      full_name: entry.full_name,
      account_role: entry.account_role,
      existing_account: Boolean(profile || authUser),
      courses: targetCourses.map((course) => `${course.code} / ${course.title}`),
      new_enrollments: newEnrollments,
      issues,
      profile,
      authUser,
      entry,
      courseIds: targetCourses.map((course) => course.id),
      existingCourseIds,
    };
  });
  rows.sort((left, right) => left.roster_id.localeCompare(right.roster_id));
  return {
    rows,
    valid: rows.every((row) => row.issues.length === 0),
    existing_accounts: rows.filter((row) => row.existing_account).length,
    expected_new_enrollments: rows.reduce((total, row) => total + row.new_enrollments, 0),
    confirmation_token: createPilotPreviewToken(rows, scopeResult.data),
  };
}

const pilotBulkOperations = new Set([
  'activate_students',
  'activate_faculty',
  'activate_selected',
  'enroll_students',
  'assign_faculty_courses',
]);

function createPilotBulkToken(operation, rosterIds, snapshot) {
  return createHash('sha256').update(JSON.stringify({
    operation,
    rosterIds: rosterIds ? [...rosterIds].sort() : null,
    snapshot,
  })).digest('hex');
}

async function getPilotBulkPreview(client, institution, actor, operation, rosterIds) {
  const { data, error } = await client.rpc('preview_pilot_bulk_operation', {
    target_institution: institution,
    actor,
    operation,
    target_roster_ids: rosterIds || null,
  });
  if (error) throw error;
  return {
    ...data,
    confirmation_token: createPilotBulkToken(operation, rosterIds, data),
  };
}

app.get('/api/v1/admin/institutions/:institutionId/pilot', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const client = await pilotAdminClient(req, res);
  if (!client) return;
  const institution = req.params.institutionId;
  const [scope, roster, courseLinks] = await Promise.all([
    client.from('pilot_classes').select('*').eq('institution_id', institution).maybeSingle(),
    client.from('pilot_roster').select('id,email,full_name,institutional_id,account_role,auth_user_id,course_ids')
      .eq('institution_id', institution).order('account_role').order('institutional_id').order('id'),
    client.from('pilot_class_courses').select('course_id').eq('institution_id', institution),
  ]);
  for (const result of [scope, roster, courseLinks]) if (result.error) throw result.error;
  const accountIds = roster.data.map((entry) => entry.auth_user_id).filter(Boolean);
  const rosterEmails = [...new Set(roster.data.map((entry) => entry.email))];
  const courseIds = courseLinks.data.map((entry) => entry.course_id);
  const [linkedProfiles, matchingProfiles, courses, enrollments] = await Promise.all([
    accountIds.length
      ? client.from('profiles').select('id,email,role,institution_id,department_id,branch_id,employee_id,roll_number,is_active,is_approved,password_change_required,roster_identity_status').in('id', accountIds)
      : { data: [], error: null },
    rosterEmails.length
      ? client.from('profiles').select('id,email,role,institution_id,department_id,branch_id,employee_id,roll_number,is_active,is_approved,password_change_required,roster_identity_status').in('email', rosterEmails)
      : { data: [], error: null },
    courseIds.length
      ? client.from('courses').select('id,code,title,instructor_id').eq('institution_id', institution).eq('status', 'active').in('id', courseIds).order('code')
      : { data: [], error: null },
    accountIds.length && courseIds.length
      ? client.from('enrollments').select('student_id,course_id').eq('status', 'active')
        .in('student_id', accountIds).in('course_id', courseIds)
      : { data: [], error: null },
  ]);
  for (const result of [linkedProfiles, matchingProfiles, courses, enrollments]) if (result.error) throw result.error;
  const allProfiles = [...new Map([...linkedProfiles.data, ...matchingProfiles.data]
    .map((profile) => [profile.id, profile])).values()];
  const profileById = new Map(allProfiles.map((profile) => [profile.id, profile]));
  const profileByEmail = new Map(allProfiles.map((profile) => [profile.email.trim().toLowerCase(), profile]));
  const profileEmailCounts = new Map();
  for (const profile of allProfiles) {
    const email = profile.email.trim().toLowerCase();
    profileEmailCounts.set(email, (profileEmailCounts.get(email) || 0) + 1);
  }
  const authUsersByEmail = await findAuthUsersByEmail(client, institution, req.user.id, rosterEmails);
  const studentsByCourse = new Map(courses.data.map((course) => [course.id, new Set()]));
  for (const row of enrollments.data) studentsByCourse.get(row.course_id)?.add(row.student_id);
  return res.json({
    scope: scope.data,
    courses: courses.data.map((course) => ({ ...course, active_enrollments: studentsByCourse.get(course.id).size })),
    roster: roster.data.map((entry) => {
      const profile = entry.auth_user_id
        ? profileById.get(entry.auth_user_id)
        : profileByEmail.get(entry.email);
      const matchingAuthUsers = authUsersByEmail.get(entry.email.trim().toLowerCase()) || [];
      const authUser = matchingAuthUsers.length === 1 ? matchingAuthUsers[0] : null;
      const linked = Boolean(entry.auth_user_id && profile?.id === entry.auth_user_id);
      const compatible = profile && profileEmailCounts.get(entry.email) === 1
        && profile.email.trim().toLowerCase() === entry.email
        && profile.role === entry.account_role
        && (!profile.institution_id || profile.institution_id === institution)
        && (!profile.department_id || profile.department_id === scope.data?.department_id)
        && (!profile.branch_id || profile.branch_id === scope.data?.branch_id)
        && (entry.account_role !== 'student' || !profile.roll_number
          || profile.roll_number.trim().toLowerCase() === entry.institutional_id?.trim().toLowerCase())
        && (entry.account_role !== 'faculty' || !entry.institutional_id || !profile.employee_id
          || profile.employee_id.trim().toLowerCase() === entry.institutional_id.trim().toLowerCase());
      const registrationStatus = matchingAuthUsers.length > 1 ? 'multiple_auth_accounts'
        : !authUser
        ? entry.auth_user_id ? 'auth_account_mismatch' : 'not_registered'
        : !authUser.email_confirmed_at ? 'email_unverified'
          : !authUser.has_password ? 'password_not_set'
            : authUser.banned_until && new Date(authUser.banned_until).getTime() > Date.now() ? 'suspended'
            : !profile ? 'profile_missing'
              : !compatible ? 'profile_conflict'
                : profile.password_change_required ? 'password_change_required' : 'ready';
      const assigned = courses.data.filter((course) => entry.account_role === 'student' || entry.course_ids.includes(course.id));
      return {
        ...entry,
        account_id: profile?.id || entry.auth_user_id,
        account_linked: linked,
        registration_status: registrationStatus,
        is_active: profile?.is_active === true,
        is_approved: profile?.is_approved === true,
        roster_identity_status: profile?.roster_identity_status || 'unverified',
        employee_id: entry.account_role === 'faculty' ? profile?.employee_id || null : null,
        status: !profile ? (authUser || entry.auth_user_id ? 'conflict' : 'not_created')
          : !compatible ? 'conflict'
            : !linked ? 'existing_unlinked'
            : profile.is_active === false ? 'disabled'
              : !profile.is_approved ? 'pending_approval' : 'active',
        courses: assigned.map((course) => ({ id: course.id, code: course.code, title: course.title,
          active: !!entry.auth_user_id && (entry.account_role === 'student'
            ? studentsByCourse.get(course.id).has(entry.auth_user_id) : course.instructor_id === entry.auth_user_id) })),
      };
    }),
  });
}));

app.post('/api/v1/admin/institutions/:institutionId/pilot/courses/:courseId/official-syllabus',
  requireAuth, requireRole('admin'), uploadRateLimit, upload.single('file'), asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const { institutionId, courseId } = req.params;
    if (!UUID_PATTERN.test(courseId)) return res.status(400).json({ detail: 'A valid course is required.' });
    const { data: linked, error: linkError } = await client.from('pilot_class_courses').select('course_id')
      .eq('institution_id', institutionId).eq('course_id', courseId).maybeSingle();
    if (linkError) throw linkError;
    if (!linked) return res.status(404).json({ detail: 'Pilot course not found.' });
    const { data: course, error } = await client.from('courses').select('id,code,subject_id')
      .eq('id', courseId).eq('institution_id', institutionId).eq('status', 'active').maybeSingle();
    if (error) throw error;
    if (!course) return res.status(404).json({ detail: 'Pilot course not found.' });
    const result = await publishOfficialSyllabus(req.user, { ...course, subjectId: course.subject_id }, req.file, req.body.description);
    return res.status(result.alreadyPublished ? 200 : 201).json(result);
  }));

app.put('/api/v1/admin/institutions/:institutionId/pilot', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const client = await pilotAdminClient(req, res);
  if (!client) return;
  const institution = req.params.institutionId;
  const { department_id, branch_id } = req.body || {};
  const fields = ['academic_year', 'semester', 'section'];
  const labels = fields.map((field) => typeof req.body?.[field] === 'string' ? req.body[field].trim() : '');
  if (![department_id, branch_id].every((id) => typeof id === 'string' && UUID_PATTERN.test(id))
    || labels.some((label) => !label || label.length > 40)) {
    return res.status(400).json({ detail: 'Choose a department and branch, then enter the year, semester and section.' });
  }
  const { data: department, error: departmentError } = await client.from('departments')
    .select('id').eq('id', department_id).eq('institution_id', institution).maybeSingle();
  if (departmentError) throw departmentError;
  const { data: branch, error: branchError } = await client.from('branches')
    .select('id').eq('id', branch_id).eq('department_id', department_id).maybeSingle();
  if (branchError) throw branchError;
  if (!department || !branch) return res.status(403).json({ detail: 'The department or branch is outside this institution.' });
  const { data, error } = await client.from('pilot_classes').upsert({
    institution_id: institution, department_id, branch_id,
    ...Object.fromEntries(fields.map((field, index) => [field, labels[index]])),
  }, { onConflict: 'institution_id' }).select().single();
  if (error?.code === '55000') return res.status(409).json({ detail: 'Reconcile the existing roster before changing class scope.' });
  if (error) throw error;
  return res.json(data);
}));

app.post('/api/v1/admin/institutions/:institutionId/pilot/roster', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const client = await pilotAdminClient(req, res);
  if (!client) return;
  const institution = req.params.institutionId;
  const { data: scope, error: scopeError } = await client.from('pilot_classes').select('*')
    .eq('institution_id', institution).maybeSingle();
  if (scopeError) throw scopeError;
  if (!scope) return res.status(409).json({ detail: 'Save the pilot class before importing its roster.' });
  const [department, pilotCourseLinks, existing, profiles] = await Promise.all([
    client.from('departments').select('code').eq('id', scope.department_id).eq('institution_id', institution).single(),
    client.from('pilot_class_courses').select('course_id').eq('institution_id', institution),
    client.from('pilot_roster').select('email,institutional_id,account_role,course_ids').eq('institution_id', institution),
    client.from('profiles').select('email,role,roll_number,employee_id').eq('institution_id', institution),
  ]);
  for (const result of [department, pilotCourseLinks, existing, profiles]) if (result.error) throw result.error;
  const courseIds = pilotCourseLinks.data.map((course) => course.course_id);
  const courses = courseIds.length
    ? await client.from('courses').select('id,code').in('id', courseIds)
      .eq('institution_id', institution).eq('branch_id', scope.branch_id).eq('status', 'active')
    : { data: [], error: null };
  if (courses.error) throw courses.error;
  const prior = [...existing.data, ...profiles.data.map((record) => ({
    email: record.email, account_role: record.role,
    institutional_id: record.role === 'student' ? record.roll_number : record.employee_id,
  }))];
  let rows;
  try {
    rows = previewPilotRoster(req.body?.role, req.body?.csv, { ...scope, departmentCode: department.data.code }, courses.data, prior);
  } catch (error) {
    return res.status(400).json({ detail: error.message });
  }
  const valid = rows.every((row) => row.issues.length === 0);
  if (req.body?.commit !== true) return res.json({ rows, valid });
  if (!valid) return res.status(422).json({ detail: 'Resolve the roster errors and preview again.', rows });
  const { error } = await client.rpc('stage_pilot_roster', {
    target_institution: institution, actor: req.user.id, expected_scope: scope.updated_at,
    roster: rows.map(({ record, issues, ...row }) => row),
  });
  if (error?.code === '23505' || error?.code === '55000') {
    return res.status(409).json({ detail: 'The roster or class changed. Preview the file again.' });
  }
  if (error) throw error;
  return res.status(201).json({ count: rows.length });
}));

app.post('/api/v1/admin/institutions/:institutionId/pilot/roster/:rosterId/admit', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const client = await pilotAdminClient(req, res);
  if (!client) return;
  const { institutionId, rosterId } = req.params;
  if (!UUID_PATTERN.test(rosterId)) return res.status(400).json({ detail: 'A valid roster entry is required.' });
  const { error } = await client.rpc('admit_pilot_user', {
    target_institution: institutionId, roster_id: rosterId, actor: req.user.id,
  });
  if (error?.code === 'P0002') return res.status(404).json({ detail: 'Roster entry unavailable.' });
  if (error?.code === '55000' || error?.code === '23505') {
    return res.status(409).json({ detail: 'Confirm the individual Auth invitation and reconcile any profile or course conflict before admission.' });
  }
  if (error) throw error;
  return res.json({ success: true });
}));

app.patch('/api/v1/admin/institutions/:institutionId/pilot/roster/:rosterId/employee-id', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const client = await pilotAdminClient(req, res);
  if (!client) return;
  const { institutionId, rosterId } = req.params;
  const employeeId = typeof req.body?.employeeId === 'string' ? req.body.employeeId.trim() : '';
  if (!UUID_PATTERN.test(rosterId) || !employeeId || employeeId.length > 64 || /[\u0000-\u001f\u007f]/.test(employeeId)) {
    return res.status(400).json({ detail: 'Provide a valid roster entry and verified employee ID.' });
  }
  const { error } = await client.rpc('set_pilot_faculty_employee_id', {
    target_institution: institutionId,
    roster_id: rosterId,
    actor: req.user.id,
    verified_employee_id: employeeId,
  });
  if (error?.code === 'P0002') return res.status(404).json({ detail: 'Admitted faculty roster entry unavailable.' });
  if (error?.code === '42501') return res.status(403).json({ detail: 'Institution administration required.' });
  if (error?.code === '23505' || error?.code === '55000') {
    return res.status(409).json({ detail: 'The employee ID is already assigned or the faculty record changed.' });
  }
  if (error?.code === '22023') return res.status(400).json({ detail: 'Provide a verified employee ID of 1 to 64 characters.' });
  if (error) throw error;
  return res.json({ success: true });
}));

app.post('/api/v1/admin/institutions/:institutionId/pilot/accounts/preview',
  requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const rosterIds = req.body?.rosterIds;
    if (!Array.isArray(rosterIds) || rosterIds.length < 1 || rosterIds.length > 100
      || rosterIds.some((id) => !UUID_PATTERN.test(id)) || new Set(rosterIds).size !== rosterIds.length) {
      return res.status(400).json({ detail: 'Select 1 to 100 unique roster entries.' });
    }
    const preview = await previewPilotAccounts(client, req.params.institutionId, req.user.id, rosterIds);
    if (preview.error) return res.status(409).json({ detail: preview.error });
    return res.json({
      valid: preview.valid,
      rows: preview.rows.map(({ roster_id, email, full_name, account_role, existing_account, courses, new_enrollments, issues }) => ({
        roster_id, email, full_name, account_role, existing_account, courses, new_enrollments, issues,
      })),
      existing_accounts: preview.existing_accounts,
      linkable_existing_accounts: preview.rows.filter((row) =>
        !row.issues.length && row.profile && row.authUser && row.entry.auth_user_id !== row.profile.id).length,
      expected_new_enrollments: preview.expected_new_enrollments,
      confirmation_token: preview.confirmation_token,
    });
  }));

app.post('/api/v1/admin/institutions/:institutionId/pilot/bulk/preview',
  requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const operation = req.body?.operation;
    const rosterIds = req.body?.rosterIds;
    if (!pilotBulkOperations.has(operation)) {
      return res.status(400).json({ detail: 'Select a supported pilot bulk operation.' });
    }
    if (rosterIds !== undefined && rosterIds !== null
      && (!Array.isArray(rosterIds) || rosterIds.length < 1 || rosterIds.length > 100
        || rosterIds.some((id) => !UUID_PATTERN.test(id)) || new Set(rosterIds).size !== rosterIds.length)) {
      return res.status(400).json({ detail: 'Select 1 to 100 unique roster entries.' });
    }
    try {
      return res.json(await getPilotBulkPreview(client, req.params.institutionId, req.user.id, operation, rosterIds));
    } catch (error) {
      if (error?.code === '22023') return res.status(400).json({ detail: error.message });
      if (error?.code === '42501') return res.status(403).json({ detail: 'Institution administration required.' });
      throw error;
    }
  }));

app.post('/api/v1/admin/institutions/:institutionId/pilot/bulk/execute',
  requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const operation = req.body?.operation;
    const rosterIds = req.body?.rosterIds;
    if (!pilotBulkOperations.has(operation)) {
      return res.status(400).json({ detail: 'Select a supported pilot bulk operation.' });
    }
    if (rosterIds !== undefined && rosterIds !== null
      && (!Array.isArray(rosterIds) || rosterIds.length < 1 || rosterIds.length > 100
        || rosterIds.some((id) => !UUID_PATTERN.test(id)) || new Set(rosterIds).size !== rosterIds.length)) {
      return res.status(400).json({ detail: 'Select 1 to 100 unique roster entries.' });
    }
    try {
      const currentPreview = await getPilotBulkPreview(
        client, req.params.institutionId, req.user.id, operation, rosterIds,
      );
      if (!matchesPilotPreviewToken(req.body?.confirmation_token, currentPreview.confirmation_token)) {
        return res.status(409).json({ detail: 'Pilot data changed after preview. Preview the operation again.' });
      }
      const { data, error } = await client.rpc('execute_pilot_bulk_operation', {
        target_institution: req.params.institutionId,
        actor: req.user.id,
        operation,
        target_roster_ids: rosterIds || null,
      });
      if (error?.code === '22023') return res.status(400).json({ detail: error.message });
      if (error?.code === '42501') return res.status(403).json({ detail: 'Institution administration required.' });
      if (error) throw error;
      return res.json(data);
    } catch (error) {
      if (error?.code === '22023') return res.status(400).json({ detail: error.message });
      if (error?.code === '42501') return res.status(403).json({ detail: 'Institution administration required.' });
      throw error;
    }
  }));

app.post('/api/v1/admin/institutions/:institutionId/pilot/accounts/link',
  requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const rosterIds = req.body?.rosterIds;
    if (!Array.isArray(rosterIds) || rosterIds.length < 1 || rosterIds.length > 100
      || rosterIds.some((id) => !UUID_PATTERN.test(id)) || new Set(rosterIds).size !== rosterIds.length) {
      return res.status(400).json({ detail: 'Select 1 to 100 unique roster entries.' });
    }
    const preview = await previewPilotAccounts(client, req.params.institutionId, req.user.id, rosterIds);
    if (preview.error) return res.status(409).json({ detail: preview.error });
    if (!preview.valid) {
      return res.status(409).json({
        detail: 'Resolve the registration and profile conflicts in the preview before linking accounts.',
        rows: preview.rows.map(({ roster_id, email, issues }) => ({ roster_id, email, issues })),
      });
    }
    if (!matchesPilotPreviewToken(req.body?.confirmation_token, preview.confirmation_token)) {
      return res.status(409).json({ detail: 'Account data changed after preview. Preview the selected entries again.' });
    }

    const results = [];
    for (const row of preview.rows) {
      if (!row.profile || !row.authUser) {
        results.push({
          roster_id: row.entry.id,
          email: row.entry.email,
          account_role: row.entry.account_role,
          status: 'failed',
          detail: 'A matching verified Auth account and profile are required; no account was created.',
        });
        continue;
      }
      try {
        const { error } = await client.rpc('provision_pilot_roster_account', {
          target_institution: req.params.institutionId,
          roster_id: row.entry.id,
          actor: req.user.id,
          account_id: row.profile.id,
          is_new_account: false,
          require_password_change: false,
        });
        if (error) throw error;
        results.push({
          roster_id: row.entry.id,
          email: row.entry.email,
          account_role: row.entry.account_role,
          status: row.entry.auth_user_id === row.profile.id ? 'already_linked' : 'linked',
        });
      } catch (error) {
        console.error('Pilot account linking failed:', error?.code || 'link_error');
        results.push({
          roster_id: row.entry.id,
          email: row.entry.email,
          account_role: row.entry.account_role,
          status: 'failed',
          detail: 'Account linking failed; no Auth account was created or modified. Review the roster and retry.',
        });
      }
    }
    return res.json({ results });
  }));

app.post('/api/v1/admin/institutions/:institutionId/pilot/roster/:rosterId/password-reset',
  requireAuth, requireRole('admin'), authRateLimit, asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const administratorPassword = req.body?.administratorPassword;
    if (typeof administratorPassword !== 'string' || !administratorPassword || administratorPassword.length > 1024
      || !await verifyCurrentAccountPassword(req.user, administratorPassword)) {
      return res.status(403).json({ detail: 'Administrator reauthentication is required.' });
    }
    const { institutionId, rosterId } = req.params;
    if (!UUID_PATTERN.test(rosterId)) return res.status(400).json({ detail: 'A valid roster entry is required.' });
    const { data: entry, error: rosterError } = await client.from('pilot_roster')
      .select('auth_user_id').eq('id', rosterId).eq('institution_id', institutionId).maybeSingle();
    if (rosterError) throw rosterError;
    if (!entry?.auth_user_id) return res.status(404).json({ detail: 'A linked pilot account is required.' });
    const { error: flagError } = await client.rpc('require_pilot_password_change', {
      target_institution: institutionId, roster_id: rosterId, actor: req.user.id,
    });
    if (flagError) {
      if (flagError.code === '42501') return res.status(403).json({ detail: 'Institution administration required.' });
      if (flagError.code === 'P0002') return res.status(404).json({ detail: 'Linked pilot account unavailable.' });
      throw flagError;
    }
    const temporaryPassword = createTemporaryPassword();
    const { error: passwordError } = await client.auth.admin.updateUserById(entry.auth_user_id, {
      password: temporaryPassword,
    });
    if (passwordError) {
      console.error('Pilot password reset failed:', passwordError.code || 'auth_update_error');
      return res.status(502).json({
        detail: 'Password reset failed. The account remains locked to a required password change; retry or reconcile it.',
      });
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ temporaryPassword });
  }));

app.patch('/api/v1/admin/institutions/:institutionId/pilot/roster/:rosterId/status',
  requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
    const client = await pilotAdminClient(req, res);
    if (!client) return;
    const { institutionId, rosterId } = req.params;
    if (!UUID_PATTERN.test(rosterId) || typeof req.body?.active !== 'boolean') {
      return res.status(400).json({ detail: 'Provide a valid roster entry and boolean account status.' });
    }
    const { error } = await client.rpc('set_pilot_roster_account_status', {
      target_institution: institutionId,
      roster_id: rosterId,
      actor: req.user.id,
      account_active: req.body.active,
    });
    if (error?.code === '42501') return res.status(403).json({ detail: 'Institution administration required.' });
    if (error?.code === 'P0002') return res.status(404).json({ detail: 'Linked pilot account unavailable.' });
    if (error) throw error;
    return res.json({ success: true });
  }));

app.get('/api/v1/admin/institutions/setup', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const context = await getInstitutionSetupContext(req.user.id);
  const institutionId = resolveAdminInstitutionId(context, req.user.institutionId);
  return res.json({
    institutionId,
    institutions: context.institutions.map(({ id, name, code, created_by: createdBy }) => ({
      id, name, code, createdBy,
    })),
    canCreateInstitution: !context.profile?.institution_id,
  });
}));

app.get('/api/v1/admin/overview', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const context = await getInstitutionSetupContext(req.user.id);
  const institutionId = resolveAdminInstitutionId(context, req.user.institutionId);
  if (!institutionId) {
    return res.status(403).json({ detail: 'Assign this administrator to an institution first.' });
  }
  const client = getAdminSupabaseClient();
  const [{ count: students, error: studentsError }, { count: faculty, error: facultyError },
    { count: departments, error: departmentsError }, { data: courseRows, count: courses, error: coursesError }] = await Promise.all([
    client.from('profiles').select('id', { count: 'exact', head: true }).eq('institution_id', institutionId).eq('role', 'student'),
    client.from('profiles').select('id', { count: 'exact', head: true }).eq('institution_id', institutionId).eq('role', 'faculty'),
    client.from('departments').select('id', { count: 'exact', head: true }).eq('institution_id', institutionId),
    client.from('courses').select('id', { count: 'exact' }).eq('institution_id', institutionId),
  ]);
  const failed = [studentsError, facultyError, departmentsError, coursesError].find(Boolean);
  if (failed) throw failed;
  const courseIds = (courseRows || []).map((course) => course.id);
  let enrollments = 0;
  if (courseIds.length) {
    const enrollmentResult = await client.from('enrollments')
      .select('id', { count: 'exact', head: true }).in('course_id', courseIds).eq('status', 'active');
    if (enrollmentResult.error) throw enrollmentResult.error;
    enrollments = enrollmentResult.count || 0;
  }
  return res.json({
    students: students || 0,
    faculty: faculty || 0,
    departments: departments || 0,
    courses: courses || 0,
    activeEnrollments: enrollments || 0,
  });
}));

app.post('/api/v1/admin/institutions', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
  if (name.length < 2 || name.length > 200 || !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(code)) {
    return res.status(400).json({ detail: 'Institution name and a valid unique code are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (context.profile?.institution_id || context.institutions.length > 0) {
    return res.status(403).json({ detail: 'This administrator already has an institution setup in progress.' });
  }
  const { data, error } = await getAdminSupabaseClient()
    .from('institutions')
    .insert({ name, code, created_by: req.user.id })
    .select('id,name,code,created_by')
    .single();
  if (error) throw error;
  await writeAuditLog({
    institutionId: data.id,
    actorId: req.user.id,
    action: 'institution_created',
    entityType: 'institution',
    entityId: data.id,
    details: { code: data.code },
  });
  return res.status(201).json({
    id: data.id,
    name: data.name,
    code: data.code,
    createdBy: data.created_by,
    assigned: false,
  });
}));

app.get('/api/v1/admin/institutions/:institutionId/unassigned-users', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  if (!UUID_PATTERN.test(institutionId)) return res.status(400).json({ detail: 'A valid institution is required.' });
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to configure this institution.' });
  }
  const { data, error } = await getAdminSupabaseClient()
    .from('profiles')
    .select('id,email,role')
    .is('institution_id', null)
    .in('role', ['student', 'faculty', 'admin'])
    .order('email');
  if (error) throw error;
  return res.json((data || []).map(({ id, email, role }) => ({ id, email, role })));
}));

app.get('/api/v1/admin/institutions/:institutionId/students', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  if (!UUID_PATTERN.test(institutionId)) return res.status(400).json({ detail: 'A valid institution is required.' });
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to review students in this institution.' });
  }
  const { data, error } = await getAdminSupabaseClient()
    .from('profiles')
    .select('id,email,is_approved,is_active,roll_number,employee_id,branch_id')
    .eq('institution_id', institutionId)
    .eq('role', 'student')
    .order('email');
  if (error) throw error;
  return res.json((data || []).map(({
    id,
    email,
    is_approved: isApproved,
    is_active: isActive,
    roll_number: rollNumber,
    employee_id: employeeId,
    branch_id: branchId,
  }) => ({
    id,
    email,
    isApproved: typeof isApproved === 'boolean' ? isApproved : null,
    isActive: typeof isActive === 'boolean' ? isActive : true,
    rollNumber: rollNumber || null,
    employeeId: employeeId || null,
    branchId,
  })));
}));

app.patch('/api/v1/admin/institutions/:institutionId/students/:profileId/status', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId, profileId } = req.params;
  const isActive = req.body?.isActive;
  if (!UUID_PATTERN.test(institutionId) || !UUID_PATTERN.test(profileId)) {
    return res.status(400).json({ detail: 'A valid institution and student profile are required.' });
  }
  if (typeof isActive !== 'boolean') {
    return res.status(400).json({ detail: 'isActive must be true or false.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to change accounts in this institution.' });
  }

  const client = getAdminSupabaseClient();
  const { data: target, error: targetError } = await client
    .from('profiles')
    .select('id,role,institution_id,is_active')
    .eq('id', profileId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target || target.role !== 'student' || target.institution_id !== institutionId) {
    return res.status(404).json({ detail: 'Student not found in this institution.' });
  }

  const { data: updated, error: updateError } = await client
    .from('profiles')
    .update({ is_active: isActive })
    .eq('id', profileId)
    .eq('institution_id', institutionId)
    .eq('role', 'student')
    .select('id,is_active')
    .maybeSingle();
  if (updateError) throw updateError;
  if (!updated) return res.status(409).json({ detail: 'The student account status changed. Refresh and try again.' });

  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: isActive ? 'student_account_activated' : 'student_account_deactivated',
    entityType: 'profile',
    entityId: profileId,
    details: { isActive },
  });
  return res.json({ id: profileId, isActive: updated.is_active });
}));

app.get('/api/v1/admin/institutions/:institutionId/academic-structure', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  if (!UUID_PATTERN.test(institutionId)) return res.status(400).json({ detail: 'A valid institution is required.' });
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to manage academic structure for this institution.' });
  }
  const client = getAdminSupabaseClient();
  const { data: departments, error: departmentsError } = await client
    .from('departments').select('id,code,name').eq('institution_id', institutionId).order('name');
  if (departmentsError) throw departmentsError;
  const departmentIds = (departments || []).map((department) => department.id);
  let branches = [];
  if (departmentIds.length) {
    const { data, error } = await client.from('branches')
      .select('id,department_id,code,name').in('department_id', departmentIds).order('code');
    if (error) throw error;
    branches = data || [];
  }
  return res.json({
    departments: departments || [],
    branches,
  });
}));

app.post('/api/v1/admin/institutions/:institutionId/departments', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!UUID_PATTERN.test(institutionId) || !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)
      || !name || name.length > 200) {
    return res.status(400).json({ detail: 'A valid department code and name are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to create departments for this institution.' });
  }
  const client = getAdminSupabaseClient();
  const { data: existing, error: lookupError } = await client.from('departments')
    .select('id').eq('institution_id', institutionId).eq('code', code).limit(1);
  if (lookupError) throw lookupError;
  if (existing?.length) return res.status(409).json({ detail: 'A department with this code already exists.' });
  const { data: department, error } = await client.from('departments')
    .insert({ institution_id: institutionId, code, name })
    .select('id,code,name').single();
  if (error) throw error;
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'department_created',
    entityType: 'department',
    entityId: department.id,
    details: { code },
  });
  return res.status(201).json(department);
}));

app.post('/api/v1/admin/institutions/:institutionId/departments/:departmentId/branches', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId, departmentId } = req.params;
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (![institutionId, departmentId].every((id) => UUID_PATTERN.test(id || ''))
      || !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code) || !name || name.length > 200) {
    return res.status(400).json({ detail: 'A valid department, branch code, and branch name are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to create branches for this institution.' });
  }
  const client = getAdminSupabaseClient();
  const { data: department, error: departmentError } = await client.from('departments')
    .select('id').eq('id', departmentId).eq('institution_id', institutionId).maybeSingle();
  if (departmentError) throw departmentError;
  if (!department) return res.status(404).json({ detail: 'Department not found in this institution.' });
  const { data: existing, error: lookupError } = await client.from('branches')
    .select('id').eq('department_id', departmentId).eq('code', code).limit(1);
  if (lookupError) throw lookupError;
  if (existing?.length) return res.status(409).json({ detail: 'A branch with this code already exists in the department.' });
  const { data: branch, error } = await client.from('branches')
    .insert({ department_id: departmentId, code, name })
    .select('id,department_id,code,name').single();
  if (error) throw error;
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'branch_created',
    entityType: 'branch',
    entityId: branch.id,
    details: { departmentId, code },
  });
  return res.status(201).json(branch);
}));

app.post('/api/v1/admin/institutions/:institutionId/students/:profileId/branch', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId, profileId } = req.params;
  const branchId = req.body?.branchId;
  if (![institutionId, profileId, branchId].every((id) => UUID_PATTERN.test(id || ''))) {
    return res.status(400).json({ detail: 'Valid institution, student, and branch identifiers are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to assign students in this institution.' });
  }
  const client = getAdminSupabaseClient();
  const [{ data: student, error: studentError }, { data: branch, error: branchError }] = await Promise.all([
    client.from('profiles').select('id,role,institution_id').eq('id', profileId).maybeSingle(),
    client.from('branches').select('id,department_id,code').eq('id', branchId).maybeSingle(),
  ]);
  if (studentError) throw studentError;
  if (branchError) throw branchError;
  if (!student || student.role !== 'student' || student.institution_id !== institutionId) {
    return res.status(404).json({ detail: 'Student not found in this institution.' });
  }
  if (!branch) return res.status(404).json({ detail: 'The selected branch was not found.' });
  const { data: department, error: departmentError } = await client.from('departments')
    .select('id,institution_id').eq('id', branch.department_id).maybeSingle();
  if (departmentError) throw departmentError;
  if (!department || department.institution_id !== institutionId) {
    return res.status(404).json({ detail: 'The selected branch is not part of this institution.' });
  }
  const enrollmentPlan = await prepareBranchCourseEnrollments(client, {
    institutionId,
    branchId,
    studentIds: [profileId],
  });
  const { data, error } = await client.from('profiles')
    .update({ department_id: department.id, branch_id: branchId })
    .eq('id', profileId)
    .eq('institution_id', institutionId)
    .eq('role', 'student')
    .select('id,branch_id').single();
  if (error) throw error;
  let enrolledCount;
  try {
    enrolledCount = await saveBranchCourseEnrollments(client, enrollmentPlan);
  } catch (error) {
    const enrollmentError = new Error(
      'The student was assigned to the branch, but course enrollment could not be completed. Reassign the same branch to retry.',
    );
    enrollmentError.status = 503;
    enrollmentError.cause = error;
    throw enrollmentError;
  }
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'student_branch_assignment_changed',
    entityType: 'profile',
    entityId: profileId,
    details: { branchCode: branch.code, enrolledCourseCount: enrolledCount },
  });
  return res.json({
    id: data.id,
    branchId: data.branch_id,
    assigned: true,
    enrolledCourseCount: enrolledCount,
    branchCourseCount: enrollmentPlan.courseCount,
  });
}));

app.post('/api/v1/admin/institutions/:institutionId/students/branch', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  const profileIds = req.body?.profileIds;
  const branchId = req.body?.branchId;
  if (!UUID_PATTERN.test(institutionId || '') || !UUID_PATTERN.test(branchId || '')
      || !Array.isArray(profileIds) || profileIds.length === 0
      || profileIds.length > 1000 || !profileIds.every((id) => UUID_PATTERN.test(id || ''))
      || new Set(profileIds).size !== profileIds.length) {
    return res.status(400).json({ detail: 'A valid branch and a unique list of student profile identifiers are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to assign students in this institution.' });
  }
  const client = getAdminSupabaseClient();
  const [{ data: students, error: studentsError }, { data: branch, error: branchError }] = await Promise.all([
    client.from('profiles').select('id').in('id', profileIds).eq('institution_id', institutionId).eq('role', 'student'),
    client.from('branches').select('id,department_id,code').eq('id', branchId).maybeSingle(),
  ]);
  if (studentsError) throw studentsError;
  if (branchError) throw branchError;
  if (!students || students.length !== profileIds.length) {
    return res.status(404).json({ detail: 'One or more selected students were not found in this institution.' });
  }
  if (!branch) return res.status(404).json({ detail: 'The selected branch was not found.' });
  const { data: department, error: departmentError } = await client.from('departments')
    .select('id,institution_id').eq('id', branch.department_id).maybeSingle();
  if (departmentError) throw departmentError;
  if (!department || department.institution_id !== institutionId) {
    return res.status(404).json({ detail: 'The selected branch is not part of this institution.' });
  }
  const enrollmentPlan = await prepareBranchCourseEnrollments(client, {
    institutionId,
    branchId,
    studentIds: profileIds,
  });
  const { data, error } = await client.from('profiles')
    .update({ department_id: department.id, branch_id: branchId })
    .in('id', profileIds)
    .eq('institution_id', institutionId)
    .eq('role', 'student')
    .select('id');
  if (error) throw error;
  if (!data || data.length !== profileIds.length) {
    throw new Error('Student branch assignment count did not match the requested student count.');
  }
  let enrolledCount;
  try {
    enrolledCount = await saveBranchCourseEnrollments(client, enrollmentPlan);
  } catch (error) {
    const enrollmentError = new Error(
      'Students were assigned to the branch, but course enrollment could not be completed. Reassign the same branch to retry.',
    );
    enrollmentError.status = 503;
    enrollmentError.cause = error;
    throw enrollmentError;
  }
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'student_branch_batch_assignment_changed',
    entityType: 'branch',
    entityId: branchId,
    details: {
      assignedCount: data.length,
      enrolledCourseCount: enrolledCount,
      branchCourseCount: enrollmentPlan.courseCount,
    },
  });
  return res.json({
    assignedCount: data.length,
    enrolledCourseCount: enrolledCount,
    branchCourseCount: enrollmentPlan.courseCount,
  });
}));

app.post('/api/v1/admin/institutions/:institutionId/courses/:courseId/students', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId, courseId } = req.params;
  const profileIds = req.body?.profileIds;
  if (!UUID_PATTERN.test(institutionId || '') || !UUID_PATTERN.test(courseId || '')
      || !Array.isArray(profileIds) || profileIds.length === 0
      || profileIds.length > 1000 || !profileIds.every((id) => UUID_PATTERN.test(id || ''))
      || new Set(profileIds).size !== profileIds.length) {
    return res.status(400).json({ detail: 'A valid course and a unique list of student profile identifiers are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to assign students in this institution.' });
  }
  const client = getAdminSupabaseClient();
  const [{ data: course, error: courseError }, { data: students, error: studentsError }] = await Promise.all([
    client.from('courses').select('id').eq('id', courseId).eq('institution_id', institutionId).maybeSingle(),
    client.from('profiles').select('id').in('id', profileIds)
      .eq('institution_id', institutionId).eq('role', 'student'),
  ]);
  if (courseError) throw courseError;
  if (studentsError) throw studentsError;
  if (!course) return res.status(404).json({ detail: 'Course not found in this institution.' });
  if (!students || students.length !== profileIds.length) {
    return res.status(404).json({ detail: 'One or more selected students were not found in this institution.' });
  }

  const enrollmentPlan = await prepareCourseStudentEnrollments(client, {
    institutionId,
    courseId,
    studentIds: profileIds,
  });
  let enrolledCount;
  try {
    enrolledCount = await saveBranchCourseEnrollments(client, enrollmentPlan);
  } catch (error) {
    const enrollmentError = new Error('Student course assignments could not be completed. Retry the assignment.');
    enrollmentError.status = 503;
    enrollmentError.cause = error;
    throw enrollmentError;
  }
  const alreadyEnrolledCount = profileIds.length - enrolledCount;
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'course_student_assignment_changed',
    entityType: 'course',
    entityId: courseId,
    details: { assignedCount: enrolledCount, alreadyEnrolledCount },
  });
  return res.json({
    assignedCount: enrolledCount,
    alreadyEnrolledCount,
  });
}));

app.post('/api/v1/admin/institutions/:institutionId/students/:profileId/approve', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId, profileId } = req.params;
  if (!UUID_PATTERN.test(institutionId) || !UUID_PATTERN.test(profileId)) {
    return res.status(400).json({ detail: 'A valid institution and student profile are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to approve students in this institution.' });
  }

  const client = getAdminSupabaseClient();
  const { data: target, error: targetError } = await client
    .from('profiles')
    .select('id,email,role,institution_id,is_approved')
    .eq('id', profileId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target || target.role !== 'student' || target.institution_id !== institutionId) {
    return res.status(404).json({ detail: 'Pending student not found in this institution.' });
  }

  let newlyApproved = false;
  if (target.is_approved === false) {
    const { data: approvedProfile, error } = await client
      .from('profiles')
      .update({ is_approved: true })
      .eq('id', profileId)
      .eq('institution_id', institutionId)
      .eq('role', 'student')
      .eq('is_approved', false)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!approvedProfile) return res.status(409).json({ detail: 'The student approval status changed. Refresh and try again.' });
    newlyApproved = true;
  } else if (target.is_approved !== true) {
    return res.status(503).json({ detail: 'The student approval status is unavailable.' });
  }

  const notificationTitle = 'Student account approved';
  const { data: existingNotification, error: notificationLookupError } = await client
    .from('notifications')
    .select('id')
    .eq('recipient_id', profileId)
    .eq('type', 'system')
    .eq('entity_type', 'profile')
    .eq('entity_id', profileId)
    .eq('title', notificationTitle)
    .maybeSingle();
  if (notificationLookupError) throw notificationLookupError;
  if (!existingNotification) {
    const { error } = await client.from('notifications').insert({
      recipient_id: profileId,
      institution_id: institutionId,
      type: 'system',
      title: notificationTitle,
      body: 'Your student account has been approved. You can now sign in to Student Agent AI.',
      entity_type: 'profile',
      entity_id: profileId,
    });
    if (error) throw error;
  }

  if (newlyApproved) {
    await writeAuditLog({
      institutionId,
      actorId: req.user.id,
      action: 'student_account_approved',
      entityType: 'profile',
      entityId: profileId,
      details: {},
    });
  }
  return res.json({ id: profileId, approved: true, notificationSent: true });
}));

app.post('/api/v1/admin/institutions/:institutionId/assign-user', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  const profileId = req.body?.profileId;
  if (!UUID_PATTERN.test(institutionId) || !UUID_PATTERN.test(profileId || '')) {
    return res.status(400).json({ detail: 'A valid institution and profile are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to configure this institution.' });
  }
  if (profileId === req.user.id) {
    return res.status(409).json({ detail: 'An administrator cannot assign their own profile to an institution.' });
  }
  const client = getAdminSupabaseClient();
  const { data: target, error: targetError } = await client
    .from('profiles')
    .select('id,role,institution_id')
    .eq('id', profileId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target) return res.status(404).json({ detail: 'Profile not found.' });
  if (target.institution_id && target.institution_id !== institutionId) {
    return res.status(409).json({ detail: 'The profile is already assigned to another institution.' });
  }
  const { data, error } = await client
    .from('profiles')
    .update({ institution_id: institutionId })
    .eq('id', profileId)
    .select('id,email,role,institution_id')
    .single();
  if (error) throw error;
  if (data.role === 'admin') {
    const { error: grantError } = await client
      .from('institution_admins')
      .upsert({
        institution_id: institutionId,
        profile_id: profileId,
        granted_by: req.user.id,
      }, { onConflict: 'institution_id,profile_id' });
    if (grantError) throw grantError;
  }
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'user_assigned_to_institution',
    entityType: 'profile',
    entityId: data.id,
    details: { role: data.role },
  });
  return res.json({ id: data.id, email: data.email, role: data.role, institutionId: data.institution_id });
}));

app.post('/api/v1/admin/institutions/:institutionId/assign-department', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { institutionId } = req.params;
  const departmentId = req.body?.departmentId;
  if (!UUID_PATTERN.test(institutionId) || !UUID_PATTERN.test(departmentId || '')) {
    return res.status(400).json({ detail: 'A valid institution and department are required.' });
  }
  const context = await getInstitutionSetupContext(req.user.id);
  if (!requireInstitutionSetupAccess(context, institutionId)) {
    return res.status(403).json({ detail: 'You are not authorized to configure this institution.' });
  }
  const { data, error } = await getAdminSupabaseClient()
    .from('departments')
    .update({ institution_id: institutionId })
    .eq('id', departmentId)
    .is('institution_id', null)
    .select('id,name,institution_id')
    .maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ detail: 'Unassigned department not found.' });
  return res.json({ id: data.id, name: data.name, institutionId: data.institution_id });
}));

app.get('/api/v1/admin/course-assignments', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const context = await getInstitutionSetupContext(req.user.id);
  const institutionId = resolveAdminInstitutionId(context, req.user.institutionId);
  if (!institutionId) {
    return res.status(403).json({ detail: 'Assign this administrator to an institution before managing courses.' });
  }
  const client = getAdminSupabaseClient();
  const [{ data: faculty, error: facultyError }, { data: courses, error: coursesError }] = await Promise.all([
    client.from('profiles').select('id,email').eq('role', 'faculty').eq('institution_id', institutionId).order('email'),
    client.from('courses').select('id,code,title,instructor_id,branch_id').eq('institution_id', institutionId).order('code'),
  ]);
  if (facultyError) throw facultyError;
  if (coursesError) throw coursesError;
  return res.json({
    faculty: faculty.map(({ id, email }) => ({ id, email })),
    courses: courses.map(({ id, code, title, instructor_id, branch_id: branchId }) => ({
      id,
      code,
      title,
      instructorId: instructor_id,
      branchId,
    })),
  });
}));

app.post('/api/v1/admin/courses', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { code, title, description, facultyId, branchId } = req.body || {};
  const pilotSubject = process.env.PILOT_INVITE_ONLY === 'true' && facultyId === null;
  if (typeof code !== 'string' || !code.trim() || code.trim().length > 40 ||
      typeof title !== 'string' || !title.trim() || title.trim().length > 200 ||
      (description !== undefined && (typeof description !== 'string' || description.length > 2000)) ||
      (!pilotSubject && (typeof facultyId !== 'string' || !UUID_PATTERN.test(facultyId))) ||
      typeof branchId !== 'string' || !UUID_PATTERN.test(branchId)) {
    return res.status(400).json({ detail: 'Course code, title, faculty account, and class branch are required.' });
  }
  const client = getAdminSupabaseClient();
  const context = await getInstitutionSetupContext(req.user.id);
  const institutionId = resolveAdminInstitutionId(context, req.user.institutionId);
  if (!institutionId) {
    return res.status(403).json({ detail: 'Assign this administrator to an institution before managing courses.' });
  }
  if (pilotSubject) {
    const { data, error } = await client.rpc('create_pilot_subject', {
      target_institution: institutionId, actor: req.user.id, target_branch: branchId,
      subject_code: code.trim(), subject_title: title.trim(), subject_description: description?.trim() || '',
    });
    if (error?.code === '23505' || error?.code === '55000') {
      return res.status(409).json({ detail: error.message });
    }
    if (error) throw error;
    return res.status(201).json({ success: true, enrolledStudentCount: data });
  }
  const { data: faculty, error: facultyError } = await client
    .from('profiles')
    .select('id')
    .eq('id', facultyId)
    .eq('role', 'faculty')
    .eq('institution_id', institutionId)
    .maybeSingle();
  if (facultyError) throw facultyError;
  if (!faculty) return res.status(400).json({ detail: 'Choose an existing faculty account.' });

  const { data: branch, error: branchError } = await client.from('branches')
    .select('id,department_id').eq('id', branchId).maybeSingle();
  if (branchError) throw branchError;
  if (!branch) return res.status(400).json({ detail: 'Choose a valid class branch.' });
  const { data: department, error: departmentError } = await client.from('departments')
    .select('id').eq('id', branch.department_id).eq('institution_id', institutionId).maybeSingle();
  if (departmentError) throw departmentError;
  if (!department) return res.status(400).json({ detail: 'Choose a branch belonging to this institution.' });

  const { count: branchStudentCount, error: studentsError } = await client.from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('institution_id', institutionId)
    .eq('role', 'student')
    .eq('branch_id', branch.id);
  if (studentsError) throw studentsError;
  if ((branchStudentCount || 0) > 5000) {
    return res.status(413).json({
      detail: 'This branch has too many students for automatic enrollment. Contact support to complete course enrollment safely.',
    });
  }
  const { data: branchStudents, error: branchStudentsError } = await client.from('profiles')
    .select('id')
    .eq('institution_id', institutionId)
    .eq('role', 'student')
    .eq('branch_id', branch.id)
    .range(0, 4999);
  if (branchStudentsError) throw branchStudentsError;
  const { data: course, error } = await client.from('courses').insert({
    code: code.trim(),
    title: title.trim(),
    description: typeof description === 'string' ? description.trim() : '',
    instructor_id: facultyId,
    institution_id: institutionId,
    branch_id: branch.id,
    department_id: department.id,
  }).select('id').single();
  if (error) throw error;
  let enrolledCount;
  try {
    const enrollmentPlan = await prepareBranchCourseEnrollments(client, {
      institutionId,
      branchId: branch.id,
      studentIds: (branchStudents || []).map((student) => student.id),
    });
    enrolledCount = await saveBranchCourseEnrollments(client, enrollmentPlan);
  } catch (error) {
    const enrollmentError = new Error(
      'The course was created, but student enrollment could not be completed. Reassign students to this branch to retry.',
    );
    enrollmentError.status = 503;
    enrollmentError.cause = error;
    throw enrollmentError;
  }
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'course_created',
    entityType: 'course',
    entityId: course.id,
    details: { facultyId, branchId: branch.id, enrolledStudentCount: enrolledCount },
  });
  return res.status(201).json({ success: true, enrolledStudentCount: enrolledCount });
}));

app.patch('/api/v1/admin/courses/:courseId/assignment', requireAuth, requireRole('admin'), asyncRoute(async (req, res) => {
  const { courseId } = req.params;
  const facultyId = req.body?.facultyId;
  if (facultyId !== null && (typeof facultyId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(facultyId))) {
    return res.status(400).json({ detail: 'A valid faculty account or null assignment is required.' });
  }
  const client = getAdminSupabaseClient();
  const context = await getInstitutionSetupContext(req.user.id);
  const institutionId = resolveAdminInstitutionId(context, req.user.institutionId);
  if (!institutionId) {
    return res.status(403).json({ detail: 'Assign this administrator to an institution before managing courses.' });
  }
  if (facultyId !== null) {
    const { data: faculty, error: facultyError } = await client
      .from('profiles')
      .select('id')
      .eq('id', facultyId)
      .eq('role', 'faculty')
      .eq('institution_id', institutionId)
      .maybeSingle();
    if (facultyError) throw facultyError;
    if (!faculty) return res.status(400).json({ detail: 'Choose an existing faculty account.' });
  }
  const { data: course, error: courseError } = await client
    .from('courses')
    .update({ instructor_id: facultyId })
    .eq('id', courseId)
    .eq('institution_id', institutionId)
    .select('id')
    .maybeSingle();
  if (courseError) throw courseError;
  if (!course) return res.status(404).json({ detail: 'Course not found.' });
  await writeAuditLog({
    institutionId,
    actorId: req.user.id,
    action: 'course_faculty_assignment_changed',
    entityType: 'course',
    entityId: course.id,
    details: { facultyId },
  });
  return res.json({ success: true });
}));

app.post('/api/v1/auth/logout', requireAuth, (req, res) => {
  const token = (req.headers.authorization || '').slice('Bearer '.length);
  sessions.delete(token);
  return res.json({ success: true });
});

async function dispatchAgentRequest(req, res) {
  const allowedPath = /^\/(?:agents\/(?:status|tutor|execute|personalized-learning|insights|recommendations|faculty\/(?:assessments|recommendations)|assessments(?:\/[0-9a-f-]+(?:\/submit)?)?|assignments(?:\/catalog|\/[0-9a-f-]+(?:\/(?:draft|submit|publish|ack))?)?|learning-analysis(?:\/(?:history|retry|[0-9a-f-]+))?|official-exams\/(?:parse-workbook|extract|suggest-mappings))|documents\/ingest)$/i;
  if (!allowedPath.test(req.path)) {
    return res.status(404).json({ detail: 'Agent endpoint not found.', request_id: req.requestId });
  }
  const courseId = req.body?.course_id ?? req.body?.courseId ?? req.query?.course_id;
  const isCatalog = req.method === 'GET' && req.path === '/agents/assignments/catalog';
  let current;
  if (typeof courseId === 'string' || isCatalog) {
    try {
      current = await currentPilotEnrollmentIds(req.user);
    } catch (error) {
      console.error('Pilot agent course scope lookup failed:', error?.code || 'scope_error');
      return res.status(503).json({ detail: 'Current course access is temporarily unavailable.' });
    }
  }
  if (current && typeof courseId === 'string' && !current.has(courseId)) {
    return res.status(403).json({ detail: 'This course is outside your current pilot enrollments.' });
  }
  return proxyAgentRequest(req, res, {
    serviceUrl: process.env.AI_SERVICE_URL,
    filterPayload: isCatalog && current ? (rows) => rows.filter((row) => current.has(row.courseId)) : undefined,
  });
}

app.use('/api/v1', (req, res, next) => {
  if (DEMO_MODE) return next();
  const dispatch = () => {

    if (req.path.startsWith('/agents/') || req.path === '/documents/ingest') {
      return dispatchAgentRequest(req, res);
    }
    void handleApiRequest(req, res, () => {
      if (!res.headersSent) res.status(404).json({ detail: 'API endpoint not found.' });
    });
  };
  if (req.method === 'POST' && (/^\/courses\/[^/]+\/documents$/.test(req.path)
    || /^\/courses\/[^/]+\/materials$/.test(req.path)
    || /^\/projects\/[^/]+\/documents$/.test(req.path)
    || /^\/faculty\/official-examinations\/[^/]+\/question-paper$/.test(req.path)
    || /^\/agents\/official-exams\/parse-workbook$/.test(req.path))) {
    return requireAuth(req, res, () => uploadRateLimit(req, res, () =>
      upload.single('file')(req, res, (error) => error ? next(error) : dispatch())
    ));
  }
  return requireAuth(req, res, dispatch);
});

app.get('/api/v1/me/courses', requireAuth, asyncRoute(async (req, res) => {
  const visibleCourses = req.user.role === 'instructor'
    ? courseCatalog.filter((course) => course.facultyIds.includes(req.user.id))
    : courseCatalog;
  const courses = visibleCourses.map((course) => {
    const { facultyIds, ...publicCourse } = course;
    if (req.user.role === 'student') {
      const { enrolledStudents, ...studentCourse } = publicCourse;
      return studentCourse;
    }
    return publicCourse;
  });
  res.json(courses);
}));

app.get('/api/v1/me/courses/:courseId', requireAuth, asyncRoute(async (req, res) => {
  const course = courseCatalog.find((item) => item.id === req.params.courseId);
  if (!course) return res.status(404).json({ detail: 'Course not found.' });
  if (req.user.role === 'instructor' && !course.facultyIds.includes(req.user.id)) {
    return res.status(403).json({ detail: 'This course is not assigned to the authenticated faculty account.' });
  }
  const { facultyIds, ...publicCourse } = course;
  if (req.user.role === 'student') {
    const { enrolledStudents, ...studentCourse } = publicCourse;
    return res.json(studentCourse);
  }
  return res.json(publicCourse);
}));

app.get('/api/v1/faculty/courses/:courseId/roster', requireAuth, requireRole('instructor'), asyncRoute(async (req, res) => {
  const courseId = req.params.courseId;
  if (DEMO_MODE) {
    const course = courseCatalog.find((item) => item.id === courseId);
    if (!course) return res.status(404).json({ detail: 'Course not found.' });
    if (!course.facultyIds.includes(req.user.id)) {
      return res.status(403).json({ detail: 'This course is not assigned to the authenticated faculty account.' });
    }
    return res.json([{
      id: 'demo-student-1',
      name: 'Alex Chen',
      email: 'a.chen@university.edu',
      score: 'â€”',
      status: 'No evidence',
      weakArea: 'Not available in demo mode',
      lastActive: 'Not recorded',
    }]);
  }
  if (!isSupabaseConfigured()) {
    return res.status(503).json({ detail: 'Supabase is not configured.' });
  }
  if (!UUID_PATTERN.test(courseId)) {
    return res.status(400).json({ detail: 'A valid course ID is required.' });
  }
  const client = getAdminSupabaseClient();
  const { data: course, error: courseError } = await client
    .from('courses')
    .select('id,institution_id,instructor_id')
    .eq('id', courseId)
    .maybeSingle();
  if (courseError) throw courseError;
  if (!course) return res.status(404).json({ detail: 'Course not found.' });
  if (course.instructor_id !== req.user.id) {
    return res.status(403).json({ detail: 'This course is not assigned to the authenticated faculty account.' });
  }
  if (req.user.institutionId && course.institution_id !== req.user.institutionId) {
    return res.status(403).json({ detail: 'This course is outside the faculty institution.' });
  }
  const { data: enrollments, error: enrollmentError } = await client
    .from('enrollments')
    .select('student_id,status,profiles(id,email,full_name,is_approved,is_active)')
    .eq('course_id', courseId)
    .in('status', ['active', 'enrolled']);
  if (enrollmentError) throw enrollmentError;
  return res.json((enrollments || [])
    .filter((row) => row.profiles?.is_approved === true && row.profiles?.is_active !== false)
    .map((row) => ({
      id: row.student_id,
      name: row.profiles?.full_name || row.profiles?.email || row.student_id,
      email: row.profiles?.email || '',
      score: 'â€”',
      status: 'No evidence',
      weakArea: 'Not recorded',
      lastActive: 'Not recorded',
    }))
    .sort((left, right) => left.name.localeCompare(right.name)));
}));

app.get('/api/v1/me/progress', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  res.json(analytics);
}));

app.get('/api/v1/me/recommendations', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  res.json(recommendations);
}));

app.get('/api/v1/learning-path', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  res.json(learningPath);
}));

app.get('/api/v1/me/tasks', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  res.json(studyTasks.filter((task) => task.ownerId === req.user.id).map(({ ownerId, ...task }) => task));
}));

app.post('/api/v1/me/tasks', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  const { courseId, courseCode, title, dueDate, dueTime, type, priority } = req.body || {};
  if (typeof title !== 'string' || !title.trim() || typeof courseId !== 'string') {
    return res.status(400).json({ detail: 'A title and course ID are required.' });
  }
  
  const task = {
    id: randomUUID(),
    ownerId: req.user.id,
    courseId,
    courseCode: courseCode || '',
    title: title.trim().slice(0, 160),
    dueDate: dueDate || '',
    dueTime: dueTime || '',
    type: type || 'review',
    priority: priority || 'medium',
    completed: false,
  };
  studyTasks.unshift(task);
  const { ownerId, ...publicTask } = task;
  return res.status(201).json(publicTask);
}));

app.patch('/api/v1/me/tasks/:taskId', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const task = studyTasks.find((item) => item.id === req.params.taskId);
  if (!task) return res.status(404).json({ detail: 'Study task not found.' });
  if (task.ownerId !== req.user.id) return res.status(403).json({ detail: 'You do not have permission to update this task.' });
  task.completed = !task.completed;
  return res.json(studyTasks.filter((item) => item.ownerId === req.user.id).map(({ ownerId, ...item }) => item));
}));

app.get('/api/v1/planner/sessions', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  res.json(plannerSessions.filter((session) => session.ownerId === req.user.id).map(({ ownerId, ...session }) => session));
}));

app.post('/api/v1/planner/sessions', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  const { courseId, courseCode, title, date, startTime, durationMinutes, completed, notes, type } = req.body || {};
  if (typeof title !== 'string' || !title.trim() || !Number.isFinite(Number(durationMinutes))) {
    return res.status(400).json({ detail: 'A title and valid duration are required.' });
  }
  
  const session = {
    id: randomUUID(),
    ownerId: req.user.id,
    courseId,
    courseCode,
    title: title.trim().slice(0, 160),
    date,
    startTime,
    durationMinutes: Number(durationMinutes),
    completed: Boolean(completed),
    notes: typeof notes === 'string' ? notes : '',
    type: type || 'review',
  };
  plannerSessions.unshift(session);
  const { ownerId, ...publicSession } = session;
  return res.status(201).json(publicSession);
}));

app.patch('/api/v1/planner/sessions/:sessionId', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const session = plannerSessions.find((item) => item.id === req.params.sessionId);
  if (!session) return res.status(404).json({ detail: 'Planner session not found.' });
  if (session.ownerId !== req.user.id) return res.status(403).json({ detail: 'You do not have permission to update this session.' });
  session.completed = !session.completed;
  return res.json(plannerSessions.filter((item) => item.ownerId === req.user.id).map(({ ownerId, ...item }) => item));
}));

app.post('/api/v1/planner/optimize', requireAuth, requireRole('student'), (_req, res) => {
  return res.status(503).json({ detail: 'AI study planning provider is not configured.' });
});

app.get('/api/v1/courses/:courseId/learning-path', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const courseId = req.params.courseId;
  const list = learningPath.filter((item) => item.courseId === courseId || !item.courseId);
  res.json(list.length ? list : learningPath);
}));

app.get('/api/v1/chat/sessions', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const sessionsForUser = chatSessions
    .filter((session) => session.ownerId === req.user.id)
    .map(({ ownerId, ...session }) => session);
  res.json(sessionsForUser);
}));

app.post('/api/v1/chat/sessions', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  const { title, courseId, courseCode } = req.body || {};
  
  if (courseId && !courseCatalog.some((course) => course.id === courseId)) {
    return res.status(404).json({ detail: 'Course not found.' });
  }
  const session = {
    id: randomUUID(),
    ownerId: req.user.id,
    title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'New Learning Conversation',
    courseId,
    courseCode,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messageCount: 0,
  };
  chatSessions.unshift(session);
  chatMessages[session.id] = [];
  const { ownerId, ...publicSession } = session;
  return res.status(201).json(publicSession);
}));

app.get('/api/v1/chat/sessions/:sessionId/messages', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const { sessionId } = req.params;
  const session = chatSessions.find((item) => item.id === sessionId);
  if (!session) return res.status(404).json({ detail: 'Conversation not found.' });
  if (session && session.ownerId !== req.user.id) {
    return res.status(403).json({ detail: 'You do not have permission to view this conversation.' });
  }
  res.json(chatMessages[sessionId] || []);
}));

app.post('/api/v1/chat/sessions/:sessionId/messages', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  const { content } = req.body || {};

  if (typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ detail: 'Message content is required.' });
  }
  return res.status(503).json({
    detail: 'The AI tutor provider is not configured. Your message was not submitted.',
  });
}));

app.get('/api/v1/assessments', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const filtered = req.query.courseId
    ? assessments.filter((assessment) => assessment.courseId === req.query.courseId)
    : assessments;
  res.json(filtered);
}));

app.get('/api/v1/courses/:courseId/assessments', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  res.json(assessments.filter((assessment) => assessment.courseId === req.params.courseId));
}));

app.get('/api/v1/assessments/:assessmentId', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  
  const assessment = assessments.find((item) => item.id === req.params.assessmentId);
  if (!assessment) {
    return res.status(404).json({ detail: 'Assessment not found.' });
  }
  return res.json(assessment);
}));

app.post('/api/v1/assessments/:assessmentId/submit', requireAuth, requireRole('student'), asyncRoute(async (req, res) => {
  const { assessmentId } = req.params;
  const submission = req.body || {};
  
  const assessment = assessments.find((item) => item.id === assessmentId);

  if (!assessment) {
    return res.status(404).json({ detail: 'Assessment not found.' });
  }

  const answers = submission.answers || {};
  let correctCount = 0;
  const questionResults = assessment.questions.map((question) => {
    const selectedOption = answers[question.id];
    const isCorrect = selectedOption === question.correctOptionIndex;
    if (isCorrect) correctCount += 1;
    return {
      questionId: question.id,
      questionText: question.questionText,
      selectedOption: selectedOption ?? -1,
      correctOption: question.correctOptionIndex,
      isCorrect,
      explanation: question.explanation,
    };
  });

  const percentage = Math.round((correctCount / assessment.questions.length) * 100);
  const passed = percentage >= assessment.passingScore;

  const result = {
    submissionId: `sub_${Date.now()}`,
    assessmentId,
    assessmentTitle: assessment.title,
    courseCode: assessment.courseCode,
    score: correctCount,
    totalQuestions: assessment.questions.length,
    percentage,
    passed,
    completedAt: new Date().toISOString(),
    timeSpentSeconds: submission.timeSpentSeconds || 0,
    topicBreakdown: [{ topic: assessment.topic, score: correctCount, total: assessment.questions.length, percentage }],
    questionResults,
    recommendedFollowUp: {
      topic: assessment.topic,
      reason: passed ? 'Strong performance. Advance to the next concept.' : 'Targeted review suggested before the next assessment.',
      practicePrompt: `Review the concepts behind ${assessment.topic} and practice two short examples before the next quiz.`,
    },
  };

  return res.json(result);
}));

app.post('/api/v1/courses/:courseId/assessments/generate', requireAuth, requireRole('instructor'), (_req, res) => {
  return res.status(503).json({ detail: 'Assessment generation provider is not configured.' });
});

app.post('/api/v1/faculty/assessments/generate', requireAuth, requireRole('instructor'), (_req, res) => {
  return res.status(503).json({ detail: 'Assessment generation provider is not configured.' });
});

app.post('/api/v1/courses/:courseId/assessments', requireAuth, requireRole('instructor'), asyncRoute(async (req, res) => {
  
  const course = courseCatalog.find((item) => item.id === req.params.courseId);
  if (!course) return res.status(404).json({ detail: 'Course not found.' });

  const assessment = req.body || {};
  if (
    typeof assessment.title !== 'string' ||
    !assessment.title.trim() ||
    !Array.isArray(assessment.questions) ||
    assessment.questions.length === 0
  ) {
    return res.status(400).json({ detail: 'Assessment title and at least one question are required.' });
  }

  const storedAssessment = {
    ...assessment,
    id: randomUUID(),
    courseId: course.id,
    courseCode: course.code,
    attemptsCount: 0,
    bestScore: undefined,
  };
  assessments.unshift(storedAssessment);
  return res.status(201).json(storedAssessment);
}));

app.get('/api/v1/documents', requireAuth, asyncRoute(async (req, res) => {
  
  const documents = defaultDocuments
    .filter((document) => document.ownerId === req.user.id)
    .map(({ ownerId, ...document }) => document);
  res.json(documents);
}));

app.get('/api/v1/courses/:courseId/documents', requireAuth, asyncRoute(async (req, res) => {
  
  const documentsForCourse = defaultDocuments.filter(
    (document) => document.courseId === req.params.courseId && document.ownerId === req.user.id
  );
  res.json(documentsForCourse.map(({ ownerId, ...document }) => document));
}));

app.delete('/api/v1/documents/:documentId', requireAuth, asyncRoute(async (req, res) => {
  const { documentId } = req.params;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(documentId)) {
    return res.status(400).json({ detail: 'Invalid document ID.' });
  }

  

  const documentIndex = defaultDocuments.findIndex((document) => document.id === documentId);
  if (documentIndex === -1) {
    return res.status(404).json({ detail: 'Document not found.' });
  }

  if (defaultDocuments[documentIndex].ownerId !== req.user.id) {
    return res.status(403).json({ detail: 'You do not have permission to delete this document.' });
  }

  defaultDocuments.splice(documentIndex, 1);
  return res.json({ success: true });
}));

app.post('/api/v1/courses/:courseId/documents', requireAuth, requireRole('instructor'), uploadRateLimit, upload.single('file'), asyncRoute(async (req, res) => {
  const file = req.file;
  const { course_id: courseIdFromBody } = req.body || {};
  const courseIdUsed = req.params.courseId;

  if (courseIdFromBody && courseIdFromBody !== courseIdUsed) {
    return res.status(400).json({ detail: 'Uploaded course ID does not match the request path.' });
  }
  if (!file) {
    return res.status(400).json({ detail: 'A file upload is required.' });
  }

  const allowedExtensions = ['pdf', 'txt', 'md', 'doc', 'docx'];
  const extension = file.originalname.split('.').pop()?.toLowerCase();
  if (!extension || !allowedExtensions.includes(extension)) {
    return res.status(415).json({ detail: 'Unsupported file type. Allowed: PDF, TXT, MD, DOC, DOCX.' });
  }

  if (file.size > 10 * 1024 * 1024) {
    return res.status(413).json({ detail: 'Uploaded files must be 10 MB or smaller.' });
  }

  

  if (!courseCatalog.some((course) => course.id === courseIdUsed)) {
    return res.status(404).json({ detail: 'Course not found.' });
  }

  const doc = {
    id: `doc_${Date.now()}`,
    courseId: courseIdUsed,
    courseCode: courseCatalog.find((course) => course.id === courseIdUsed)?.code || 'CS 201',
    title: file.originalname,
    fileType: extension === 'pdf' ? 'pdf' : extension === 'txt' ? 'text' : 'markdown',
    fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
    status: 'UPLOADED',
    uploadedAt: 'Just now',
    chunksCount: 0,
    vectorStatus: 'Demo upload metadata only; the file was not persisted or processed.',
    ownerId: req.user.id,
  };

  defaultDocuments.unshift(doc);
  const { ownerId, ...responseDocument } = doc;
  return res.status(202).json(responseDocument);
}));

app.get('/api/v1/lab/problems', requireAuth, requireRole('student'), (_req, res) => {
  if (DEMO_MODE) {
    return res.json([{
      id: 'prob_avl_rot',
      title: 'AVL Tree Left Rotation',
      courseCode: 'CS201',
      topicTag: 'AVL Trees',
      difficulty: 'Medium',
      description: 'Given a right-skewed AVL node, implement the left-rotation step while preserving the binary-search-tree invariant.',
      examples: [{ input: 'node(5, right=node(7, right=node(9)))', output: 'root=7', explanation: 'The old root becomes the left child after rotation.' }],
      constraints: ['O(1) time', 'Do not create duplicate nodes'],
      starterCode: { python: 'def left_rotate(root):\n    pass', javascript: 'function leftRotate(root) {\n}\n', java: 'public static Node leftRotate(Node root) {\n    return null;\n}', cpp: 'Node* leftRotate(Node* root) {\n    return nullptr;\n}', c: 'Node* left_rotate(Node* root) {\n    return NULL;\n}' },
      solutionTemplates: {},
      testCases: [{ id: 'tc-1', input: 'balanced-right-heavy', expected: 'right-child-is-root', isHidden: false }],
      hints: ['Identify the pivot as the right child.', 'Reattach the pivot left subtree to the old root.'],
    }]);
  }
  return res.status(503).json({ detail: 'Coding problem content is unavailable in this environment.' });
});

app.post('/api/v1/lab/execute', requireAuth, requireRole('student'), (_req, res) => {
  return res.status(503).json({ detail: 'A secure code execution provider is not configured.' });
});

app.use('/api/v1', (_req, res) => {
  res.status(404).json({ detail: 'API endpoint not found.' });
});

if (existsSync(path.join(frontendBuildPath, 'index.html'))) {
  app.use(express.static(frontendBuildPath, { index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(frontendBuildPath, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ detail: 'Uploaded files must be 10 MB or smaller.' });
  }
  if (isSupabaseSchemaUnavailable(err)) {
    return res.status(503).json({
      detail: 'This feature is unavailable until its Supabase migration is applied.',
      code: 'FEATURE_UNAVAILABLE',
    });
  }
  console.error('API request failed:', err?.code || 'internal_error');
  return res.status(err?.status || 500).json({
    detail: err?.status ? err.message : 'Internal server error.',
  });
});

app.listen(port, () => {
  console.log(`Student Agent AI API running on http://localhost:${port}`);
  if (!DEMO_MODE && !isSupabaseConfigured()) {
    console.warn('Supabase is not configured; authenticated API requests will return HTTP 503.');
  }
});

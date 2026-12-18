const DEMO_ACCOUNT_ENV = {
  student: { prefix: 'PUBLIC_DEMO_STUDENT', idEnv: 'PUBLIC_DEMO_STUDENT_ID' },
  instructor: { prefix: 'PUBLIC_DEMO_FACULTY', idEnv: 'PUBLIC_DEMO_FACULTY_ID' },
  admin: { prefix: 'PUBLIC_DEMO_ADMIN', idEnv: 'PILOT_ADMIN_ID' },
};

const PROFILE_ROLE = {
  student: 'student',
  instructor: 'faculty',
  admin: 'admin',
};

const SAFE_PUBLIC_DEMO_POST_PATHS = new Set([
  '/auth/demo-login',
  '/auth/logout',
  '/agents/tutor',
  '/agents/faculty/recommendations',
]);

export function isPublicDemoWriteBlocked(method, path, enabled) {
  if (!enabled || ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return false;
  return !(method.toUpperCase() === 'POST' && SAFE_PUBLIC_DEMO_POST_PATHS.has(path));
}

export function isPublicDemoPrivateChatRead(method, path, enabled) {
  return enabled
    && method.toUpperCase() === 'GET'
    && (path === '/chat/sessions' || /^\/chat\/sessions\/[^/]+\/messages$/.test(path));
}

export function createPublicDemoLoginHandler({ getAdminSupabaseClient, env = process.env }) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');

    if (env.PUBLIC_DEMO_LOGIN_ENABLED !== 'true') {
      return res.status(404).json({ detail: 'Public demo login is unavailable.' });
    }

    const role = req.body?.role;
    const accountConfig = typeof role === 'string' && Object.hasOwn(DEMO_ACCOUNT_ENV, role)
      ? DEMO_ACCOUNT_ENV[role]
      : null;
    const institutionId = env.PILOT_INSTITUTION_ID?.trim();
    const accountId = accountConfig ? env[accountConfig.idEnv]?.trim() : '';
    const email = accountConfig ? env[`${accountConfig.prefix}_EMAIL`]?.trim().toLowerCase() : '';
    if (!accountConfig || !institutionId || !accountId || !email) {
      return res.status(503).json({ detail: 'Public demo login is not configured for this role.' });
    }

    const admin = getAdminSupabaseClient();
    const { data: authData, error: authError } = await admin.auth.admin.getUserById(accountId);
    if (authError || !authData?.user
      || authData.user.id !== accountId
      || authData.user.email?.toLowerCase() !== email
      || !authData.user.email_confirmed_at) {
      return res.status(503).json({ detail: 'Public demo login is temporarily unavailable.' });
    }

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('id, email, role, institution_id, is_approved, is_active')
      .eq('id', accountId)
      .maybeSingle();
    if (profileError || !profile
      || profile.id !== accountId
      || profile.email?.toLowerCase() !== email
      || profile.role !== PROFILE_ROLE[role]
      || profile.institution_id !== institutionId
      || profile.is_approved !== true
      || profile.is_active !== true) {
      return res.status(503).json({ detail: 'Public demo login is temporarily unavailable.' });
    }

    const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email,
    });
    const tokenHash = linkData?.properties?.hashed_token;
    if (linkError || linkData?.user?.id !== accountId
      || typeof tokenHash !== 'string' || !tokenHash
      || linkData.properties.verification_type !== 'magiclink') {
      return res.status(503).json({ detail: 'Public demo login is temporarily unavailable.' });
    }

    return res.json({ tokenHash, type: 'magiclink' });
  };
}

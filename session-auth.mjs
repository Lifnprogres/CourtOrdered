import crypto from 'node:crypto';
import { normalizeCounty, normalizeStateCode } from './src/course-state-gate.mjs';

export const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;

export function sessionCookieOptions(base) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: String(base || '').startsWith('https:'),
    maxAge: sessionLifetimeMs,
  };
}

export function originRejected(req, { base, demo, allowedOrigins = [] } = {}) {
  if (!req || req.method === 'GET') return false;
  const origin = req.headers?.origin;
  if (!origin) return false;
  if ([base, ...allowedOrigins].includes(origin)) return false;
  return !(demo && origin === 'http://localhost:5173');
}

export function passwordMatches(user, password, hashPassword) {
  if (!user?.password || !user.salt || typeof password !== 'string' || password.length > 200) return false;
  let actual;
  let expected;
  try {
    actual = Buffer.from(user.password, 'hex');
    expected = Buffer.from(hashPassword(password, user.salt), 'hex');
  } catch {
    return false;
  }
  if (actual.length === 0 || actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function mountLockFreeAuth(app, {
  storage, throttle, err, base, demo, hashPassword, allowedOrigins = [],
}) {
  const cookieOptions = sessionCookieOptions(base);
  const clearOptions = { httpOnly: true, sameSite: 'lax', secure: cookieOptions.secure };

  async function issueLogin(req, res, user) {
    const token = crypto.randomBytes(32).toString('hex');
    await storage.createSession(token, user.id, Date.now() + sessionLifetimeMs);
    await storage.upsertProfile(user);
    res.cookie('co', token, cookieOptions);
    const account = {
      name: user.name,
      email: user.email,
      admin: user.admin === true,
      googleLinked: typeof user.googleSubject === 'string' && user.googleSubject.length > 0,
    };
    const courtOrderState = normalizeStateCode(user.courtOrderState);
    if (courtOrderState) {
      account.courtOrderState = courtOrderState;
      const county = normalizeCounty(user.courtOrderCounty);
      if (county) account.courtOrderCounty = county;
    }
    res.json(account);
  }

  app.post('/api/login', (req, res, next) => {
    if (originRejected(req, { base, demo, allowedOrigins })) return err(res, 'Origin not allowed', 403);
    return throttle(req, res, next);
  }, async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const user = await storage.readUserByEmail(email);
      if (!passwordMatches(user, req.body?.password, hashPassword)) return err(res, 'Invalid login', 401);
      await issueLogin(req, res, user);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/logout', async (req, res, next) => {
    try {
      if (originRejected(req, { base, demo, allowedOrigins })) return err(res, 'Origin not allowed', 403);
      const token = (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
      const removed = token ? await storage.deleteSession(token) : false;
      if (token && !removed) await storage.deleteLegacySession(token);
      res.clearCookie('co', clearOptions);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  return { issueLogin };
}

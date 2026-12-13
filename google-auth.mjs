import crypto from 'node:crypto';
import { apiErrorLogFields } from './api-error.mjs';
import { googleFinishLocation } from './src/storefront-return.mjs';

const cookieName = 'co_google_flow';
const flowLifetime = 10 * 60 * 1000;
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const random = () => crypto.randomBytes(32).toString('base64url');

export function googleAuthEnabled(base, env = process.env) {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim() && String(base || '').startsWith('https:'));
}

export function googleRequestSkipsState(req) {
  if (!req || req.method !== 'GET') return false;
  const path = req.path || '';
  if (path === '/auth/google/callback') return true;
  return path === '/auth/google' && req.query?.link !== '1';
}

function safeProviderCode(value) {
  const code = String(value || '').slice(0, 40);
  return /^[a-z0-9_]+$/i.test(code) ? code : 'unknown';
}

export function mountGoogleAuth(app, { base, storage, throttle }) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const enabled = googleAuthEnabled(base);
  const callback = base.replace(/\/$/, '') + '/api/auth/google/callback';
  const cookieOptions = { path: '/api/auth/google', httpOnly: true, secure: true, sameSite: 'lax' };
  const sign = value => crypto.createHmac('sha256', clientSecret).update(value).digest('base64url');
  const finish = (res, status) => {
    res.redirect(303, googleFinishLocation(res.locals?.googleLocale, status));
  };
  const sessionCookie = { httpOnly: true, secure: true, sameSite: 'lax', maxAge: sessionLifetime };

  function reject(res, reason, extra = {}) {
    const fields = { reason: String(reason).slice(0, 60) };
    if (extra.name) fields.name = String(extra.name).slice(0, 80);
    if (extra.code !== undefined && extra.code !== null && extra.code !== '') fields.code = String(extra.code).slice(0, 40);
    if (Number.isInteger(extra.status)) fields.status = extra.status;
    console.error('Google sign-in failed', fields);
    return finish(res, 'failed');
  }

  async function openSession(res, user) {
    const sessionToken = crypto.randomBytes(32).toString('hex');
    await storage.createSession(sessionToken, user.id, Date.now() + sessionLifetime);
    await storage.upsertProfile(user);
    res.cookie('co', sessionToken, sessionCookie);
  }

  app.get('/api/auth/google', throttle, (req, res) => {
    const locale = req.query.lang === 'es' ? 'es' : 'en';
    res.locals.googleLocale = locale;
    if (!enabled) return finish(res, 'unavailable');
    const linking = req.query.link === '1';
    if (linking && !req.user) return finish(res, 'sign-in-first');
    const state = random();
    const verifier = random();
    const data = Buffer.from(JSON.stringify({
      state, verifier, expires: Date.now() + flowLifetime, linkUser: linking ? req.user.id : null, locale
    })).toString('base64url');
    res.cookie(cookieName, data + '.' + sign(data), { ...cookieOptions, maxAge: flowLifetime });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: clientId, redirect_uri: callback, response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256'
    }).toString();
    return res.redirect(url.toString());
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    res.clearCookie(cookieName, cookieOptions);
    if (!enabled) return finish(res, 'unavailable');
    try {
      const header = req.headers.cookie || '';
      const hasFlow = /(?:^|; )co_google_flow=/.test(header);
      const match = header.match(/(?:^|; )co_google_flow=([\w-]+)\.([\w-]{43})(?:;|$)/);
      if (!match) return reject(res, hasFlow ? 'bad_signature' : 'missing_cookie');
      if (match[1].length > 1024) return reject(res, 'bad_signature');
      const expected = Buffer.from(sign(match[1]));
      const actual = Buffer.from(match[2]);
      if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return reject(res, 'bad_signature');
      let flow;
      try {
        flow = JSON.parse(Buffer.from(match[1], 'base64url').toString());
      } catch {
        return reject(res, 'bad_signature');
      }
      if (!flow || typeof flow !== 'object') return reject(res, 'bad_signature');
      res.locals.googleLocale = flow.locale === 'es' ? 'es' : 'en';
      if (!(Number(flow.expires) > Date.now())) return reject(res, 'expired_flow');
      if (req.query.state !== flow.state) return reject(res, 'state_mismatch');
      if (typeof req.query.error === 'string' && req.query.error) {
        if (req.query.error === 'access_denied') return finish(res, 'cancelled');
        return reject(res, 'provider_error', { code: safeProviderCode(req.query.error) });
      }
      if (typeof req.query.code !== 'string' || !req.query.code || req.query.code.length > 4096) return reject(res, 'missing_code');

      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(7000), redirect: 'error',
        body: new URLSearchParams({
          code: req.query.code, client_id: clientId, client_secret: clientSecret,
          redirect_uri: callback, grant_type: 'authorization_code', code_verifier: flow.verifier
        })
      });
      if (!tokenResponse.ok) {
        const status = tokenResponse.status;
        await tokenResponse.body?.cancel().catch(() => {});
        return reject(res, 'token_exchange_failed', { status });
      }
      const tokens = await tokenResponse.json();
      if (typeof tokens.access_token !== 'string') return reject(res, 'token_exchange_failed', { status: tokenResponse.status });
      const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: 'Bearer ' + tokens.access_token },
        signal: AbortSignal.timeout(7000), redirect: 'error'
      });
      if (!profileResponse.ok) {
        const status = profileResponse.status;
        await profileResponse.body?.cancel().catch(() => {});
        return reject(res, 'userinfo_failed', { status });
      }
      const profile = await profileResponse.json();
      const email = String(profile.email || '').trim().toLowerCase();
      if (profile.email_verified !== true) return reject(res, 'unverified_email');
      if (typeof profile.sub !== 'string' || !profile.sub || profile.sub.length > 255 ||
          email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) return reject(res, 'invalid_profile');

      if (flow.linkUser) {
        const token = (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
        const session = await storage.getSession(token);
        let status = 'failed';
        await storage.change(async snapshot => {
          const legacy = token ? snapshot.sessions?.[token] : null;
          const legacyOk = legacy?.user === flow.linkUser && Number(legacy.expires) > Date.now();
          const tableOk = session?.user === flow.linkUser;
          const user = snapshot.users[flow.linkUser];
          if ((!legacyOk && !tableOk) || !user) {
            status = 'sign-in-first';
            return false;
          }
          const linked = Object.values(snapshot.users).find(item => item.googleSubject === profile.sub);
          if (user.email !== email || (linked && linked.id !== user.id) ||
              (user.googleSubject && user.googleSubject !== profile.sub)) {
            status = 'link-mismatch';
            return false;
          }
          user.googleSubject = profile.sub;
          status = 'linked';
          await storage.upsertProfile(user);
        });
        if (status === 'failed') return reject(res, 'callback_error');
        return finish(res, status);
      }

      const linked = await storage.readUserByGoogleSubject(profile.sub);
      if (linked) {
        await openSession(res, linked);
        return finish(res, 'success');
      }
      const existingEmail = await storage.readUserByEmail(email);
      if (existingEmail) return finish(res, 'existing');

      let created = null;
      let status = 'failed';
      let sessionToken;
      await storage.change(async snapshot => {
        const users = Object.values(snapshot.users);
        const already = users.find(user => user.googleSubject === profile.sub);
        if (already) {
          created = already;
          status = 'success';
          return false;
        }
        if (users.some(user => user.email === email)) {
          status = 'existing';
          return false;
        }
        created = {
          id: crypto.randomUUID(),
          email,
          name: String(profile.name || email.split('@')[0]).trim().slice(0, 120),
          googleSubject: profile.sub,
          admin: false,
        };
        snapshot.users[created.id] = created;
        status = 'success';
        const token = crypto.randomBytes(32).toString('hex');
        await storage.createSession(token, created.id, Date.now() + sessionLifetime);
        await storage.upsertProfile(created);
        sessionToken = token;
      });
      if (sessionToken) res.cookie('co', sessionToken, sessionCookie);
      else if (status === 'success' && created) await openSession(res, created);
      if (status === 'failed') return reject(res, 'callback_error');
      return finish(res, status);
    } catch (error) {
      console.error('Google sign-in failed', { reason: 'callback_error', ...apiErrorLogFields(error, req) });
      return finish(res, 'failed');
    }
  });
}

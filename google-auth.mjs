import crypto from 'node:crypto';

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

export function mountGoogleAuth(app, { base, storage, throttle }) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const enabled = googleAuthEnabled(base);
  const callback = base.replace(/\/$/, '') + '/api/auth/google/callback';
  const cookieOptions = { path: '/api/auth/google', httpOnly: true, secure: true, sameSite: 'lax' };
  const sign = value => crypto.createHmac('sha256', clientSecret).update(value).digest('base64url');
  const finish = (res, status) => res.redirect(303, '/?google=' + status);
  const sessionCookie = { httpOnly: true, secure: true, sameSite: 'lax', maxAge: sessionLifetime };

  async function openSession(res, user) {
    const sessionToken = crypto.randomBytes(32).toString('hex');
    await storage.createSession(sessionToken, user.id, Date.now() + sessionLifetime);
    await storage.upsertProfile(user);
    res.cookie('co', sessionToken, sessionCookie);
  }

  app.get('/api/auth/google', throttle, (req, res) => {
    if (!enabled) return finish(res, 'unavailable');
    const linking = req.query.link === '1';
    if (linking && !req.user) return finish(res, 'sign-in-first');
    const state = random();
    const verifier = random();
    const data = Buffer.from(JSON.stringify({
      state, verifier, expires: Date.now() + flowLifetime, linkUser: linking ? req.user.id : null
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
      const match = (req.headers.cookie || '').match(/(?:^|; )co_google_flow=([\w-]+)\.([\w-]{43})(?:;|$)/);
      if (!match || match[1].length > 1024 ||
          !crypto.timingSafeEqual(Buffer.from(sign(match[1])), Buffer.from(match[2]))) return finish(res, 'failed');
      const flow = JSON.parse(Buffer.from(match[1], 'base64url').toString());
      if (flow.expires < Date.now() || req.query.state !== flow.state) return finish(res, 'failed');
      if (req.query.error === 'access_denied') return finish(res, 'cancelled');
      if (typeof req.query.code !== 'string' || req.query.code.length > 4096) return finish(res, 'failed');

      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(7000), redirect: 'error',
        body: new URLSearchParams({
          code: req.query.code, client_id: clientId, client_secret: clientSecret,
          redirect_uri: callback, grant_type: 'authorization_code', code_verifier: flow.verifier
        })
      });
      if (!tokenResponse.ok) return finish(res, 'failed');
      const tokens = await tokenResponse.json();
      if (typeof tokens.access_token !== 'string') return finish(res, 'failed');
      const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: 'Bearer ' + tokens.access_token },
        signal: AbortSignal.timeout(7000), redirect: 'error'
      });
      if (!profileResponse.ok) return finish(res, 'failed');
      const profile = await profileResponse.json();
      const email = String(profile.email || '').trim().toLowerCase();
      if (profile.email_verified !== true || typeof profile.sub !== 'string' || !profile.sub ||
          profile.sub.length > 255 || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) return finish(res, 'failed');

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
      return finish(res, status);
    } catch {
      return finish(res, 'failed');
    }
  });
}

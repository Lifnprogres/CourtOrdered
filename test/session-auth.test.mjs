import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { mountGoogleAuth, googleRequestSkipsState } from '../google-auth.mjs';
import { completePasswordReset, issuePasswordReset } from '../password-reset.mjs';
import { mountLockFreeAuth, originRejected, passwordMatches, sessionCookieOptions } from '../session-auth.mjs';
import { createStorage, identityQueryTimeoutMs, identityReadSql, publicIdentity } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');

function queryText(config) {
  return typeof config === 'string' ? config : config.text;
}

test('session cookies, origin checks, and the legacy identity read stay strict', () => {
  assert.deepEqual(sessionCookieOptions('https://courtordered.me'), {
    httpOnly: true, sameSite: 'lax', secure: true, maxAge: 604800000,
  });
  assert.equal(sessionCookieOptions('http://localhost:3001').secure, false);
  assert.equal(originRejected({ method: 'POST', headers: { origin: 'https://evil.example' } }, {
    base: 'https://courtordered.me', demo: false, allowedOrigins: [],
  }), true);
  assert.equal(originRejected({ method: 'POST', headers: {} }, {
    base: 'https://courtordered.me', demo: false,
  }), false);
  assert.equal(originRejected({ method: 'POST', headers: { origin: 'http://localhost:5173' } }, {
    base: 'http://localhost:3001', demo: true,
  }), false);
  assert.equal(identityQueryTimeoutMs, 8000);
  assert.match(identityReadSql, /profile\.email IS NOT NULL/);
  assert.doesNotMatch(identityReadSql, /FOR UPDATE/);
  assert.doesNotMatch(identityReadSql, /password|salt/);
  assert.equal(googleRequestSkipsState({ method: 'GET', path: '/auth/google/callback' }), true);
  assert.equal(googleRequestSkipsState({ method: 'GET', path: '/auth/google', query: {} }), true);
  assert.equal(googleRequestSkipsState({ method: 'GET', path: '/auth/google', query: { link: '1' } }), false);

  const salt = 'salt';
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const hash = (value, used) => crypto.scryptSync(value, used, 64).toString('hex');
  assert.equal(passwordMatches({ password, salt }, 'correct-horse', hash), true);
  assert.equal(passwordMatches({ password, salt }, 'wrong-password', hash), false);
  assert.equal(passwordMatches(null, 'correct-horse', hash), false);

  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const google = fs.readFileSync(path.join(root, 'google-auth.mjs'), 'utf8');
  const reset = fs.readFileSync(path.join(root, 'password-reset.mjs'), 'utf8');
  const mounted = server.indexOf('if(storage.middleware)');
  assert.ok(server.indexOf('mountLockFreeAuth(') < mounted);
  assert.equal(server.includes("app.post('/api/login'"), false);
  assert.equal(server.includes("app.post('/api/logout'"), false);
  assert.match(server, /issueLogin\(req,res,u\)/);
  assert.match(server, /completePasswordReset\(db, storage/);
  assert.match(server, /upsertProfile\(granted\)/);
  assert.match(server, /storage\.resolveUser\(token\)/);
  assert.match(storage, /CREATE TABLE IF NOT EXISTS user_sessions/);
  assert.match(storage, /CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx/);
  assert.match(storage, /CREATE INDEX IF NOT EXISTS user_sessions_expires_at_idx/);
  assert.match(storage, /CREATE TABLE IF NOT EXISTS user_profiles/);
  assert.match(storage, /scope\.getStore\(\)\?\.client \|\| pool/);
  assert.match(storage, /profilesBackfilled/);
  assert.match(storage, /ORDER BY updated_at DESC/);
  assert.match(google, /createSession/);
  assert.doesNotMatch(google, /sessions\[sessionToken\]/);
  assert.match(reset, /deleteUserSessions\(result\.user\.id\)/);
  assert.match(reset, /delete db\.sessions\[sessionToken\]/);
});

test('login, me, logout, google, and password reset avoid the state row lock', async () => {
  const salt = crypto.randomBytes(16).toString('hex');
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const legacy = 'ab'.repeat(32);
  const user = {
    id: 'u1', name: 'Ada Learner', email: 'ada@example.com', password, salt, admin: false, googleSubject: 'google-sub',
  };
  const state = {
    snapshotWrites: 0,
    connects: 0,
    profiles: new Map(),
    sessions: new Map(),
    snapshot: {
      users: { u1: user },
      sessions: { [legacy]: { user: 'u1', expires: Date.now() + 86_400_000 } },
      courses: {},
      orders: {},
    },
  };
  const queries = [];
  let active = 0;
  let scryptWhileBusy = 0;

  function answer(poolName, config) {
    const text = queryText(config);
    const values = typeof config === 'string' ? [] : (config.values || []);
    queries.push({ pool: poolName, text, values, timeout: config?.query_timeout });
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) || /SET LOCAL (lock_timeout|statement_timeout)/.test(text)) return { rowCount: 0, rows: [] };
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/INSERT INTO user_profiles/.test(text) && /jsonb_each/.test(text)) {
      assert.doesNotMatch(text, /FOR UPDATE/);
      for (const [id, account] of Object.entries(state.snapshot.users)) {
        state.profiles.set(id, {
          user_id: id, name: account.name, email: account.email, password: account.password || null,
          salt: account.salt || null, admin: account.admin === true, google_subject: account.googleSubject || null,
        });
      }
      return { rowCount: state.profiles.size, rows: [] };
    }
    if (/INSERT INTO user_profiles/.test(text)) {
      state.profiles.set(values[0], {
        user_id: values[0], name: values[1], email: values[2], password: values[3], salt: values[4],
        admin: values[5] === true, google_subject: values[6] || null,
      });
      return { rowCount: 1, rows: [] };
    }
    if (/INSERT INTO user_sessions/.test(text)) {
      state.sessions.set(values[0], { user_id: values[1], expires_at: String(values[2]) });
      return { rowCount: 1, rows: [] };
    }
    if (/DELETE FROM user_sessions WHERE token/.test(text)) {
      return { rowCount: state.sessions.delete(values[0]) ? 1 : 0, rows: [] };
    }
    if (/DELETE FROM user_sessions WHERE user_id/.test(text)) {
      let removed = 0;
      for (const [token, row] of state.sessions) {
        if (row.user_id === values[0]) {
          state.sessions.delete(token);
          removed += 1;
        }
      }
      return { rowCount: removed, rows: [] };
    }
    if (/FROM user_sessions WHERE token/.test(text)) {
      const row = state.sessions.get(values[0]);
      return row ? { rowCount: 1, rows: [{ user_id: row.user_id, expires_at: row.expires_at }] } : { rowCount: 0, rows: [] };
    }
    if (/FROM user_profiles WHERE user_id/.test(text)) {
      const row = state.profiles.get(values[0]);
      if (!row?.email) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [{ name: row.name, email: row.email, admin: row.admin === true, google_linked: Boolean(row.google_subject) }] };
    }
    if (/FROM user_profiles WHERE email/.test(text)) {
      const row = [...state.profiles.values()].find(item => item.email === values[0]);
      return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
    }
    if (/FROM user_profiles WHERE google_subject/.test(text)) {
      const row = [...state.profiles.values()].find(item => item.google_subject === values[0]);
      return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
    }
    if (/jsonb_each\(snapshot -> 'users'\)/.test(text)) {
      assert.doesNotMatch(text, /FOR UPDATE/);
      assert.equal(config.query_timeout, 8000);
      let found = null;
      if (text.includes('googleSubject')) {
        found = Object.entries(state.snapshot.users).find(([, account]) => account.googleSubject === values[0]);
      } else if (text.includes('user_entry.key')) {
        const account = state.snapshot.users[values[0]];
        found = account ? [values[0], account] : null;
      } else {
        found = Object.entries(state.snapshot.users).find(([, account]) => account.email === values[0]);
      }
      if (!found) return { rowCount: 0, rows: [] };
      const [id, account] = found;
      return { rowCount: 1, rows: [{
        id, name: account.name, email: account.email, password: account.password, salt: account.salt,
        admin: account.admin === true, google_subject: account.googleSubject || null,
      }] };
    }
    if (text === identityReadSql) {
      assert.equal(config.query_timeout, 8000);
      const account = publicIdentity(state.snapshot, values[0], Number(values[1]));
      if (!account) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [{ name: account.name, email: account.email, admin: account.admin, google_linked: account.googleLinked }] };
    }
    if (/#-\s+ARRAY\['sessions'/.test(text)) {
      const existed = Boolean(state.snapshot.sessions?.[values[0]]);
      if (existed) delete state.snapshot.sessions[values[0]];
      return { rowCount: existed ? 1 : 0, rows: [] };
    }
    if (/FOR UPDATE/.test(text)) return { rowCount: 1, rows: [{ snapshot: state.snapshot }] };
    if (/SET snapshot = \$1/.test(text)) {
      state.snapshotWrites += 1;
      state.snapshot = values[0];
      return { rowCount: 1, rows: [] };
    }
    if (/SELECT snapshot FROM/.test(text)) return { rowCount: 1, rows: [{ snapshot: state.snapshot }] };
    throw new Error('unexpected query on ' + poolName + ': ' + text);
  }

  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config, params) {
      if (typeof config === 'string') config = { text: config, values: params };
      active += 1;
      const result = answer(this.name, config);
      active -= 1;
      return Promise.resolve(result);
    }
    async connect() {
      state.connects += 1;
      const pool = this;
      return { query: (config, params) => pool.query(config, params), release() {} };
    }
  }

  const previousUrl = process.env.DATABASE_URL;
  const previousClient = process.env.GOOGLE_CLIENT_ID;
  const previousSecret = process.env.GOOGLE_CLIENT_SECRET;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  process.env.GOOGLE_CLIENT_ID = 'google-client';
  process.env.GOOGLE_CLIENT_SECRET = 'google-secret';
  let storage;
  let httpServer;
  const originalFetch = global.fetch;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-sessions-unused.json'), state.snapshot, undefined, { Pool });
    assert.equal(queries.some(query => /FOR UPDATE/.test(query.text)), false);
    assert.equal(state.profiles.get('u1').email, 'ada@example.com');
    const backfill = queries.find(query => /INSERT INTO user_profiles/.test(query.text) && /jsonb_each/.test(query.text));
    assert.equal(backfill.pool, 'courtordered');

    const events = [];
    const hashPassword = (value, used) => {
      if (active !== 0) scryptWhileBusy += 1;
      events.push('scrypt');
      return crypto.scryptSync(value, used, 64).toString('hex');
    };
    const err = (res, message, status = 400) => res.status(status).json({ error: message });
    let limited = false;
    function throttle(req, res, next) {
      events.push('throttle');
      if (req.headers['x-limit'] === '1') {
        limited = true;
        return err(res, 'Try again in one minute', 429);
      }
      next();
    }
    const app = express();
    app.use(express.json());
    const base = 'https://courtordered.me';
    mountLockFreeAuth(app, {
      storage, throttle, err, base, demo: true, hashPassword, allowedOrigins: [],
    });
    app.get('/api/me', async (req, res, next) => {
      try {
        const token = (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
        res.json(await storage.readIdentity(token));
      } catch (error) {
        next(error);
      }
    });
    mountGoogleAuth(app, { base, storage, throttle: (_req, _res, next) => next() });
    httpServer = await new Promise(resolve => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    const url = 'http://127.0.0.1:' + httpServer.address().port;

    const blockedOrigin = await fetch(url + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse' }),
    });
    assert.equal(blockedOrigin.status, 403);
    assert.equal((await blockedOrigin.json()).error, 'Origin not allowed');
    assert.equal(events.includes('throttle'), false);
    assert.equal(events.includes('scrypt'), false);

    const mark = queries.length;
    const throttled = await fetch(url + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Limit': '1', Origin: base },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse' }),
    });
    assert.equal(throttled.status, 429);
    assert.equal(limited, true);
    assert.equal(queries.length, mark);
    assert.equal(events.includes('scrypt'), false);

    const wrong = await fetch(url + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ email: 'ada@example.com', password: 'nope-nope' }),
    });
    assert.equal(wrong.status, 401);
    assert.equal(state.sessions.size, 0);
    assert.equal(scryptWhileBusy, 0);

    const beforeLogin = queries.length;
    const connectsBeforeLogin = state.connects;
    const loggedIn = await fetch(url + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse' }),
    });
    const loginBody = await loggedIn.json();
    assert.equal(loggedIn.status, 200);
    assert.equal(loginBody.email, 'ada@example.com');
    assert.equal(loginBody.password, undefined);
    assert.equal(loginBody.googleLinked, true);
    const setCookie = loggedIn.headers.getSetCookie?.().join('\n') || loggedIn.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Secure/i);
    const token = setCookie.match(/co=([a-f0-9]{64})/)?.[1];
    assert.equal(token?.length, 64);
    const loginQueries = queries.slice(beforeLogin);
    assert.equal(loginQueries.some(query => /FOR UPDATE/.test(query.text)), false);
    assert.equal(loginQueries.some(query => /SET snapshot = \$1/.test(query.text)), false);
    assert.equal(loginQueries.some(query => /courtordered_state/.test(query.text)), false);
    assert.equal(loginQueries.some(query => query.pool === 'courtordered-read' && /FROM user_profiles WHERE email/.test(query.text)), true);
    assert.equal(loginQueries.some(query => query.pool === 'courtordered' && /INSERT INTO user_sessions/.test(query.text)), true);
    assert.deepEqual(events.filter(event => event === 'scrypt' || event === 'read'), ['scrypt', 'scrypt']);
    assert.equal(scryptWhileBusy, 0);
    assert.equal(state.connects, connectsBeforeLogin);

    const beforeMe = queries.length;
    const me = await fetch(url + '/api/me', { headers: { Cookie: 'co=' + token } });
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), { name: 'Ada Learner', email: 'ada@example.com', admin: false, googleLinked: true });
    const meQueries = queries.slice(beforeMe);
    assert.equal(meQueries.some(query => query.text === identityReadSql), false);
    assert.equal(meQueries.some(query => /courtordered_state|FOR UPDATE/.test(query.text)), false);
    assert.equal(meQueries.every(query => query.pool === 'courtordered-read'), true);

    user.admin = true;
    await storage.upsertProfile(user);
    const adminMe = await (await fetch(url + '/api/me', { headers: { Cookie: 'co=' + token } })).json();
    assert.equal(adminMe.admin, true);

    const legacyMe = await (await fetch(url + '/api/me', { headers: { Cookie: 'co=' + legacy } })).json();
    assert.equal(legacyMe.email, 'ada@example.com');
    assert.equal(queries.some(query => query.text === identityReadSql && query.timeout === 8000), true);

    const loggedOut = await fetch(url + '/api/logout', {
      method: 'POST',
      headers: { Origin: base, Cookie: 'co=' + token },
    });
    assert.equal(loggedOut.status, 200);
    assert.match(loggedOut.headers.get('set-cookie') || '', /co=/);
    assert.equal(state.sessions.has(token), false);
    assert.equal(queries.some(query => /FOR UPDATE/.test(query.text)), false);
    assert.equal(state.snapshotWrites, 0);
    assert.equal(await (await fetch(url + '/api/me', { headers: { Cookie: 'co=' + token } })).json(), null);

    const connectsBeforeLegacy = state.connects;
    const legacyOut = await fetch(url + '/api/logout', {
      method: 'POST',
      headers: { Cookie: 'co=' + legacy },
    });
    assert.equal(legacyOut.status, 200);
    assert.equal(state.connects > connectsBeforeLegacy, true);
    assert.equal(state.snapshot.sessions[legacy], undefined);
    assert.equal(state.snapshotWrites, 0);
    assert.equal(queries.some(query => /SET LOCAL lock_timeout/.test(query.text)), true);
    assert.equal(await (await fetch(url + '/api/me', { headers: { Cookie: 'co=' + legacy } })).json(), null);

    const again = await fetch(url + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse' }),
    });
    const againToken = (again.headers.getSetCookie?.().join('\n') || again.headers.get('set-cookie') || '').match(/co=([a-f0-9]{64})/)?.[1];
    state.snapshot.sessions.other = { user: 'u2', expires: Date.now() + 86_400_000 };
    state.sessions.set('ee'.repeat(32), { user_id: 'u2', expires_at: String(Date.now() + 86_400_000) });
    state.snapshot.passwordResets = {};
    const resetToken = issuePasswordReset(state.snapshot, 'u1');
    const reset = await completePasswordReset(state.snapshot, storage, resetToken, 'new-password-9', hashPassword);
    assert.equal(reset.ok, true);
    assert.equal(state.snapshot.sessions.other.user, 'u2');
    assert.equal(state.sessions.has('ee'.repeat(32)), true);
    assert.equal(state.sessions.has(againToken), false);
    assert.equal(queries.some(query => /DELETE FROM user_sessions WHERE user_id/.test(query.text) && /FOR UPDATE/.test(query.text)), false);
    assert.equal(state.profiles.get('u1').password, hashPassword('new-password-9', state.profiles.get('u1').salt));
    const oldPassword = await fetch(url + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse' }),
    });
    assert.equal(oldPassword.status, 401);
    const newPassword = await fetch(url + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ada@example.com', password: 'new-password-9' }),
    });
    assert.equal(newPassword.status, 200);

    state.profiles.delete('u1');
    const changes = { count: 0 };
    const originalChange = storage.change.bind(storage);
    storage.change = async (...args) => {
      changes.count += 1;
      return originalChange(...args);
    };
    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, json: async () => ({ access_token: 'access-token' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, json: async () => ({ email: 'ada@example.com', email_verified: true, sub: 'google-sub', name: 'Ada Learner' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const beforeGoogle = queries.length;
    const start = await fetch(url + '/api/auth/google', { redirect: 'manual' });
    assert.equal(start.status, 302);
    const flow = (start.headers.getSetCookie?.().join('\n') || start.headers.get('set-cookie') || '').match(/co_google_flow=([^;]+)/)?.[1];
    const oauth = new URL(start.headers.get('location'), base);
    const callback = await fetch(url + '/api/auth/google/callback?code=auth-code&state=' + oauth.searchParams.get('state'), {
      redirect: 'manual',
      headers: { Cookie: 'co_google_flow=' + flow },
    });
    assert.equal(callback.status, 303);
    assert.match(callback.headers.get('location') || '', /google=success/);
    const googleCookie = (callback.headers.getSetCookie?.().join('\n') || callback.headers.get('set-cookie') || '').match(/co=([a-f0-9]{64})/)?.[1];
    assert.equal(googleCookie?.length, 64);
    assert.equal(state.snapshot.sessions[googleCookie], undefined);
    assert.equal(state.sessions.has(googleCookie), true);
    assert.equal(changes.count, 0);
    const googleQueries = queries.slice(beforeGoogle);
    assert.equal(googleQueries.some(query => /FOR UPDATE|SET snapshot = \$1/.test(query.text)), false);
    assert.equal(googleQueries.some(query => /jsonb_each/.test(query.text)), true);
    const googleMe = await (await fetch(url + '/api/me', { headers: { Cookie: 'co=' + googleCookie } })).json();
    assert.equal(googleMe.email, 'ada@example.com');
    assert.equal(googleMe.googleLinked, true);

    state.profiles.delete('u1');
    delete state.snapshot.users.u1;
    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) return { ok: true, json: async () => ({ access_token: 'access-token' }) };
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, json: async () => ({ email: 'new@example.com', email_verified: true, sub: 'new-sub', name: 'New Learner' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const started = await fetch(url + '/api/auth/google', { redirect: 'manual' });
    assert.equal(started.status, 302);
    const flowCookie = (started.headers.getSetCookie?.().join('\n') || started.headers.get('set-cookie') || '').match(/co_google_flow=([^;]+)/)?.[1];
    const nextUrl = new URL(started.headers.get('location'), base);
    const created = await fetch(url + '/api/auth/google/callback?code=auth-code&state=' + nextUrl.searchParams.get('state'), {
      redirect: 'manual',
      headers: { Cookie: 'co_google_flow=' + flowCookie },
    });
    assert.match(created.headers.get('location') || '', /google=success/);
    const createdToken = (created.headers.getSetCookie?.().join('\n') || created.headers.get('set-cookie') || '').match(/co=([a-f0-9]{64})/)?.[1];
    assert.equal(state.sessions.has(createdToken), true);
    assert.equal(state.snapshot.sessions[createdToken], undefined);
    assert.equal(Object.values(state.snapshot.users).some(account => account.email === 'new@example.com' && account.googleSubject === 'new-sub'), true);
    assert.equal(changes.count, 1);
  } finally {
    global.fetch = originalFetch;
    if (httpServer) await new Promise(resolve => httpServer.close(resolve));
    await storage?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    if (previousClient === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = previousClient;
    if (previousSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = previousSecret;
  }
});

test('register and password reset share one snapshot transaction', async () => {
  const baseSnapshot = {
    users: {
      u1: { id: 'u1', name: 'Ada', email: 'ada@example.com', password: 'old', salt: 'salt', admin: false },
    },
    sessions: {},
    courses: {},
    orders: {},
  };
  const committed = { profiles: new Map(), sessions: new Map() };
  let tx = null;
  let held = 0;
  let armed = false;
  let maxHeld = 0;
  const checkoutLog = [];
  const queries = [];

  function normalize(config, params) {
    if (typeof config === 'string') return { text: config, values: params || [] };
    return { text: config.text, values: config.values || [] };
  }

  function profileRow(values) {
    return {
      user_id: values[0], name: values[1], email: values[2], password: values[3], salt: values[4],
      admin: values[5] === true, google_subject: values[6] || null, updated_at: Date.now(),
    };
  }

  function answer(config, transactional) {
    const { text, values } = normalize(config);
    queries.push(text);
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    const visible = transactional && tx ? tx : committed;
    if (text === 'BEGIN') {
      tx = { profiles: new Map(committed.profiles), sessions: new Map(committed.sessions) };
      return { rowCount: 0, rows: [] };
    }
    if (text === 'COMMIT') {
      if (tx) {
        committed.profiles = tx.profiles;
        committed.sessions = tx.sessions;
      }
      tx = null;
      return { rowCount: 0, rows: [] };
    }
    if (text === 'ROLLBACK' || /SET LOCAL (lock_timeout|statement_timeout)/.test(text)) {
      if (text === 'ROLLBACK') tx = null;
      return { rowCount: 0, rows: [] };
    }
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|jsonb_typeof\(snapshot/.test(text)) {
      if (/jsonb_typeof/.test(text)) {
        return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
      }
      return { rowCount: 0, rows: [] };
    }
    if (/INSERT INTO user_profiles/.test(text) && /jsonb_each/.test(text)) {
      for (const [id, account] of Object.entries(baseSnapshot.users)) {
        committed.profiles.set(id, {
          user_id: id, name: account.name, email: account.email, password: account.password, salt: account.salt,
          admin: account.admin === true, google_subject: account.googleSubject || null, updated_at: 1,
        });
      }
      return { rowCount: committed.profiles.size, rows: [] };
    }
    if (/INSERT INTO user_profiles/.test(text)) {
      visible.profiles.set(values[0], profileRow(values));
      return { rowCount: 1, rows: [] };
    }
    if (/INSERT INTO user_sessions/.test(text)) {
      visible.sessions.set(values[0], { user_id: values[1], expires_at: String(values[2]) });
      return { rowCount: 1, rows: [] };
    }
    if (/DELETE FROM user_sessions WHERE user_id/.test(text)) {
      let removed = 0;
      for (const [token, row] of visible.sessions) {
        if (row.user_id === values[0]) {
          visible.sessions.delete(token);
          removed += 1;
        }
      }
      return { rowCount: removed, rows: [] };
    }
    if (/FROM user_profiles WHERE email/.test(text)) {
      const rows = [...committed.profiles.values()].filter(row => row.email === values[0]);
      rows.sort((left, right) => right.updated_at - left.updated_at);
      return rows[0] ? { rowCount: 1, rows: [rows[0]] } : { rowCount: 0, rows: [] };
    }
    if (/FOR UPDATE/.test(text) || /SELECT snapshot FROM/.test(text)) {
      return { rowCount: 1, rows: [{ snapshot: structuredClone(baseSnapshot) }] };
    }
    if (/SET snapshot = \$1/.test(text)) {
      Object.assign(baseSnapshot, values[0]);
      return { rowCount: 1, rows: [] };
    }
    throw new Error('unexpected query: ' + text);
  }

  function enter(write, kind) {
    if (!write) return;
    held += 1;
    if (held > maxHeld) maxHeld = held;
    if (armed) checkoutLog.push(kind);
  }
  function leave(write) {
    if (write) held -= 1;
  }

  class Pool {
    constructor(config) {
      this.name = config.application_name;
      this.write = config.application_name === 'courtordered';
    }
    on() {}
    async end() {}
    query(config, params) {
      const query = normalize(config, params);
      enter(this.write, 'query');
      try { return Promise.resolve(answer(query, false)); }
      finally { leave(this.write); }
    }
    async connect() {
      enter(this.write, 'connect');
      let released = false;
      return {
        query: (config, params) => Promise.resolve(answer(normalize(config, params), true)),
        release: () => {
          if (!released) {
            released = true;
            leave(this.write);
          }
        },
      };
    }
  }

  function arm() {
    armed = true;
    checkoutLog.length = 0;
    maxHeld = held;
  }

  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  let httpServer;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-tx-unused.json'), baseSnapshot, undefined, { Pool });
    assert.equal(held, 0);
    const beforeLookup = queries.length;
    assert.equal(await storage.readUserByEmail('nobody@example.com'), null);
    const lookup = queries.slice(beforeLookup);
    assert.equal(lookup.some(text => /jsonb_each/.test(text)), false);
    assert.equal(lookup.some(text => /ORDER BY updated_at DESC/.test(text) && /LIMIT 1/.test(text)), true);
    committed.profiles.set('older', {
      user_id: 'older', name: 'Older', email: 'dup@example.com', password: 'old', salt: 'salt',
      admin: false, google_subject: null, updated_at: 1,
    });
    committed.profiles.set('newer', {
      user_id: 'newer', name: 'Newer', email: 'dup@example.com', password: 'new', salt: 'salt',
      admin: true, google_subject: null, updated_at: 5,
    });
    assert.equal((await storage.readUserByEmail('dup@example.com')).name, 'Newer');

    committed.sessions.set('cd'.repeat(32), { user_id: 'u1', expires_at: String(Date.now() + 60_000) });
    const app = express();
    app.use(express.json());
    app.use('/api', storage.middleware);
    app.post('/api/register', async (req, res, next) => {
      try {
        const user = { id: 'reg', name: 'Reg', email: 'reg@example.com', password: 'hash', salt: 'salt', admin: false };
        storage.db.users[user.id] = user;
        storage.save();
        await storage.createSession('11'.repeat(32), user.id, Date.now() + 60_000);
        await storage.upsertProfile(user);
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    });
    app.post('/api/password/reset', async (req, res, next) => {
      try {
        storage.db.users.u1.password = 'reset-hash';
        await storage.deleteUserSessions('u1');
        await storage.upsertProfile(storage.db.users.u1);
        storage.save();
        res.json({ ok: true });
      } catch (error) {
        next(error);
      }
    });
    app.post('/api/fail', async (req, res, next) => {
      try {
        const user = { id: 'bad', name: 'Bad', email: 'bad@example.com', password: 'hash', salt: 'salt', admin: false };
        storage.db.users[user.id] = user;
        storage.save();
        await storage.createSession('22'.repeat(32), user.id, Date.now() + 60_000);
        await storage.upsertProfile(user);
        res.status(500).json({ error: 'nope' });
      } catch (error) {
        next(error);
      }
    });
    httpServer = await new Promise(resolve => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    const url = 'http://127.0.0.1:' + httpServer.address().port;

    arm();
    const registered = await fetch(url + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(registered.status, 200);
    assert.deepEqual(checkoutLog, ['connect']);
    assert.equal(maxHeld, 1);
    assert.equal(committed.sessions.get('11'.repeat(32))?.user_id, 'reg');
    assert.equal(committed.profiles.get('reg')?.email, 'reg@example.com');
    assert.equal(baseSnapshot.users.reg.email, 'reg@example.com');

    arm();
    const failed = await fetch(url + '/api/fail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(failed.status, 500);
    assert.deepEqual(checkoutLog, ['connect']);
    assert.equal(maxHeld, 1);
    assert.equal(committed.sessions.has('22'.repeat(32)), false);
    assert.equal(committed.profiles.has('bad'), false);
    assert.equal(baseSnapshot.users.bad, undefined);

    arm();
    const reset = await fetch(url + '/api/password/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(reset.status, 200);
    assert.deepEqual(checkoutLog, ['connect']);
    assert.equal(maxHeld, 1);
    assert.equal(committed.sessions.has('cd'.repeat(32)), false);
    assert.equal(committed.profiles.get('u1').password, 'reset-hash');

    arm();
    await assert.rejects(() => storage.change(async () => {
      await storage.createSession('33'.repeat(32), 'u1', Date.now() + 60_000);
      await storage.upsertProfile({ id: 'ghost', name: 'Ghost', email: 'ghost@example.com', password: 'hash', salt: 'salt', admin: false });
      throw new Error('boom');
    }), /boom/);
    assert.deepEqual(checkoutLog, ['connect']);
    assert.equal(maxHeld, 1);
    assert.equal(committed.sessions.has('33'.repeat(32)), false);
    assert.equal(committed.profiles.has('ghost'), false);
    assert.equal(held, 0);
  } finally {
    if (httpServer) await new Promise(resolve => httpServer.close(resolve));
    await storage?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});

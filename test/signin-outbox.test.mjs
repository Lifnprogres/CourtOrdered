import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { configureEmail } from '../email.mjs';
import { mountGoogleAuth } from '../google-auth.mjs';
import { mountSupport } from '../support.mjs';
import { createStorage, readsWithoutState } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');

function queryText(config) {
  return typeof config === 'string' ? config : config.text;
}

function assertNoSecrets(value, secrets) {
  const text = JSON.stringify(value);
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false, secret);
  }
}

test('health, course bullets, and the email poll stay off the state row', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const email = fs.readFileSync(path.join(root, 'email.mjs'), 'utf8');
  const google = fs.readFileSync(path.join(root, 'google-auth.mjs'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/design/store.css'), 'utf8');
  const sections = fs.readFileSync(path.join(root, 'src/design/storefront/StorefrontSections.jsx'), 'utf8');
  const storefront = fs.readFileSync(path.join(root, 'src/Storefront.jsx'), 'utf8');
  const mounted = server.indexOf('if(storage.middleware)');
  const healthAt = server.indexOf("app.get('/api/health'");
  assert.ok(healthAt !== -1 && healthAt < mounted);
  assert.match(server.slice(healthAt, healthAt + 220), /res\.json\(\{ ok: true \}\)/);
  assert.equal(readsWithoutState({ method: 'GET', path: '/health' }), true);
  assert.equal(readsWithoutState({ method: 'POST', path: '/health' }), false);

  const due = storage.slice(storage.indexOf('const emailOutboxDueSql'), storage.indexOf('const evidenceTableSql'));
  assert.match(storage, /CREATE TABLE IF NOT EXISTS email_outbox/);
  assert.match(due, /FROM email_outbox/);
  assert.doesNotMatch(due, /FOR UPDATE|courtordered_state/);
  assert.doesNotMatch(email, /storage\.change|snapshot\.emailOutbox|FOR UPDATE/);
  assert.match(email, /peekDueEmail\(now\)/);
  assert.match(email, /setInterval\(\(\) => \{ void deliver\(\); \}, 5000\)/);
  assert.match(email, /emailFailureFields/);

  for (const reason of ['missing_cookie', 'bad_signature', 'expired_flow', 'state_mismatch', 'missing_code', 'token_exchange_failed', 'userinfo_failed', 'unverified_email', 'invalid_profile', 'callback_error']) {
    assert.match(google, new RegExp(reason));
  }
  assert.ok(storage.indexOf('ALTER TABLE email_outbox ALTER COLUMN body_html DROP NOT NULL') > storage.indexOf('CREATE TABLE IF NOT EXISTS email_outbox'));
  assert.match(storage, /body_html text,/);
  assert.doesNotMatch(storage, /body_html text NOT NULL/);
  assert.match(storage, /NULLIF\(item\.value->>'html', ''\)/);
  assert.match(google, /apiErrorLogFields/);
  assert.doesNotMatch(google, /console\.error\([^)]*tokens|console\.error\([^)]*access_token|console\.error\([^)]*profile\.email/);

  assert.match(main, /serviceWorker\.getRegistrations/);
  assert.match(main, /registration\.unregister\(\)/);
  assert.doesNotMatch(main, /serviceWorker\.register/);
  assert.match(main, /href=\{'\/api\/auth\/google' \+ \(locale === 'es' \? '\?lang=es' : ''\)\} target="_self"/);
  assert.match(css, /\.course-includes \{[\s\S]*?margin:\s*12px 0 14px;/);
  assert.match(css, /\.course-includes \{[\s\S]*?padding-left:\s*1\.5rem;/);
  assert.match(css, /list-style:\s*disc outside/);
  assert.doesNotMatch(css, /store-info-panel > ul/);
  assert.match(sections, /className="course-includes"/);
  assert.match(storefront, /className="course-includes"/);
  assert.match(sections, /Downloadable certificate with verification code/);
});

test('empty email polls and google failures log safe reasons without locking state', async () => {
  const previous = {
    ENABLE_EMAIL: process.env.ENABLE_EMAIL,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    DATABASE_URL: process.env.DATABASE_URL,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    ZELLE_RECIPIENT: process.env.ZELLE_RECIPIENT,
  };
  const queries = [];
  const logged = [];
  const originalError = console.error;
  const originalFetch = global.fetch;
  console.error = (...args) => { logged.push(args); };
  let storage;
  let httpServer;
  process.env.ENABLE_EMAIL = 'true';
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.EMAIL_FROM = 'CourtOrdered <notify@courtordered.me>';
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  process.env.ZELLE_RECIPIENT = 'pay@courtordered.me';
  process.env.GOOGLE_CLIENT_ID = 'google-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret';

  const outboxInserts = [];
  const state = {
    snapshot: {
      users: { owner: { id: 'owner', name: 'Owner', email: 'owner@example.com', admin: false } },
      sessions: {},
      courses: {},
      orders: {},
      supportThreads: {
        thread1: {
          id: 'thread1', owner: 'owner', subject: 'Hours', status: 'unread',
          updatedAt: '2026-01-01T00:00:00.000Z',
          messages: [{ id: 'm1', time: '2026-01-01T00:00:00.000Z', body: 'Hello', sender: 'client', author: 'Owner' }],
        },
      },
    },
  };
  const outboxColumns = [
    ['id', true], ['sender', true], ['recipient', true], ['subject', true],
    ['body_text', true], ['body_html', false], ['attempts', true], ['next_at', false],
  ];
  function answer(config) {
    const text = queryText(config);
    const values = typeof config === 'string' ? [] : (config.values || []);
    queries.push(text);
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) || /SET LOCAL (lock_timeout|statement_timeout)/.test(text)) return { rowCount: 0, rows: [] };
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot -> 'users'\)/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/FOR UPDATE/.test(text) || /SELECT snapshot FROM/.test(text)) {
      return { rowCount: 1, rows: [{ snapshot: state.snapshot }] };
    }
    if (/SET snapshot = \$1/.test(text)) {
      state.snapshot = values[0];
      return { rowCount: 1, rows: [] };
    }
    if (/FROM email_outbox/.test(text)) {
      assert.doesNotMatch(text, /courtordered_state|FOR UPDATE/);
      return { rowCount: 0, rows: [] };
    }
    if (/INSERT INTO email_outbox/.test(text)) {
      assert.doesNotMatch(text, /courtordered_state|FOR UPDATE/);
      outboxColumns.forEach(([column, required], index) => {
        if (required && (values[index] === null || values[index] === undefined)) {
          const error = new Error('null value in column "' + column + '" of relation "email_outbox" violates not-null constraint');
          error.code = '23502';
          throw error;
        }
      });
      outboxInserts.push(values);
      return { rowCount: 1, rows: [] };
    }
    if (/UPDATE email_outbox/.test(text) || /DELETE FROM email_outbox/.test(text)) {
      assert.doesNotMatch(text, /courtordered_state|FOR UPDATE/);
      return { rowCount: 1, rows: [] };
    }
    throw new Error('unexpected query: ' + text);
  }

  function normalize(config, params) {
    return typeof config === 'string' ? { text: config, values: params || [] } : config;
  }

  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config, params) { return Promise.resolve(answer(normalize(config, params))); }
    async connect() {
      return { query: (config, params) => Promise.resolve(answer(normalize(config, params))), release() {} };
    }
  }

  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-outbox-unused.json'), {
      users: {}, sessions: {}, courses: {}, orders: {},
    }, undefined, { Pool });
    const mailer = configureEmail(storage, 'https://courtordered.me');
    storage.change = async () => { throw new Error('courtordered_state lock'); };
    const beforePoll = queries.length;
    await mailer.poll();
    await mailer.poll();
    const pollQueries = queries.slice(beforePoll);
    assert.equal(pollQueries.length, 2);
    assert.equal(pollQueries.every(sql => /FROM email_outbox/.test(sql) && !/courtordered_state|FOR UPDATE/.test(sql)), true);

    const beforeEnqueue = queries.length;
    assert.equal(await mailer.enqueue('welcome', 'ada@example.com'), true);
    assert.equal(await mailer.enqueue('passwordReset', 'ada@example.com'), false);
    const enqueued = queries.slice(beforeEnqueue);
    assert.equal(enqueued.length, 1);
    assert.match(enqueued[0], /INSERT INTO email_outbox/);
    assert.doesNotMatch(enqueued[0], /courtordered_state|FOR UPDATE/);
    assert.equal(outboxInserts[0][5], null);

    await assert.rejects(
      () => storage.enqueueEmail({ id: 'bad', from: null, to: 'ada@example.com', subject: 'Subject', text: 'Hello', html: '<p>Hi</p>', attempts: 0, next: 1 }),
      error => error.code === '23502',
    );

    const mailApp = express();
    mailApp.use(express.json());
    mailApp.use('/api', storage.middleware);
    mailApp.post('/api/register', async (req, res, next) => {
      try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const user = { id: 'reg-user', name: 'Reg User', email, admin: false };
        storage.db.users[user.id] = user;
        await mailer.enqueue('welcome', user.email);
        storage.save();
        res.status(201).json({ ok: true });
      } catch (error) {
        if (!res.headersSent) next(error);
      }
    });
    mountSupport(mailApp, storage.db, storage.save, mailer.enqueue);
    mailApp.use((error, req, res, next) => {
      if (res.headersSent) return next(error);
      res.status(500).json({ error: error.code || 'failed' });
    });
    httpServer = await new Promise(resolve => {
      const server = mailApp.listen(0, '127.0.0.1', () => resolve(server));
    });
    const mailUrl = 'http://127.0.0.1:' + httpServer.address().port;
    const registered = await fetch(mailUrl + '/api/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'new.student@example.com' }),
    });
    assert.equal(registered.status, 201, await registered.clone().text());
    const replied = await fetch(mailUrl + '/api/admin/support/thread1/reply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Thanks for writing. We can help with the listed hours.' }),
    });
    assert.equal(replied.status, 200, await replied.clone().text());
    const welcomeRows = outboxInserts.filter(values => values[3] === 'Welcome to CourtOrdered.me');
    const supportRows = outboxInserts.filter(values => values[3] === 'You have a support reply');
    assert.equal(welcomeRows.length, 2);
    assert.equal(supportRows.length, 1);
    assert.equal(welcomeRows.every(values => values[5] === null), true);
    assert.equal(supportRows[0][5], null);
    assert.equal(supportRows[0][2], 'owner@example.com');

    assert.equal(await mailer.enqueue('payment', 'ada@example.com'), true);
    const order = { id: 'ord', amount: 800, course: { title: 'Anger Management', hours: 8 }, paymentCode: 'ABC123', paymentLocale: 'en' };
    assert.equal(await mailer.enqueue('zelleOrder', 'ada@example.com', order), true);
    const paymentRow = outboxInserts.find(values => values[3] === 'Your enrollment is ready');
    const zelleRow = outboxInserts.find(values => String(values[3]).includes('Zelle order'));
    assert.match(paymentRow[5], /Open My Classes/);
    assert.match(zelleRow[5], /Pay here/);

    const payloads = [];
    global.fetch = async (resource, init) => {
      if (String(resource).includes('api.resend.com')) {
        payloads.push(JSON.parse(init.body));
        return { ok: true, status: 200, body: { cancel: async () => {} } };
      }
      return originalFetch(resource, init);
    };
    async function deliverStored(values) {
      storage.peekDueEmail = async () => ({ id: values[0], attempts: 0, firstAttempt: null });
      storage.claimEmail = async () => ({
        id: values[0], from: values[1], to: values[2], subject: values[3], text: values[4], html: values[5],
      });
      const before = payloads.length;
      await mailer.poll();
      return payloads[before];
    }
    const plain = await deliverStored(welcomeRows[0]);
    const blank = await deliverStored([welcomeRows[0][0], welcomeRows[0][1], welcomeRows[0][2], welcomeRows[0][3], welcomeRows[0][4], '']);
    const rich = await deliverStored(paymentRow);
    const zelle = await deliverStored(zelleRow);
    assert.equal(Object.hasOwn(plain, 'html'), false);
    assert.equal(Object.hasOwn(blank, 'html'), false);
    assert.match(rich.html, /Open My Classes/);
    assert.match(zelle.html, /Pay here/);
    global.fetch = originalFetch;
    await new Promise(resolve => httpServer.close(resolve));
    httpServer = null;

    const leak = 'learner@example.com';
    const token = 'super-secret-token-value-0123456789abcd';
    const failure = new Error('delivery failed for ' + leak + ' Bearer ' + token + ' ' + process.env.RESEND_API_KEY);
    failure.name = 'ResendError';
    failure.code = 'ECONNRESET';
    failure.status = 502;
    storage.peekDueEmail = async () => { throw failure; };
    logged.length = 0;
    await mailer.poll();
    assert.equal(logged.length, 1);
    assert.equal(logged[0][0], 'Transactional email delivery attempt failed');
    assert.deepEqual(logged[0][1], { name: 'ResendError', code: 'ECONNRESET', status: 502 });
    assertNoSecrets(logged, [leak, token, process.env.RESEND_API_KEY, 'courtordered:courtordered']);

    const recipient = 'private.learner@example.com';
    const body = 'secret-body-text';
    let completed = false;
    storage.peekDueEmail = async () => ({ id: 'm1', attempts: 0, firstAttempt: null });
    storage.claimEmail = async () => ({
      id: 'm1', from: process.env.EMAIL_FROM, to: recipient, subject: 'Welcome', text: body, html: '<p>' + body + '</p>',
    });
    storage.completeEmail = async () => { completed = true; };
    global.fetch = async () => ({ ok: false, status: 429, body: { cancel: async () => {} } });
    logged.length = 0;
    await mailer.poll();
    assert.equal(completed, false);
    assert.deepEqual(logged, [['Transactional email provider returned', { status: 429 }]]);
    assertNoSecrets(logged, [recipient, body, process.env.RESEND_API_KEY]);
    global.fetch = originalFetch;

    const secret = process.env.GOOGLE_CLIENT_SECRET;
    const accounts = { users: {}, sessions: {} };
    const calls = { change: 0, session: 0 };
    const googleStore = {
      async readUserByGoogleSubject(sub) {
        return Object.values(accounts.users).find(user => user.googleSubject === sub) || null;
      },
      async readUserByEmail(email) {
        return Object.values(accounts.users).find(user => user.email === email) || null;
      },
      async getSession() { return null; },
      async createSession(token, userId) {
        calls.session += 1;
        accounts.sessions[token] = userId;
      },
      async upsertProfile() {},
      async change(fn) {
        calls.change += 1;
        await fn(accounts);
      },
    };
    const app = express();
    mountGoogleAuth(app, {
      base: 'https://courtordered.me',
      storage: googleStore,
      throttle: (_req, _res, next) => next(),
    });
    httpServer = await new Promise(resolve => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    const url = 'http://127.0.0.1:' + httpServer.address().port;
    const flowCookie = ({ state = 'state-1', verifier = 'verifier-1', expires = Date.now() + 60_000 } = {}) => {
      const data = Buffer.from(JSON.stringify({ state, verifier, expires, linkUser: null })).toString('base64url');
      const signature = crypto.createHmac('sha256', secret).update(data).digest('base64url');
      return { cookie: data + '.' + signature, state };
    };
    const callback = (query, cookie) => fetch(url + '/api/auth/google/callback?' + query, {
      redirect: 'manual',
      headers: cookie ? { cookie: 'co_google_flow=' + cookie } : {},
    });
    const googleLogs = () => logged.filter(entry => entry[0] === 'Google sign-in failed');
    const secrets = [
      leak, recipient, body, token, secret, process.env.RESEND_API_KEY,
      'leaky-auth-code', 'private.user@example.com', 'hidden.reason@example.com',
      'access-token-value-should-not-leak-0123456789',
    ];

    logged.length = 0;
    const missing = await callback('code=leaky-auth-code', '');
    assert.equal(missing.status, 303);
    assert.match(missing.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'missing_cookie');

    const valid = flowCookie();
    const badSig = valid.cookie.slice(0, -1) + (valid.cookie.endsWith('a') ? 'b' : 'a');
    const bad = await callback('code=leaky-auth-code&state=' + valid.state, badSig);
    assert.match(bad.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'bad_signature');

    const expired = flowCookie({ expires: Date.now() - 1000 });
    const expiredResponse = await callback('code=leaky-auth-code&state=' + expired.state, expired.cookie);
    assert.match(expiredResponse.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'expired_flow');

    const mismatch = await callback('code=leaky-auth-code&state=other-state', valid.cookie);
    assert.match(mismatch.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'state_mismatch');

    const denied = await callback('error=access_denied&state=' + valid.state, valid.cookie);
    assert.match(denied.headers.get('location') || '', /google=cancelled/);
    assert.equal(googleLogs().some(entry => entry[1].reason === 'provider_error'), false);

    const provider = await callback('error=server_error&error_description=hidden.reason@example.com&state=' + valid.state, valid.cookie);
    assert.match(provider.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'provider_error');
    assert.equal(googleLogs().at(-1)[1].code, 'server_error');

    const noCode = await callback('state=' + valid.state, valid.cookie);
    assert.equal(googleLogs().at(-1)[1].reason, 'missing_code');

    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: false, status: 401, body: { cancel: async () => {} } };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const tokenFailed = await callback('code=leaky-auth-code&state=' + valid.state, valid.cookie);
    assert.match(tokenFailed.headers.get('location') || '', /google=failed/);
    assert.deepEqual(googleLogs().at(-1)[1], { reason: 'token_exchange_failed', status: 401 });

    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: false, status: 503, body: { cancel: async () => {} } };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const userinfoFailed = await callback('code=leaky-auth-code&state=' + valid.state, valid.cookie);
    assert.match(userinfoFailed.headers.get('location') || '', /google=failed/);
    assert.deepEqual(googleLogs().at(-1)[1], { reason: 'userinfo_failed', status: 503 });

    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ email: 'private.user@example.com', email_verified: false, sub: 'google-sub', name: 'Ada' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const unverified = await callback('code=leaky-auth-code&state=' + valid.state, valid.cookie);
    assert.match(unverified.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'unverified_email');

    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ email: 'not-an-email', email_verified: true, sub: 'google-sub', name: 'Ada' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const malformedFlow = flowCookie({ state: 'malformed-state' });
    const malformed = await callback('code=leaky-auth-code&state=' + malformedFlow.state, malformedFlow.cookie);
    assert.match(malformed.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'invalid_profile');
    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ email: 'ada@example.com', email_verified: true, sub: '', name: 'Ada' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const missingSubFlow = flowCookie({ state: 'missing-sub-state' });
    const missingSub = await callback('code=leaky-auth-code&state=' + missingSubFlow.state, missingSubFlow.cookie);
    assert.match(missingSub.headers.get('location') || '', /google=failed/);
    assert.equal(googleLogs().at(-1)[1].reason, 'invalid_profile');

    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ email: 'private.user@example.com', email_verified: true, sub: 'google-sub', name: 'Ada' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    googleStore.readUserByGoogleSubject = async () => {
      const error = new Error('lookup failed for private.user@example.com Bearer ' + token);
      error.name = 'QueryFailedError';
      error.code = '55P03';
      error.status = 503;
      throw error;
    };
    const brokenFlow = flowCookie({ state: 'broken-state' });
    const broken = await callback('code=leaky-auth-code&state=' + brokenFlow.state, brokenFlow.cookie);
    assert.match(broken.headers.get('location') || '', /google=failed/);
    const callbackLog = googleLogs().at(-1)[1];
    assert.equal(callbackLog.reason, 'callback_error');
    assert.equal(callbackLog.name, 'QueryFailedError');
    assert.equal(callbackLog.code, '55P03');
    assert.equal(callbackLog.status, 503);
    assertNoSecrets(logged, secrets);

    googleStore.readUserByGoogleSubject = async sub => Object.values(accounts.users).find(user => user.googleSubject === sub) || null;
    accounts.users.u1 = { id: 'u1', email: 'ada@example.com', name: 'Ada Learner', admin: false, googleSubject: 'google-sub' };
    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ email: 'ada@example.com', email_verified: true, sub: 'google-sub', name: 'Ada Learner' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const beforeSuccess = googleLogs().length;
    const changesBefore = calls.change;
    const existingFlow = flowCookie({ state: 'existing-state' });
    const existing = await callback('code=auth-code&state=' + existingFlow.state, existingFlow.cookie);
    assert.equal(existing.status, 303);
    assert.match(existing.headers.get('location') || '', /google=success/);
    assert.equal(googleLogs().length, beforeSuccess);
    assert.equal(calls.change, changesBefore);
    assert.equal(calls.session, 1);
    const existingCookie = (existing.headers.getSetCookie?.().join('\n') || existing.headers.get('set-cookie') || '').match(/co=([a-f0-9]{64})/)?.[1];
    assert.equal(existingCookie?.length, 64);
    assert.equal(accounts.sessions[existingCookie], 'u1');

    delete accounts.users.u1.googleSubject;
    const emailFlow = flowCookie({ state: 'email-state' });
    const existingEmail = await callback('code=auth-code&state=' + emailFlow.state, emailFlow.cookie);
    assert.match(existingEmail.headers.get('location') || '', /google=existing/);
    assert.equal(calls.change, changesBefore);
    assert.equal(googleLogs().length, beforeSuccess);

    accounts.users = {};
    const newFlow = flowCookie({ state: 'new-state' });
    global.fetch = async (resource, init) => {
      const target = String(resource);
      if (target.startsWith(url)) return originalFetch(resource, init);
      if (target.includes('oauth2.googleapis.com/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-token-value-should-not-leak-0123456789' }) };
      }
      if (target.includes('openidconnect.googleapis.com')) {
        return { ok: true, status: 200, json: async () => ({ email: 'new.learner@example.com', email_verified: true, sub: 'new-sub', name: 'New Learner' }) };
      }
      throw new Error('unexpected fetch ' + target);
    };
    const created = await callback('code=auth-code&state=' + newFlow.state, newFlow.cookie);
    assert.match(created.headers.get('location') || '', /google=success/);
    assert.equal(calls.change, changesBefore + 1);
    assert.equal(Object.values(accounts.users).some(user => user.email === 'new.learner@example.com' && user.googleSubject === 'new-sub'), true);
    const createdCookie = (created.headers.getSetCookie?.().join('\n') || created.headers.get('set-cookie') || '').match(/co=([a-f0-9]{64})/)?.[1];
    assert.equal(accounts.sessions[createdCookie], Object.values(accounts.users)[0].id);
    assert.equal(googleLogs().length, beforeSuccess);
    assertNoSecrets(logged, [...secrets, 'new.learner@example.com', 'ada@example.com']);
  } finally {
    console.error = originalError;
    global.fetch = originalFetch;
    if (httpServer) await new Promise(resolve => httpServer.close(resolve));
    await storage?.close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

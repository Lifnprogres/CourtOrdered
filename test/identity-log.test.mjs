import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { handleApiError } from '../api-error.mjs';
import {
  countErrorCode,
  createApiDurationObserver,
  currentIdentitySteps,
  identityCountSql,
  identityCountTimeout,
  identityCountsFromRow,
  logIdentityReadCounts,
  noteSnapshotFallback,
  rememberIdentityStep,
  resetIdentityDiagnosticsForTests,
  routeLogTemplate,
  routeLogTemplates,
  runWithIdentityTiming,
  slowRequestMs,
} from '../identity-log.mjs';
import { createStorage, identityQueryTimeoutMs, identityReadSql } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');
const token = 'ab'.repeat(32);
const otherToken = 'cd'.repeat(32);

function queryText(config) {
  return typeof config === 'string' ? config : config?.text;
}

function withDatabase(run) {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    });
}

function capture(method) {
  const original = console[method];
  const entries = [];
  console[method] = (message, fields) => entries.push({ message, fields });
  return {
    entries,
    restore() { console[method] = original; },
  };
}

test('startup count SQL is read-only and the log keeps only integer counts', async () => {
  assert.equal(slowRequestMs, 2000);
  assert.equal(identityCountTimeout, '5s');
  assert.match(identityCountSql, /FROM courtordered_state/);
  assert.match(identityCountSql, /jsonb_each\(state\.snapshot -> 'sessions'\)/);
  assert.match(identityCountSql, /jsonb_object_keys\(state\.snapshot -> 'users'\)/);
  assert.match(identityCountSql, /NOT EXISTS \(\s*SELECT 1 FROM user_sessions/);
  assert.match(identityCountSql, /NOT EXISTS \(\s*SELECT 1 FROM user_profiles/);
  assert.match(identityCountSql, /WHERE state\.id = 1/);
  assert.match(identityCountSql, /extract\(epoch FROM now\(\)\) \* 1000/);
  assert.match(identityCountSql, /WHEN coalesce\(session\.value ->> 'expires', ''\) ~ '\^\[0-9\]\+\(\[\.\]\[0-9\]\+\)\?\$'/);
  assert.doesNotMatch(identityCountSql, /\b(insert|update|delete|alter|drop|create|grant|truncate|copy)\b/i);
  assert.doesNotMatch(identityCountSql, /email|password|googleSubject|->'name'|->>'name'/i);

  const poisoned = {
    legacy_snapshot_sessions: '4',
    users_missing_profile: '0',
    user_sessions: '10',
    active_user_sessions: '7',
    user_profiles: '8',
    snapshot_users: '9',
    email: 'ada@example.com',
    name: 'Ada Learner',
    token,
  };
  assert.deepEqual(identityCountsFromRow(poisoned), {
    legacySnapshotSessions: 4,
    usersMissingProfile: 0,
    userSessions: 10,
    activeUserSessions: 7,
    userProfiles: 8,
    snapshotUsers: 9,
  });
  assert.equal(identityCountsFromRow({ ...poisoned, user_sessions: 'ada@example.com' }), null);
  assert.equal(identityCountsFromRow({ ...poisoned, active_user_sessions: -1 }), null);
  assert.equal(countErrorCode(Object.assign(new Error('canceling statement for ada@example.com'), { code: '57014' })), 'STATEMENT_TIMEOUT');
  assert.equal(countErrorCode(new Error('Query read timeout')), 'QUERY_READ_TIMEOUT');
  assert.equal(countErrorCode(Object.assign(new Error('nope'), { code: 'ada@example.com' })), 'unknown');

  const logged = capture('log');
  const failed = capture('error');
  const statements = [];
  let released = 0;
  const readPool = {
    async connect() {
      return {
        async query(config) {
          const text = queryText(config);
          statements.push(text);
          if (text === identityCountSql) return { rows: [poisoned] };
          return { rows: [] };
        },
        release() { released += 1; },
      };
    },
  };
  try {
    await logIdentityReadCounts(readPool);
    assert.deepEqual(statements, [
      'BEGIN READ ONLY',
      "SET LOCAL statement_timeout = '5s'",
      identityCountSql,
      'COMMIT',
    ]);
    assert.equal(released, 1);
    assert.equal(logged.entries.length, 1);
    assert.equal(logged.entries[0].message, 'Identity read counts');
    const fields = logged.entries[0].fields;
    assert.deepEqual(Object.keys(fields), [
      'legacySnapshotSessions', 'usersMissingProfile', 'userSessions',
      'activeUserSessions', 'userProfiles', 'snapshotUsers',
    ]);
    for (const value of Object.values(fields)) assert.equal(Number.isInteger(value), true);
    const serialized = JSON.stringify(logged.entries[0]);
    assert.equal(serialized.includes('@'), false);
    assert.equal(serialized.includes('Ada'), false);
    assert.equal(serialized.includes(token), false);
    assert.equal(failed.entries.length, 0);
  } finally {
    logged.restore();
    failed.restore();
  }
});

test('a failed startup count logs only an error code', async () => {
  const logged = capture('log');
  const failed = capture('error');
  const secret = 'ada@example.com';
  let released = 0;
  const readPool = {
    async connect() {
      return {
        async query(config) {
          const text = queryText(config);
          if (text === 'BEGIN READ ONLY') return { rows: [] };
          if (String(text).startsWith('SET LOCAL')) return { rows: [] };
          const error = new Error('canceling statement due to statement timeout for ' + secret + ' token=' + token);
          error.code = '57014';
          throw error;
        },
        release() { released += 1; },
      };
    },
  };
  try {
    await logIdentityReadCounts(readPool);
    assert.equal(released, 1);
    assert.equal(logged.entries.length, 0);
    assert.equal(failed.entries.length, 1);
    assert.equal(failed.entries[0].message, 'Identity read counts failed');
    assert.deepEqual(failed.entries[0].fields, { code: 'STATEMENT_TIMEOUT' });
    const serialized = JSON.stringify(failed.entries);
    assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes(token), false);
    assert.equal(serialized.includes('statement timeout'), false);
  } finally {
    logged.restore();
    failed.restore();
  }
});

test('identity counts run on the read pool after profile backfill settles', async () => {
  await withDatabase(async () => {
    const queries = [];
    class Pool {
      constructor(config) { this.name = config.application_name; }
      on() {}
      async end() {}
      query(config) {
        queries.push({ pool: this.name, text: queryText(config) });
        return Promise.resolve(answer(queryText(config)));
      }
      async connect() {
        const pool = this;
        return {
          query(config) {
            queries.push({ pool: pool.name, text: queryText(config) });
            return Promise.resolve(answer(queryText(config)));
          },
          release() {},
        };
      }
    }
    function answer(text) {
      if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
        return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
      }
      if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 1, rows: [] };
      if (/jsonb_typeof\(snapshot/.test(text)) {
        return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
      }
      if (text === 'BEGIN' || text === 'BEGIN READ ONLY' || text === 'COMMIT' || text === 'ROLLBACK' || text.startsWith('SET LOCAL')) {
        return { rowCount: 0, rows: [] };
      }
      if (text === identityCountSql) {
        return {
          rowCount: 1,
          rows: [{
            legacy_snapshot_sessions: '1',
            users_missing_profile: '2',
            user_sessions: '3',
            active_user_sessions: '1',
            user_profiles: '4',
            snapshot_users: '6',
          }],
        };
      }
      throw new Error('unexpected query: ' + text);
    }
    const logged = capture('log');
    let storage;
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-identity-counts.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      const backfillAt = queries.findIndex(query => /INSERT INTO user_profiles/.test(query.text) && /jsonb_each/.test(query.text));
      assert.ok(backfillAt >= 0);
      assert.equal(queries[backfillAt].pool, 'courtordered');
      await storage.logIdentityReadCounts();
      const countAt = queries.findIndex(query => query.text === identityCountSql);
      assert.ok(countAt > backfillAt);
      assert.equal(queries[countAt].pool, 'courtordered-read');
      assert.deepEqual(queries.slice(countAt - 2, countAt + 2).map(query => query.text), [
        'BEGIN READ ONLY',
        "SET LOCAL statement_timeout = '5s'",
        identityCountSql,
        'COMMIT',
      ]);
      assert.equal(queries.slice(countAt - 2, countAt + 2).every(query => query.pool === 'courtordered-read'), true);
      const counts = logged.entries.find(entry => entry.message === 'Identity read counts');
      const backfill = logged.entries.find(entry => entry.message === 'Profile backfill');
      assert.ok(counts);
      assert.ok(backfill);
      assert.equal(backfill.fields.step, 'profile_backfill');
      assert.equal(backfill.fields.pool, 'write');
      assert.equal(Number.isInteger(backfill.fields.elapsedMs), true);
      assert.equal(JSON.stringify(backfill).includes('@'), false);
      assert.deepEqual(counts.fields, {
        legacySnapshotSessions: 1,
        usersMissingProfile: 2,
        userSessions: 3,
        activeUserSessions: 1,
        userProfiles: 4,
        snapshotUsers: 6,
      });
    } finally {
      logged.restore();
      await storage?.close();
    }
  });
});

function identityPool(state) {
  const queries = [];
  function answer(poolName, config) {
    const text = queryText(config);
    queries.push({ pool: poolName, text, timeout: config?.query_timeout, values: config?.values });
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 1, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)( READ ONLY)?$/.test(text) || text.startsWith('SET LOCAL')) return { rowCount: 0, rows: [] };
    if (/FROM user_sessions WHERE token/.test(text)) {
      if (state.failStep === 'user_sessions') return state.reject();
      return state.session ? { rowCount: 1, rows: [state.session] } : { rowCount: 0, rows: [] };
    }
    if (/FROM user_profiles WHERE user_id/.test(text)) {
      if (state.failStep === 'user_profiles') return state.reject();
      return state.profile ? { rowCount: 1, rows: [state.profile] } : { rowCount: 0, rows: [] };
    }
    if (/jsonb_each\(snapshot -> 'users'\)/.test(text)) {
      if (state.failStep === 'snapshot_user') return state.reject();
      return state.snapshotUser ? { rowCount: 1, rows: [state.snapshotUser] } : { rowCount: 0, rows: [] };
    }
    if (text === identityReadSql) {
      if (state.failStep === 'snapshot_session') return state.reject();
      return state.legacy ? { rowCount: 1, rows: [state.legacy] } : { rowCount: 0, rows: [] };
    }
    throw new Error('unexpected query on ' + poolName + ': ' + text);
  }
  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config) { return Promise.resolve(answer(this.name, config)); }
    async connect() {
      const pool = this;
      return { query: config => pool.query(config), release() {} };
    }
  }
  return { Pool, queries };
}

function apiResult(error, url = '/api/me?token=' + token) {
  const req = { method: 'GET', originalUrl: url };
  const res = {
    headersSent: false,
    locals: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  handleApiError(error, req, res, () => {});
  return res;
}

test('a timeout in each identity step logs that step, the read pool, and elapsedMs', async () => {
  resetIdentityDiagnosticsForTests();
  const state = {
    failStep: '',
    session: null,
    profile: null,
    snapshotUser: null,
    legacy: null,
    reject() {
      return new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Query read timeout')), 40);
      });
    },
  };
  const { Pool, queries } = identityPool(state);
  await withDatabase(async () => {
    const logged = capture('error');
    let storage;
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-identity-steps.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      const cases = [
        {
          step: 'user_sessions',
          fallback: false,
          prepare() { state.session = null; },
        },
        {
          step: 'snapshot_session',
          fallback: true,
          prepare() { state.session = null; },
        },
        {
          step: 'user_profiles',
          fallback: false,
          prepare() {
            state.session = { user_id: 'u1', expires_at: Date.now() + 60_000 };
          },
        },
        {
          step: 'snapshot_user',
          fallback: true,
          prepare() {
            state.session = { user_id: 'u1', expires_at: Date.now() + 60_000 };
            state.profile = null;
          },
        },
      ];
      for (const item of cases) {
        state.failStep = item.step;
        item.prepare();
        const before = queries.length;
        await assert.rejects(() => storage.readIdentity(token), /Query read timeout/);
        const failedQuery = queries.slice(before).at(-1);
        assert.equal(failedQuery.pool, 'courtordered-read');
        assert.equal(failedQuery.timeout, identityQueryTimeoutMs);
        assert.equal(JSON.stringify(failedQuery.values || []).includes(token) || item.step !== 'user_sessions', true);
        const error = await storage.readIdentity(token).then(() => { throw new Error('expected timeout'); }, caught => caught);
        logged.entries.length = 0;
        const res = apiResult(error);
        assert.equal(res.statusCode, 503);
        assert.equal(res.body.error, 'Service temporarily unavailable');
        assert.equal(res.body.refId, logged.entries[0].fields.refId);
        assert.equal(Object.hasOwn(res.body, 'step'), false);
        assert.equal(Object.hasOwn(res.body, 'elapsedMs'), false);
        const fields = logged.entries[0].fields;
        assert.equal(logged.entries[0].message, 'API request failed');
        assert.equal(fields.step, item.step);
        assert.equal(fields.pool, 'read');
        assert.equal(Number.isInteger(fields.elapsedMs), true);
        assert.ok(fields.elapsedMs >= 30, 'elapsedMs ' + fields.elapsedMs);
        assert.ok(fields.elapsedMs < 5000);
        assert.equal(fields.timeoutMs, 8000);
        assert.equal(fields.fallback, item.fallback);
        assert.equal(Object.hasOwn(fields, 'found'), false);
        assert.equal(fields.code, 'QUERY_READ_TIMEOUT');
        assert.equal(fields.route, '/api/me');
        const serialized = JSON.stringify(logged.entries);
        assert.equal(serialized.includes(token), false);
        assert.equal(serialized.includes('@'), false);
      }
    } finally {
      logged.restore();
      await storage?.close();
    }
  });
});

test('snapshot_session records whether a legacy session was found', async () => {
  resetIdentityDiagnosticsForTests();
  const state = {
    failStep: '',
    session: null,
    profile: null,
    snapshotUser: null,
    legacy: { name: 'Ada Learner', email: 'ada@example.com', admin: false, google_linked: false },
    reject() { throw new Error('not used'); },
  };
  const { Pool, queries } = identityPool(state);
  const warned = capture('warn');
  await withDatabase(async () => {
    let storage;
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-identity-found.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      let foundSteps;
      const found = await runWithIdentityTiming(async () => {
        const account = await storage.readIdentity(token);
        foundSteps = currentIdentitySteps();
        return account;
      });
      assert.deepEqual(found, { name: 'Ada Learner', email: 'ada@example.com', admin: false, googleLinked: false });
      assert.equal(foundSteps.find(step => step.step === 'snapshot_session').found, true);
      assert.equal(foundSteps.find(step => step.step === 'user_sessions').fallback, false);
      assert.equal(warned.entries.length, 1);
      assert.equal(warned.entries[0].message, 'Identity snapshot fallback');
      assert.deepEqual(warned.entries[0].fields, {
        step: 'snapshot_session', count: 1, pool: 'read', foundCount: 1, missingCount: 0,
      });

      state.legacy = null;
      const before = queries.length;
      let missingSteps;
      const missing = await runWithIdentityTiming(async () => {
        const account = await storage.readIdentity(otherToken);
        missingSteps = currentIdentitySteps();
        return account;
      });
      assert.equal(missing, null);
      assert.equal(missingSteps.find(step => step.step === 'snapshot_session').found, false);
      assert.equal(queries.slice(before).some(query => query.text === identityReadSql), true);
      assert.equal(warned.entries.length, 1);

      state.session = { user_id: 'u1', expires_at: Date.now() - 1000 };
      const expiredMark = queries.length;
      const expired = await storage.readIdentity(token);
      assert.equal(expired, null);
      const expiredSql = queries.slice(expiredMark).map(query => query.text).join('\n');
      assert.match(expiredSql, /FROM user_sessions/);
      assert.doesNotMatch(expiredSql, /user_profiles|identity|jsonb_each|courtordered_state/);
      assert.equal(queries.slice(expiredMark).some(query => query.text === identityReadSql), false);
    } finally {
      warned.restore();
      await storage?.close();
    }
  });
});

test('snapshot fallback usage is logged at most once a minute per step', () => {
  resetIdentityDiagnosticsForTests();
  const warned = capture('warn');
  try {
    noteSnapshotFallback('snapshot_session', true, 1_000_000);
    noteSnapshotFallback('snapshot_session', false, 1_000_500);
    noteSnapshotFallback('snapshot_user', true, 1_000_500);
    assert.equal(warned.entries.length, 2);
    noteSnapshotFallback('snapshot_session', false, 1_000_000 + 60_000);
    assert.equal(warned.entries.length, 3);
    assert.deepEqual(warned.entries[2].fields, {
      step: 'snapshot_session', count: 3, pool: 'read', foundCount: 1, missingCount: 2,
    });
    const serialized = JSON.stringify(warned.entries);
    assert.equal(serialized.includes('@'), false);
    assert.equal(serialized.includes(token), false);
  } finally {
    warned.restore();
    resetIdentityDiagnosticsForTests();
  }
});

test('slow API logs fire at 2000ms and stay quiet below that', async () => {
  let now = 0;
  const logged = [];
  const observer = createApiDurationObserver({
    now: () => now,
    log: (message, fields) => logged.push({ message, fields }),
  });
  const app = express();
  app.use(observer);
  app.get('/api/me', (req, res) => {
    rememberIdentityStep({
      step: 'snapshot_session', pool: 'read', elapsedMs: 15, timeoutMs: 8000, fallback: true, found: false,
    });
    rememberIdentityStep({
      step: 'user_sessions', pool: 'read', elapsedMs: 4, timeoutMs: 8000, fallback: false,
    });
    now += Number(req.query.cost);
    if (req.query.fail === '1') {
      res.locals.refId = '11111111-1111-4111-8111-111111111111';
      return res.status(503).json({ error: 'Service temporarily unavailable' });
    }
    res.json({ ok: true });
  });
  app.post('/api/login', (_req, res) => {
    now += 2500;
    res.json({ ok: true });
  });
  app.get('/api/auth/google', (_req, res) => {
    now += 2000;
    res.status(302).end();
  });
  app.get('/api/orders', (_req, res) => {
    now += 2000;
    res.json([]);
  });
  app.get('/api/catalog', (_req, res) => {
    now += 9000;
    res.json([]);
  });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const fast = await fetch(base + '/api/me?token=' + token + '&email=ada@example.com&cost=1999');
    assert.equal(fast.status, 200);
    assert.deepEqual(await fast.json(), { ok: true });
    assert.equal(logged.length, 0);

    const slow = await fetch(base + '/api/me?token=' + token + '&email=ada@example.com&cost=2000');
    assert.equal(slow.status, 200);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].message, 'API request slow');
    assert.equal(logged[0].fields.method, 'GET');
    assert.equal(logged[0].fields.route, '/api/me');
    assert.equal(logged[0].fields.status, 200);
    assert.equal(logged[0].fields.elapsedMs, 2000);
    assert.match(logged[0].fields.refId, /^[0-9a-f-]{36}$/);
    assert.equal(logged[0].fields.fallback.snapshot_session, true);
    assert.equal(logged[0].fields.fallback.snapshot_user, false);
    assert.equal(logged[0].fields.steps.find(step => step.step === 'snapshot_session').found, false);
    assert.equal(logged[0].fields.steps.find(step => step.step === 'user_sessions').pool, 'read');
    const slowText = JSON.stringify(logged[0]);
    assert.equal(slowText.includes(token), false);
    assert.equal(slowText.includes('ada@example.com'), false);
    assert.equal(slowText.includes('cost='), false);

    logged.length = 0;
    const failed = await fetch(base + '/api/me?cost=2200&fail=1');
    assert.equal(failed.status, 503);
    assert.equal(logged[0].fields.status, 503);
    assert.equal(logged[0].fields.refId, '11111111-1111-4111-8111-111111111111');
    assert.equal(logged[0].fields.route, '/api/me');

    logged.length = 0;
    const login = await fetch(base + '/api/login?email=ada@example.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(login.status, 200);
    assert.equal(logged[0].fields.route, '/api/login');
    assert.equal(logged[0].fields.method, 'POST');
    assert.equal(logged[0].fields.elapsedMs, 2500);
    assert.equal(logged[0].fields.steps, undefined);
    assert.equal(JSON.stringify(logged[0]).includes('ada@example.com'), false);

    const auth = await fetch(base + '/api/auth/google?code=secret-code', { redirect: 'manual' });
    assert.equal(auth.status, 302);
    const orders = await fetch(base + '/api/orders?user=ada@example.com');
    assert.equal(orders.status, 200);
    assert.equal(logged.some(entry => entry.fields.route === '/api/auth/google'), true);
    assert.equal(logged.some(entry => entry.fields.route === '/api/orders' && entry.fields.elapsedMs === 2000), true);
    assert.equal(JSON.stringify(logged).includes('secret-code'), false);
    assert.equal(JSON.stringify(logged).includes('ada@example.com'), false);

    const beforeCatalog = logged.length;
    const catalog = await fetch(base + '/api/catalog');
    assert.equal(catalog.status, 200);
    assert.equal(logged.length, beforeCatalog);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('order ids and query strings stay out of slow and failed request logs', async () => {
  const orderId = 'order-9f3c';
  const leaks = [orderId, 'sekrit-token', 'ada@example.com', 'cert-77ab', 'support-thread-44'];
  assert.equal(routeLogTemplate('/api/order/' + orderId + '?token=sekrit-token'), '/api/order/:id');
  assert.equal(routeLogTemplate('/api/order/' + orderId + '/tick?email=ada@example.com'), '/api/order/:id/tick');
  assert.equal(routeLogTemplate('/api/verify/cert-77ab?x=1'), '/api/verify/:id');
  assert.equal(routeLogTemplate('/api/admin/course/anger-4'), '/api/admin/course/:id');
  assert.equal(routeLogTemplate('/api/admin/course/revise'), '/api/admin/course/revise');
  assert.equal(routeLogTemplate('/api/admin/refund/' + orderId + '/evidence'), '/api/admin/refund/:id/evidence');
  assert.equal(routeLogTemplate('/api/admin/refund-evidence/cert-77ab'), '/api/admin/refund-evidence/:id');
  assert.equal(routeLogTemplate('/api/support/support-thread-44/reply'), '/api/support/:id/reply');
  assert.equal(routeLogTemplate('/api/trial/audio/2/googleFemale?lang=es'), '/api/trial/audio/:index/googleFemale');
  assert.equal(routeLogTemplate('/api/trial/audio/2/female'), '/api/trial/audio/:index/:voice');
  assert.equal(routeLogTemplate('/api/orders?user=ada@example.com'), '/api/orders');
  assert.equal(routeLogTemplate('/api/password/reset?token=sekrit-token'), '/api/password/reset');
  assert.equal(routeLogTemplate('/api/order/' + orderId + '/not-a-route?token=sekrit-token'), 'unknown');
  assert.equal(routeLogTemplate('/api/not-real/' + orderId), 'unknown');
  for (const template of routeLogTemplates) {
    const sample = template.replace(/:[a-z]+/g, orderId);
    assert.equal(routeLogTemplate(sample + '?token=sekrit-token&email=ada@example.com'), template);
    assert.equal(routeLogTemplate(sample).includes(orderId), false);
  }

  let now = 0;
  const slow = [];
  const failed = capture('error');
  const observer = createApiDurationObserver({
    now: () => now,
    log: (message, fields) => slow.push({ message, fields }),
  });
  const app = express();
  app.use(observer);
  app.get('/api/order/:id/tick', (_req, res, next) => {
    now += 2500;
    next(new Error('Query read timeout'));
  });
  app.get('/api/verify/:id', (_req, res, next) => {
    next(new Error('Certificate lookup failed'));
  });
  app.use('/api', (_req, res, next) => {
    now += 2500;
    next(new Error('No such route'));
  });
  app.use(handleApiError);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const tick = await fetch(base + '/api/order/' + orderId + '/tick?token=sekrit-token&email=ada@example.com');
    const tickBody = await tick.json();
    assert.equal(tick.status, 503);
    assert.equal(tickBody.error, 'Service temporarily unavailable');
    assert.equal(slow.length, 1);
    assert.equal(slow[0].message, 'API request slow');
    assert.equal(slow[0].fields.route, '/api/order/:id/tick');
    assert.equal(slow[0].fields.status, 503);
    assert.equal(failed.entries.length, 1);
    assert.equal(failed.entries[0].message, 'API request failed');
    assert.equal(failed.entries[0].fields.route, '/api/order/:id/tick');
    assert.equal(failed.entries[0].fields.path, '/api/order/:id/tick');
    assert.equal(failed.entries[0].fields.refId, tickBody.refId);

    slow.length = 0;
    failed.entries.length = 0;
    const verify = await fetch(base + '/api/verify/cert-77ab?token=sekrit-token');
    assert.equal(verify.status, 503);
    assert.equal(await verify.json().then(body => body.error), 'Service temporarily unavailable');
    assert.equal(slow.length, 0);
    assert.equal(failed.entries[0].fields.route, '/api/verify/:id');
    assert.equal(failed.entries[0].fields.path, '/api/verify/:id');

    slow.length = 0;
    failed.entries.length = 0;
    const missing = await fetch(base + '/api/order/' + orderId + '/not-a-route?token=sekrit-token&email=ada@example.com');
    assert.equal(missing.status, 503);
    assert.equal(slow[0].fields.route, 'unknown');
    assert.equal(failed.entries[0].fields.route, 'unknown');
    assert.equal(failed.entries[0].fields.path, 'unknown');

    const serialized = JSON.stringify({ slow, failed: failed.entries });
    for (const leak of leaks) assert.equal(serialized.includes(leak), false, leak);
    assert.equal(serialized.includes('token='), false);
    assert.equal(serialized.includes('email='), false);
  } finally {
    failed.restore();
    await new Promise(resolve => server.close(resolve));
  }
});

test('/api/me responses stay the same when identity timing is enabled', async () => {
  resetIdentityDiagnosticsForTests();
  const state = {
    failStep: '',
    session: { user_id: 'u1', expires_at: Date.now() + 60_000 },
    profile: { name: 'Ada Learner', email: 'ada@example.com', admin: false, google_linked: true },
    snapshotUser: {
      id: 'u1', name: 'Ada Learner', email: 'ada@example.com', admin: true,
      password: 'secret-hash', salt: 'salt', google_subject: null,
    },
    legacy: { name: 'Ada Learner', email: 'ada@example.com', admin: false, google_linked: false },
    reject() {
      return Promise.reject(new Error('Query read timeout'));
    },
  };
  const { Pool } = identityPool(state);
  await withDatabase(async () => {
    let storage;
    let server;
    const warned = capture('warn');
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-identity-me.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      const app = express();
      app.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        next();
      });
      app.get('/api/me', async (req, res, next) => {
        try {
          const cookie = (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
          res.json(await storage.readIdentity(cookie));
        } catch (error) {
          next(error);
        }
      });
      app.use('/api', handleApiError);
      server = await new Promise(resolve => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
      });
      const base = 'http://127.0.0.1:' + server.address().port;
      const profile = await fetch(base + '/api/me?token=' + token, { headers: { Cookie: 'co=' + token } });
      assert.equal(profile.status, 200);
      assert.deepEqual(await profile.json(), {
        name: 'Ada Learner', email: 'ada@example.com', admin: false, googleLinked: true,
      });

      state.profile = null;
      const snapshotUser = await fetch(base + '/api/me', { headers: { Cookie: 'co=' + token } });
      assert.equal(snapshotUser.status, 200);
      const snapshotBody = await snapshotUser.json();
      assert.deepEqual(snapshotBody, {
        name: 'Ada Learner', email: 'ada@example.com', admin: true, googleLinked: false,
      });
      assert.equal(JSON.stringify(snapshotBody).includes('secret-hash'), false);

      state.session = null;
      const legacy = await fetch(base + '/api/me', { headers: { Cookie: 'co=' + otherToken } });
      assert.equal(legacy.status, 200);
      assert.deepEqual(await legacy.json(), {
        name: 'Ada Learner', email: 'ada@example.com', admin: false, googleLinked: false,
      });

      const anonymous = await fetch(base + '/api/me');
      assert.equal(anonymous.status, 200);
      assert.equal(await anonymous.json(), null);

      state.session = { user_id: 'u1', expires_at: Date.now() - 1000 };
      const expired = await fetch(base + '/api/me', { headers: { Cookie: 'co=' + token } });
      assert.equal(expired.status, 200);
      assert.equal(await expired.json(), null);

      state.failStep = 'user_sessions';
      state.session = { user_id: 'u1', expires_at: Date.now() + 60_000 };
      const logged = capture('error');
      try {
        const timedOut = await fetch(base + '/api/me', { headers: { Cookie: 'co=' + token } });
        const body = await timedOut.json();
        assert.equal(timedOut.status, 503);
        assert.equal(body.error, 'Service temporarily unavailable');
        assert.match(body.refId, /^[0-9a-f-]{36}$/);
        assert.equal(Object.keys(body).sort().join(), 'error,refId');
        assert.equal(logged.entries[0].fields.step, 'user_sessions');
        assert.equal(logged.entries[0].fields.pool, 'read');
        assert.equal(logged.entries[0].fields.refId, body.refId);
        assert.equal(JSON.stringify(body).includes(token), false);
      } finally {
        logged.restore();
      }
      const warnText = JSON.stringify(warned.entries);
      assert.equal(warnText.includes('ada@example.com'), false);
      assert.equal(warnText.includes('secret-hash'), false);
      assert.equal(warnText.includes(token), false);
      assert.deepEqual(warned.entries.map(entry => entry.fields.step), ['snapshot_user', 'snapshot_session']);
      assert.equal(warned.entries.every(entry => entry.fields.foundCount === 1 && entry.fields.missingCount === 0), true);
    } finally {
      warned.restore();
      if (server) await new Promise(resolve => server.close(resolve));
      await storage?.close();
    }
  });
});

test('the server starts listening before the background count and does not change /api/me', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const listen = server.slice(server.indexOf('app.listen'));
  const running = listen.indexOf("console.log('CourtOrdered.me running')");
  const counts = listen.indexOf('logIdentityReadCounts');
  assert.ok(running > 0);
  assert.ok(counts > running);
  assert.match(listen, /setImmediate\(\(\) => \{\s*void storage\.logEffectiveTimeouts\?\.\(\);\s*void storage\.logIdentityReadCounts\?\.\(\);\s*\}\)/);
  assert.ok(listen.indexOf('logEffectiveTimeouts') > running);
  assert.equal(server.split("app.get('/api/me'").length - 1, 1);
  assert.match(server, /res\.json\(await storage\.readIdentity\(token\)\)/);
  const backfill = storage.indexOf('profileBackfillSql');
  const settled = storage.indexOf('profileBackfillSettled = true');
  assert.ok(backfill > 0 && settled > backfill);
  assert.match(storage, /readTimed\(readPool, 'SELECT user_id, expires_at FROM user_sessions WHERE token = \$1'/);
  assert.match(storage, /readTimed\(readPool, identityReadSql/);
  assert.doesNotMatch(storage.slice(storage.indexOf('async function readIdentity'), storage.indexOf('async function resolveUser')), /\b(INSERT|UPDATE|DELETE)\b/);
});

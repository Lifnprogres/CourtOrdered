import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { handleApiError } from '../api-error.mjs';
import {
  approxJsonBytes,
  createApiDurationObserver,
  hashAccountId,
  heavyDiagnosticsRoute,
  logProfileBackfill,
  logSnapshotWrite,
  noteBigRowWait,
  poolStatsSnapshot,
  registerPoolStats,
  rememberAccountId,
  rememberIdentityStep,
  resetIdentityDiagnosticsForTests,
  runWithIdentityTiming,
  slowRequestMs,
  stampIdentityError,
} from '../identity-log.mjs';

test('diagnostics cover admin and orders, hash the account, and keep pool stats numeric', async () => {
  resetIdentityDiagnosticsForTests();
  assert.equal(heavyDiagnosticsRoute('/api/admin'), true);
  assert.equal(heavyDiagnosticsRoute('/api/admin/support'), true);
  assert.equal(heavyDiagnosticsRoute('/api/admin/refund/order-1/evidence'), true);
  assert.equal(heavyDiagnosticsRoute('/api/orders'), true);
  assert.equal(heavyDiagnosticsRoute('/api/login'), true);
  assert.equal(heavyDiagnosticsRoute('/api/me'), true);
  assert.equal(heavyDiagnosticsRoute('/api/catalog'), false);
  assert.equal(heavyDiagnosticsRoute('/api/order/order-1'), false);

  const accountId = '6f0c1d2e-1111-4111-8111-111111111111';
  const hashed = hashAccountId(accountId);
  assert.match(hashed, /^[0-9a-f]{32}$/);
  assert.equal(hashAccountId(accountId), hashed);
  assert.notEqual(hashAccountId('6f0c1d2e-1111-4111-8111-222222222222'), hashed);
  assert.equal(hashAccountId('ada@example.com'), undefined);
  assert.equal(hashAccountId(''), undefined);
  assert.equal(hashed.includes(accountId), false);
  assert.equal(hashed.includes('DATABASE_URL'), false);

  const pool = { totalCount: 6, idleCount: 2, waitingCount: 1, options: { connectionString: 'postgres://secret' } };
  registerPoolStats('read', pool);
  assert.deepEqual(poolStatsSnapshot('read'), { totalCount: 6, idleCount: 2, waitingCount: 1 });
  assert.equal(JSON.stringify(poolStatsSnapshot('read')).includes('secret'), false);
  registerPoolStats('read', { totalCount: 1, idleCount: 'nope', waitingCount: 0 });
  assert.equal(poolStatsSnapshot('read'), undefined);

  const sample = { title: 'Anger', n: 2, ok: true, missing: undefined, empty: null, items: [1, undefined] };
  assert.equal(approxJsonBytes(sample), Buffer.byteLength(JSON.stringify(sample)));
  const bytes = approxJsonBytes({ email: 'ada@example.com', lesson: 'ORDER-HUGE' });
  assert.equal(Number.isInteger(bytes), true);
  assert.equal(String(bytes).includes('ada@example.com'), false);

  const logged = [];
  logSnapshotWrite({ elapsedMs: 1999, payloadBytes: bytes, log: { warn: (message, fields) => logged.push({ message, fields }), error() {} } });
  assert.equal(logged.length, 0);
  logSnapshotWrite({
    elapsedMs: slowRequestMs,
    payloadBytes: bytes,
    log: { warn: (message, fields) => logged.push({ message, fields }), error() {} },
  });
  assert.equal(logged[0].message, 'Snapshot write slow');
  assert.equal(logged[0].fields.step, 'snapshot_write');
  assert.equal(logged[0].fields.pool, 'write');
  assert.equal(logged[0].fields.elapsedMs, 2000);
  assert.equal(logged[0].fields.payloadBytes, bytes);
  logSnapshotWrite({
    elapsedMs: 15,
    payloadBytes: bytes,
    failed: true,
    code: '57014',
    log: { warn() {}, error: (message, fields) => logged.push({ message, fields }) },
  });
  assert.equal(logged[1].message, 'Snapshot write failed');
  assert.equal(logged[1].fields.code, '57014');
  assert.equal(logged[1].fields.elapsedMs, 15);
  logProfileBackfill({
    elapsedMs: 40,
    log: { log: (message, fields) => logged.push({ message, fields }), error() {} },
  });
  assert.equal(logged[2].message, 'Profile backfill');
  assert.equal(logged[2].fields.step, 'profile_backfill');
  assert.equal(logged[2].fields.elapsedMs, 40);
  logProfileBackfill({
    elapsedMs: 20,
    failed: true,
    code: 'not a code',
    log: { log() {}, error: (message, fields) => logged.push({ message, fields }) },
  });
  assert.equal(logged[3].message, 'Profile backfill failed');
  assert.equal(logged[3].fields.code, undefined);
  assert.equal(JSON.stringify(logged).includes('ada@example.com'), false);
  assert.equal(JSON.stringify(logged).includes('ORDER-HUGE'), false);

  let now = 0;
  const slow = [];
  const observer = createApiDurationObserver({
    now: () => now,
    log: (message, fields) => slow.push({ message, fields }),
  });
  const app = express();
  app.use(observer);
  app.get('/api/orders', (_req, res) => {
    rememberAccountId(accountId);
    rememberAccountId('ada@example.com');
    noteBigRowWait({ waited: true, waitedMs: 120, shared: false });
    rememberIdentityStep({
      step: 'orders_jsonb', pool: 'read', elapsedMs: 2100, timeoutMs: 8000, fallback: false, bigRowWait: true, bigRowWaitMs: 120,
    });
    now += 2100;
    res.status(503).json({ error: 'Service temporarily unavailable' });
  });
  app.get('/api/admin/support', (_req, res) => {
    rememberIdentityStep({ step: 'admin_support', pool: 'read', elapsedMs: 50, timeoutMs: 8000, fallback: false });
    now += 2500;
    res.json([]);
  });
  app.get('/api/catalog', (_req, res) => {
    now += 5000;
    res.json([]);
  });
  app.use('/api', handleApiError);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const failed = [];
  const original = console.error;
  console.error = (message, fields) => failed.push({ message, fields });
  try {
    registerPoolStats('read', { totalCount: 6, idleCount: 1, waitingCount: 2 });
    const base = 'http://127.0.0.1:' + server.address().port;
    const orders = await fetch(base + '/api/orders?user=ada@example.com');
    assert.equal(orders.status, 503);
    assert.equal(slow[0].fields.route, '/api/orders');
    assert.equal(slow[0].fields.step, 'orders_jsonb');
    assert.equal(slow[0].fields.timeoutMs, 8000);
    assert.equal(slow[0].fields.bigRowWait, true);
    assert.equal(slow[0].fields.bigRowWaitMs, 120);
    assert.equal(slow[0].fields.accountHash, hashed);
    assert.deepEqual(slow[0].fields.poolStats, { totalCount: 6, idleCount: 1, waitingCount: 2 });
    assert.equal(slow[0].fields.steps[0].bigRowWaitMs, 120);
    const admin = await fetch(base + '/api/admin/support');
    assert.equal(admin.status, 200);
    assert.equal(slow[1].fields.route, '/api/admin/support');
    assert.equal(slow[1].fields.step, 'admin_support');
    assert.equal(slow[1].fields.elapsedMs, 2500);
    assert.equal(slow[1].fields.bigRowWait, false);
    assert.equal(slow[1].fields.bigRowWaitMs, 0);
    const before = slow.length;
    assert.equal((await fetch(base + '/api/catalog')).status, 200);
    assert.equal(slow.length, before);

    const error = new Error('Query read timeout');
    await runWithIdentityTiming(() => {
      rememberAccountId(accountId);
      noteBigRowWait({ waited: true, waitedMs: 400, shared: true });
      stampIdentityError(error, {
        step: 'snapshot_session', pool: 'read', elapsedMs: 8002, timeoutMs: 8000, fallback: true, bigRowWait: true, bigRowWaitMs: 400,
      });
      const req = { method: 'GET', originalUrl: '/api/me?email=ada@example.com' };
      const res = { headersSent: false, locals: {}, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
      handleApiError(error, req, res, () => {});
    });
    assert.equal(failed[0].message, 'API request failed');
    assert.equal(failed[0].fields.route, '/api/me');
    assert.equal(failed[0].fields.step, 'snapshot_session');
    assert.equal(failed[0].fields.pool, 'read');
    assert.equal(failed[0].fields.elapsedMs, 8002);
    assert.equal(failed[0].fields.timeoutMs, 8000);
    assert.equal(failed[0].fields.bigRowWait, true);
    assert.equal(failed[0].fields.bigRowWaitMs, 400);
    assert.equal(failed[0].fields.bigRowShared, true);
    assert.equal(failed[0].fields.accountHash, hashed);
    assert.deepEqual(failed[0].fields.poolStats, { totalCount: 6, idleCount: 1, waitingCount: 2 });
    const text = JSON.stringify({ slow, failed });
    assert.equal(text.includes(accountId), false);
    assert.equal(text.includes('ada@example.com'), false);
    assert.equal(text.includes('postgres://'), false);
    assert.equal(text.includes('email='), false);
  } finally {
    console.error = original;
    resetIdentityDiagnosticsForTests();
    await new Promise(resolve => server.close(resolve));
  }
});

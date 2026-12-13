import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { alertRecipientWarning, alertsConfigured, buildErrorAlert, createErrorAlerter, errorAlertsEnabled, parseAlertRecipients } from '../error-alert.mjs';
import { createStorage } from '../storage.mjs';

const refId = '11111111-1111-4111-8111-111111111111';

test('error alerts stay off in test and maintenance, and on in production by default', () => {
  assert.equal(errorAlertsEnabled({ NODE_ENV: 'test', ERROR_ALERTS_ENABLED: 'true' }), false);
  assert.equal(errorAlertsEnabled({ NODE_ENV: 'production', MAINTENANCE_MODE: 'true' }), false);
  assert.equal(errorAlertsEnabled({ NODE_ENV: 'production' }), true);
  assert.equal(errorAlertsEnabled({ NODE_ENV: 'production', ERROR_ALERTS_ENABLED: 'false' }), false);
  assert.equal(errorAlertsEnabled({ NODE_ENV: 'development', ERROR_ALERTS_ENABLED: 'true' }), true);
  assert.equal(errorAlertsEnabled({ NODE_ENV: 'development' }), false);
});

test('error alert payloads contain only the code, route, reference, source, and time', () => {
  const sent = [];
  const alerter = createErrorAlerter({
    send: message => sent.push(message),
    enabled: () => true,
    now: () => Date.parse('2026-12-13T18:00:00.000Z'),
  });
  alerter.notify({
    source: 'client',
    code: 'CLIENT_RENDER',
    route: '/order/' + refId + '?email=ada@example.com#card',
    refId,
    timestamp: '2026-12-13T18:00:00.000Z',
    userAgent: 'Mozilla ada@example.com',
    ip: '203.0.113.8',
    email: 'ada@example.com',
    name: 'Ada Learner',
    cookie: 'co=secret',
  });
  assert.equal(sent.length, 1);
  const body = sent[0].text + sent[0].html + sent[0].subject;
  assert.match(sent[0].text, /Source: client/);
  assert.match(sent[0].text, /Code: CLIENT_RENDER/);
  assert.match(sent[0].text, /Route: \/order\/:id/);
  assert.match(sent[0].text, new RegExp('Reference ID: ' + refId));
  assert.match(sent[0].text, /Time: 2026-12-13T18:00:00.000Z/);
  assert.doesNotMatch(body, /ada@example\.com|Ada Learner|Mozilla|203\.0\.113\.8|cookie|secret|SELECT|password/);
  const direct = buildErrorAlert({
    source: 'server',
    code: 'ada@example.com',
    route: '/learn?token=sekrit',
    refId: 'not-a-uuid',
    timestamp: '2026-12-13T18:00:00.000Z',
  });
  assert.match(direct.text, /Code: Error/);
  assert.match(direct.text, /Route: \/learn/);
  assert.match(direct.text, /Reference ID: unavailable/);
  assert.doesNotMatch(direct.text, /ada@example\.com|sekrit/);
});

test('error alerts dedupe for 15 minutes and report how many were suppressed', () => {
  const sent = [];
  let clock = Date.parse('2026-12-13T18:00:00.000Z');
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => clock,
  });
  const report = { source: 'server', code: '42601', route: '/api/catalog', refId, timestamp: '2026-12-13T18:00:00.000Z' };
  alerter.notify(report);
  alerter.notify(report);
  alerter.notify(report);
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0], /suppressed/);
  clock += 15 * 60 * 1000;
  alerter.notify({ ...report, timestamp: new Date(clock).toISOString() });
  assert.equal(sent.length, 2);
  assert.match(sent[1], /2 similar errors suppressed/);
});

test('error alerts stop after 20 an hour and count the ones held back', () => {
  const sent = [];
  let clock = Date.parse('2026-12-13T18:00:00.000Z');
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => clock,
    globalCap: 20,
  });
  for (let index = 0; index < 22; index += 1) {
    alerter.notify({
      source: 'server',
      code: 'TEST_FAILURE',
      route: '/boom/' + index,
      refId,
      timestamp: new Date(clock).toISOString(),
    });
  }
  assert.equal(sent.length, 20);
  clock += 60 * 60 * 1000;
  alerter.notify({
    source: 'server',
    code: 'TEST_FAILURE',
    route: '/boom/20',
    refId,
    timestamp: new Date(clock).toISOString(),
  });
  assert.equal(sent.length, 21);
  assert.match(sent[20], /similar errors suppressed/);
  assert.doesNotMatch(sent.join('\n'), /@|password|stack/);
});

test('varied client reports cannot use up the server alert budget', () => {
  const sent = [];
  let clock = Date.parse('2026-12-13T18:00:00.000Z');
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => clock,
    windowMs: 0,
    clientCap: 3,
    globalCap: 20,
  });
  for (let index = 0; index < 12; index += 1) {
    alerter.notify({
      source: 'client',
      code: index % 2 === 0 ? 'CLIENT_RENDER' : 'injected-' + index,
      route: '/page/' + index + '?email=ada@example.com',
      refId,
      timestamp: new Date(clock).toISOString(),
    });
  }
  const clientAlerts = sent.filter(text => text.startsWith('Source: client'));
  assert.equal(clientAlerts.length, 3);
  assert.ok(clientAlerts.every(text => /Code: CLIENT_RENDER|Code: CLIENT_OTHER/.test(text)));
  assert.doesNotMatch(clientAlerts.join('\n'), /ada@example\.com|injected-/);
  alerter.notify({ source: 'server', code: '42601', route: '/api/catalog', refId, timestamp: new Date(clock).toISOString() });
  assert.equal(sent.filter(text => text.startsWith('Source: server')).length, 1);
});

test('client alerts with the same code share one dedupe bucket', () => {
  const sent = [];
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => Date.parse('2026-12-13T18:00:00.000Z'),
  });
  alerter.notify({ source: 'client', code: 'CLIENT_RENDER', route: '/a', refId, timestamp: '2026-12-13T18:00:00.000Z' });
  alerter.notify({ source: 'client', code: 'CLIENT_RENDER', route: '/b/abcdefghijklmnopqrstuvwxyz0123456789', refId, timestamp: '2026-12-13T18:00:00.000Z' });
  assert.equal(sent.length, 1);
});

test('a full dedupe map does not evict an active server bucket', () => {
  const sent = [];
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => Date.parse('2026-12-13T18:00:00.000Z'),
    maxKeys: 2,
  });
  const stamp = '2026-12-13T18:00:00.000Z';
  alerter.notify({ source: 'server', code: '42601', route: '/api/a', refId, timestamp: stamp });
  alerter.notify({ source: 'server', code: '42601', route: '/api/b', refId, timestamp: stamp });
  alerter.notify({ source: 'server', code: '42601', route: '/api/c', refId, timestamp: stamp });
  alerter.notify({ source: 'server', code: '42601', route: '/api/a', refId, timestamp: stamp });
  assert.equal(sent.length, 2);
  assert.equal(alerter.size(), 2);
});

test('alert recipients accept a comma list and warn without printing addresses', () => {
  const warnings = [];
  assert.deepEqual(parseAlertRecipients(undefined, () => warnings.push('x')), ['support@courtordered.me']);
  assert.equal(warnings.length, 0);
  const mixed = parseAlertRecipients(' not-an-email , support@courtordered.me , also-bad ', () => warnings.push(alertRecipientWarning));
  assert.deepEqual(mixed, ['support@courtordered.me']);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /@|not-an-email|also-bad/);
  assert.equal(parseAlertRecipients('').length, 0);
  const many = Array.from({ length: 6 }, (_, index) => 'person' + index + '@courtordered.me').join(',');
  const capped = parseAlertRecipients(many, () => warnings.push(alertRecipientWarning));
  assert.equal(capped.length, 5);
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every(warning => !/@/.test(warning)));
  const ready = {
    NODE_ENV: 'production',
    ENABLE_EMAIL: 'true',
    RESEND_API_KEY: 're_test',
    EMAIL_FROM: 'from@courtordered.me',
  };
  assert.equal(alertsConfigured(ready), true);
  assert.equal(alertsConfigured({ ...ready, RESEND_API_KEY: '' }), false);
  assert.equal(alertsConfigured({ ...ready, NODE_ENV: 'test', ERROR_ALERTS_ENABLED: 'true' }), false);
  assert.equal(alertsConfigured({ ...ready, MAINTENANCE_MODE: '1' }), false);
});

test('a deduped alert stays alerted and a cap block does not', () => {
  const sent = [];
  let clock = Date.parse('2026-12-13T18:00:00.000Z');
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => clock,
    globalCap: 1,
  });
  const report = route => ({ source: 'server', code: '42601', route, refId, timestamp: new Date(clock).toISOString() });
  assert.equal(alerter.notify(report('/api/a')).alerted, true);
  assert.equal(alerter.notify(report('/api/a')).alerted, true);
  assert.equal(sent.length, 1);
  assert.equal(alerter.notify(report('/api/b')).alerted, false);
  assert.equal(alerter.notify(report('/api/b')).alerted, false);
  assert.equal(sent.length, 1);
  const quiet = createErrorAlerter({ send: () => false, enabled: () => true, now: () => clock });
  assert.equal(quiet.notify(report('/api/a')).alerted, false);
  const off = createErrorAlerter({ send: () => sent.push('nope'), enabled: () => false, now: () => clock });
  assert.equal(off.notify(report('/api/a')).alerted, false);
});

test('a swept suppressed count is carried into the next alert for that key', () => {
  const sent = [];
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  let clock = Date.parse('2026-12-13T18:00:00.000Z');
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => clock,
    maxKeys: 1,
  });
  const report = route => ({ source: 'server', code: '42601', route, refId, timestamp: new Date(clock).toISOString() });
  try {
    alerter.notify(report('/api/a'));
    alerter.notify(report('/api/a'));
    clock += 15 * 60 * 1000;
    alerter.notify(report('/api/b'));
    alerter.notify(report('/api/b'));
    clock += 15 * 60 * 1000;
    alerter.notify(report('/api/c'));
    clock += 15 * 60 * 1000;
    alerter.notify(report('/api/a'));
    clock += 15 * 60 * 1000;
    alerter.notify(report('/api/b'));
  } finally {
    console.error = original;
  }
  assert.equal(sent.length, 5);
  assert.doesNotMatch(sent[1], /suppressed/);
  assert.doesNotMatch(sent[3], /suppressed/);
  assert.match(sent[4], /1 similar errors suppressed/);
  assert.match(logs.join('\n'), /Error alert suppressed count dropped 1/);
  assert.doesNotMatch(logs.join('\n'), /\/api\/|@|password/);
  assert.equal(alerter.size(), 1);
});

test('expired alert buckets are removed even when a suppressed count is still stored', () => {
  const sent = [];
  let clock = Date.parse('2026-12-13T18:00:00.000Z');
  const alerter = createErrorAlerter({
    send: message => sent.push(message.text),
    enabled: () => true,
    now: () => clock,
    maxKeys: 1,
    globalCap: 20,
  });
  const report = route => ({ source: 'server', code: '42601', route, refId, timestamp: new Date(clock).toISOString() });
  alerter.notify(report('/api/a'));
  alerter.notify(report('/api/a'));
  assert.equal(alerter.size(), 1);
  assert.equal(sent.length, 1);
  clock += 15 * 60 * 1000;
  alerter.notify(report('/api/b'));
  assert.equal(sent.length, 2);
  assert.match(sent[1], /Route: \/api\/b/);
  assert.equal(alerter.size(), 1);
});

test('a failed write still commits its alert outside the request transaction', async () => {
  const queries = [];
  const clients = [];
  let failInsert = false;
  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config) {
      const text = typeof config === 'string' ? config : config.text;
      queries.push({ pool: this.name, text, client: 'pool' });
      if (/jsonb_typeof/.test(text)) {
        return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
      }
      return { rowCount: 0, rows: [] };
    }
    async connect() {
      const client = new EventEmitter();
      client.id = this.name + '-' + (queries.length + 1);
      client.release = err => { client.released = true; client.releaseError = err; clients.push(client); };
      client.query = config => {
        const text = typeof config === 'string' ? config : config.text;
        queries.push({ pool: this.name, text, client: client.id });
        if (failInsert && /INSERT INTO email_outbox/.test(text)) return Promise.reject(new Error('connection reset'));
        if (/SELECT snapshot FROM/.test(text)) {
          return Promise.resolve({ rowCount: 1, rows: [{ snapshot: { users: {}, sessions: {}, courses: {}, orders: {} } }] });
        }
        return Promise.resolve({ rowCount: 1, rows: [] });
      };
      return client;
    }
  }
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  let server;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-detached-alert.json'), {
      users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {},
    }, undefined, { Pool });
    const app = express();
    app.use(express.json());
    app.use('/api', storage.middleware);
    app.post('/api/fail', async (_req, res) => {
      await storage.enqueueDetachedEmail({
        id: refId, from: 'from@courtordered.me', to: 'support@courtordered.me',
        subject: 'CourtOrdered.me error Error', text: 'Source: server', html: '<p>Source: server</p>',
        attempts: 0, next: Date.now(),
      });
      res.status(500).json({ error: 'failed' });
    });
    server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/fail', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(response.status, 500);
    const inserts = queries.filter(entry => /INSERT INTO email_outbox/.test(entry.text));
    assert.equal(inserts.length, 1);
    assert.doesNotMatch(inserts[0].text, /courtordered_state/);
    const insertClient = inserts[0].client;
    assert.notEqual(insertClient, 'pool');
    const sameClient = queries.filter(entry => entry.client === insertClient).map(entry => entry.text);
    assert.ok(sameClient.includes('COMMIT'));
    assert.equal(sameClient.includes('ROLLBACK'), false);
    const rolledBack = queries.filter(entry => entry.text === 'ROLLBACK');
    assert.ok(rolledBack.length >= 1);
    assert.ok(rolledBack.every(entry => entry.client !== insertClient));
    failInsert = true;
    await assert.rejects(() => storage.enqueueDetachedEmail({
      id: refId, from: 'from@courtordered.me', to: 'support@courtordered.me',
      subject: 'CourtOrdered.me error Error', text: 'Source: server', html: '<p>Source: server</p>',
      attempts: 0, next: Date.now(),
    }));
    const broken = clients.find(client => client.releaseError);
    assert.ok(broken);
    assert.match(broken.releaseError.message, /connection reset/);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await storage?.close?.();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test('a failed alert is logged once and does not throw', async () => {
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args.join(' '));
  const alerter = createErrorAlerter({
    send: () => { throw new Error('password=postgres://secret'); },
    enabled: () => true,
  });
  assert.doesNotThrow(() => alerter.notify({ source: 'server', code: 'Error', route: '/api/me', refId, timestamp: new Date().toISOString() }));
  alerter.notify({ source: 'server', code: 'Error', route: '/api/orders', refId, timestamp: new Date().toISOString() });
  await new Promise(resolve => setImmediate(resolve));
  console.error = original;
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Error alert skipped/);
  assert.doesNotMatch(logs[0], /postgres|password/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildErrorAlert, createErrorAlerter, errorAlertsEnabled } from '../error-alert.mjs';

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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { configureEmail } from '../email.mjs';
import { prepareRefundUpload } from '../refund-upload.mjs';

const root = path.resolve(import.meta.dirname, '..');
// Yesterday, because UTC is already on tomorrow's date during a US evening.
const receivedOn = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

function snapshotFor(order) {
  const token = 'ab'.repeat(32);
  return {
    token,
    snapshot: {
      users: { u: { id: 'u', email: 'ada@example.com' } },
      sessions: { [token]: { user: 'u', expires: Date.now() + 60_000 } },
      orders: { order1: order },
      emailOutbox: {},
    },
  };
}

function response() {
  return { headersSent: false, statusCode: 200, body: null };
}

function fail(res, message, status = 400) {
  res.statusCode = status;
  res.headersSent = true;
  res.body = { error: message };
}

test('refund upload is parsed and stored before the state row is locked', async () => {
  const events = [];
  let locked = false;
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const { token, snapshot } = snapshotFor({
    id: 'order1', user: 'u', paid: true, index: 1,
    course: { demo: false, lessons: [{ title: 'Hour' }] },
  });
  const req = { path: '/order/order1/refund', headers: { cookie: 'co=' + token } };
  const res = response();
  const ready = await prepareRefundUpload({
    req, res, base: 'http://localhost:3001', demo: true, err: fail,
    throttle: (_req, _res, next) => { events.push('throttle'); next(); },
    readSnapshot: async fn => { assert.equal(locked, false); events.push('read'); return fn(snapshot); },
    parseBody: async () => {
      assert.equal(locked, false);
      events.push('parse');
      return {
        rejectionDate: receivedOn,
        reason: 'County probation rejected it. The phone number is on the letter.',
        evidence: { name: 'letter.jpg', type: 'image/jpeg', data: jpeg.toString('base64') },
      };
    },
    saveEvidence: async record => {
      assert.equal(locked, false);
      events.push('evidence');
      assert.equal(record.bytes.length, jpeg.length);
    },
  });
  assert.equal(ready, true);
  locked = true;
  events.push('FOR UPDATE');
  assert.deepEqual(events, ['throttle', 'read', 'parse', 'evidence', 'FOR UPDATE']);
  assert.equal(JSON.stringify(req.refundPrepared).includes(jpeg.toString('base64')), false);
  assert.equal(req.refundPrepared.evidenceBytes, jpeg.length);
});

test('an ineligible refund is rejected before the upload is parsed or locked', async () => {
  let parsed = false;
  let saved = false;
  const { token, snapshot } = snapshotFor({
    id: 'order1', user: 'u', paid: false, index: 0,
    course: { demo: false, lessons: [{ title: 'Hour' }] },
  });
  const req = { path: '/order/order1/refund', headers: { cookie: 'co=' + token } };
  const res = response();
  const ready = await prepareRefundUpload({
    req, res, base: 'http://localhost:3001', demo: true, err: fail,
    throttle: (_req, _res, next) => next(),
    readSnapshot: async fn => fn(snapshot),
    parseBody: async () => { parsed = true; return {}; },
    saveEvidence: async () => { saved = true; },
  });
  assert.equal(ready, false);
  assert.equal(parsed, false);
  assert.equal(saved, false);
  assert.equal(res.body.error, 'Refund request unavailable');
});

test('refund upload accepts a user_sessions token that is not in the snapshot', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const token = 'cd'.repeat(32);
  const { snapshot } = snapshotFor({
    id: 'order1', user: 'u', paid: true, index: 1,
    course: { demo: false, lessons: [{ title: 'Hour' }] },
  });
  snapshot.sessions = {};
  const req = { path: '/order/order1/refund', headers: { cookie: 'co=' + token } };
  const res = response();
  const ready = await prepareRefundUpload({
    req, res, base: 'http://localhost:3001', demo: true, err: fail,
    throttle: (_req, _res, next) => next(),
    readSnapshot: async fn => fn(snapshot),
    getSession: async value => {
      assert.equal(value, token);
      return { user: 'u', expires: Date.now() + 60_000 };
    },
    parseBody: async () => ({
      rejectionDate: receivedOn,
      reason: 'County probation rejected it. The phone number is on the letter.',
      evidence: { name: 'letter.jpg', type: 'image/jpeg', data: jpeg.toString('base64') },
    }),
    saveEvidence: async record => { assert.equal(record.bytes.length, jpeg.length); },
  });
  assert.equal(ready, true);
  assert.equal(req.refundPrepared.userId, 'u');
  assert.equal(req.refundPrepared.orderId, 'order1');
});

test('password reset links are not written into the mail queue', async () => {
  const previous = process.env.ENABLE_EMAIL;
  process.env.ENABLE_EMAIL = 'false';
  try {
    const storage = { db: { emailOutbox: {} }, save() { throw new Error('mail queue should not be saved'); } };
    const mailer = configureEmail(storage);
    assert.equal(await mailer.sendPasswordReset('ada@example.com', 'https://courtordered.me/reset-password?token=' + 'ab'.repeat(32)), false);
    assert.equal(mailer.enqueue('passwordReset', 'ada@example.com', { resetUrl: 'https://courtordered.me/reset-password?token=secret' }), false);
    assert.deepEqual(storage.db.emailOutbox, {});
  } finally {
    if (previous === undefined) delete process.env.ENABLE_EMAIL;
    else process.env.ENABLE_EMAIL = previous;
  }
  const email = fs.readFileSync(path.join(root, 'email.mjs'), 'utf8');
  assert.match(email, /if \(kind === 'passwordReset'\) return false/);
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  assert.ok(server.indexOf('prepareRefundUpload({') < server.indexOf('if(storage.middleware)'));
  assert.match(storage, /CREATE TABLE IF NOT EXISTS refund_evidence/);
  assert.match(storage, /FOR UPDATE/);
  assert.match(server, /evidenceId: prepared\.evidenceId/);
  assert.doesNotMatch(server, /evidence: inspected\.evidence/);
});

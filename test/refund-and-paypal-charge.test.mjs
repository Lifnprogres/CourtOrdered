import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const lesson = { title: 'Hour', text: 'Read.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
const course = { id: 'anger-4', title: 'Anger Management', hours: 4, category: 'Anger Management', description: 'x', published: true, reviewed: true, demo: false, priceCents: 400, lessons: [lesson, lesson, lesson, lesson] };
const salt = 'aa', password = crypto.scryptSync('made-up-pass-1', salt, 64).toString('hex');
const order = (id, extra) => ({ id, user: 'ada', course, courseVersion: 1, amount: 400, index: 0, elapsed: 0, last: 0, paid: false, courtOrderState: 'TX', created: '2026-12-01T00:00:00.000Z', locale: 'en', ...extra });
const waitingPayPal = extra => order('pp', { method: 'paypal', checkout: 'PP1', approvalUrl: 'https://www.sandbox.paypal.com/x', ...extra });
const duplicate = extra => order('dup', { method: 'zelle', status: 'refund_needed', refundNeeded: true, refundNeededAt: '2026-12-02T00:00:00.000Z', cancelReason: 'duplicate_payment', receivedReference: 'BANK-1', blockedPayment: { method: 'zelle', reference: 'BANK-1', sessionId: null, amount: 400, receivedAt: '2026-12-02T00:00:00.000Z' }, ...extra });

// A PayPal stand-in, loaded into the server before it starts. It writes down every call.
const standIn = log => `import fs from 'node:fs';
let status = process.env.PP_STATUS || 'APPROVED';
const real = globalThis.fetch;
const done = () => ({ id: 'PP1', status, purchase_units: [{ reference_id: 'pp', payments: { captures: status === 'COMPLETED' ? [{ id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '4.00' } }] : [] } }] });
globalThis.fetch = async (url, options) => {
  if (!String(url).includes('paypal.com')) return real(url, options);
  const call = String(url).endsWith('/token') ? 'token' : String(url).endsWith('/capture') ? 'capture' : 'status';
  fs.appendFileSync(${JSON.stringify(log)}, call + '\\n');
  if (call === 'capture') status = 'COMPLETED';
  return new Response(JSON.stringify(call === 'token' ? { access_token: 't', expires_in: 30000 } : done()), { status: 200, headers: { 'content-type': 'application/json' } });
};`;

async function withServer({ orders, rules = [], paypalStatus = 'APPROVED' }, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-refund-'));
  const dataFile = path.join(dir, 'db.json'), log = path.join(dir, 'calls.txt'), preload = path.join(dir, 'paypal.mjs');
  fs.writeFileSync(log, '');
  fs.writeFileSync(preload, standIn(log));
  const person = (id, admin) => ({ id, name: id, email: id + '@example.com', salt, password, admin });
  fs.writeFileSync(dataFile, JSON.stringify({ users: { ada: person('ada', false), boss: person('boss', true) }, sessions: {}, courses: { 'anger-4': course }, orders: Object.fromEntries(orders.map(item => [item.id, item])), supportThreads: {}, courseStateRules: rules }));
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, 'server.mjs'], {
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH, PORT: String(port), BASE_URL: base, DEMO: 'false', NODE_ENV: 'test', DATA_FILE: dataFile, ENABLE_SALES: 'true',
      ENABLE_ZELLE: 'true', ENABLE_ZELLE_CHECKOUT: 'true', ZELLE_RECIPIENT: 'payee@example.com', ENABLE_PAYPAL: 'true', PAYPAL_CLIENT_ID: 'id',
      PAYPAL_CLIENT_SECRET: 'made-up', PAYPAL_MODE: 'sandbox', PP_STATUS: paypalStatus, ENABLE_OFFICIAL_CERTIFICATES: 'true', APPROVED_CERTIFICATE_COURSES: 'anger-4',
    },
  });
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i += 1) {
      ready = await fetch(base + '/api/health').then(response => response.ok, () => false);
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true);
    const as = async email => {
      const headers = { origin: base, 'content-type': 'application/json' };
      const signedIn = await fetch(base + '/api/login', { method: 'POST', headers, body: JSON.stringify({ email, password: 'made-up-pass-1' }) });
      headers.cookie = signedIn.headers.get('set-cookie').split(';')[0];
      return async (route, body) => {
        const response = await fetch(base + route, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
      };
    };
    await run({ ada: await as('ada@example.com'), boss: await as('boss@example.com'), calls: () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) });
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const listed = async (boss, id) => {
  const { body } = await boss('/api/admin');
  return body.orders.find(item => item.id === id);
};

test('PayPal is not asked for money when the buyer already has the course for that state', async () => {
  await withServer({ orders: [order('card', { method: 'stripe', paid: true, paidAt: '2026-12-01T01:00:00.000Z' }), waitingPayPal()] }, async ({ ada, boss, calls }) => {
    const answer = await ada('/api/order/pp/paypal-confirm', {});
    assert.equal(answer.status, 200);
    assert.equal(calls().includes('capture'), false);
    assert.equal(answer.body.id, 'card');
    assert.equal(answer.body.paid, true);
    assert.equal((await listed(boss, 'pp')).refundNeeded, undefined);
  });
});

test('a PayPal payment that is already complete is still recorded for a refund', async () => {
  await withServer({ paypalStatus: 'COMPLETED', orders: [order('card', { method: 'stripe', paid: true }), waitingPayPal()] }, async ({ ada, boss, calls }) => {
    assert.equal((await ada('/api/order/pp/paypal-confirm', {})).status, 200);
    assert.equal(calls().includes('capture'), false);
    const row = await listed(boss, 'pp');
    assert.equal(row.refundNeeded, true);
    assert.equal(row.receivedReference, 'CAP1');
  });
});

test('an ordinary PayPal payment, and one for another state, is still taken once', async () => {
  for (const others of [[], [order('card', { method: 'stripe', paid: true, courtOrderState: 'CA' })]]) {
    await withServer({ orders: [...others, waitingPayPal()] }, async ({ ada, calls }) => {
      const answer = await ada('/api/order/pp/paypal-confirm', {});
      assert.equal(answer.body.id, 'pp');
      assert.equal(answer.body.paid, true);
      await ada('/api/order/pp/paypal-confirm', {});
      assert.equal(calls().filter(call => call === 'capture').length, 1);
    });
  }
});

test('staff can record the refund of a flagged payment, once per payment', async () => {
  const later = [{ method: 'zelle', reference: 'BANK-2', sessionId: null, amount: 400, receivedAt: '2026-12-03T00:00:00.000Z' }];
  await withServer({ orders: [order('card', { method: 'stripe', paid: true }), duplicate({ laterPayments: later })] }, async ({ ada, boss }) => {
    assert.deepEqual((await listed(boss, 'dup')).refundDue.map(item => item.reference), ['BANK-1', 'BANK-2']);
    assert.equal((await ada('/api/admin/refund', { id: 'dup', reference: 'R-0', payment: 'BANK-1' })).status, 403);
    assert.equal((await boss('/api/admin/refund', { id: 'dup', reference: ' ', payment: 'BANK-1' })).status, 400);
    assert.equal((await boss('/api/admin/refund', { id: 'dup', reference: 'R-0', payment: 'NOT-HERE' })).status, 400);
    assert.equal((await boss('/api/admin/refund', { id: 'dup', reference: 'R-1', payment: 'BANK-1' })).status, 200);
    assert.equal((await boss('/api/admin/refund', { id: 'dup', reference: 'R-1b', payment: 'BANK-1' })).status, 400);
    let row = await listed(boss, 'dup');
    assert.deepEqual(row.refundDue.map(item => item.reference), ['BANK-2']);
    assert.equal(row.refundSettled, undefined);
    assert.equal((await boss('/api/admin/refund', { id: 'dup', reference: 'R-2', payment: 'BANK-2' })).status, 200);
    row = await listed(boss, 'dup');
    assert.equal(row.refundSettled, true);
    assert.equal(row.refundNeeded, true);
    // The bank reference stays used, and the order still cannot be paid or opened.
    assert.equal((await boss('/api/admin/confirm', { id: 'dup', reference: 'BANK-1' })).body.refundNeeded, true);
    assert.equal((await listed(boss, 'dup')).paid, false);
    // A new transfer on the same order needs its own refund.
    await boss('/api/admin/confirm', { id: 'dup', reference: 'BANK-3' });
    row = await listed(boss, 'dup');
    assert.equal(row.refundSettled, undefined);
    assert.deepEqual(row.refundDue.map(item => item.reference), ['BANK-3']);
  });
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import Stripe from 'stripe';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { createStorage } from '../storage.mjs';
import { publicOrderSummary } from '../order-progress.mjs';
import { clientOrder } from '../src/design/adapters.js';
import { cancelledOrderNotice, writeCourseStateRule } from '../src/course-state-gate.mjs';
import { storeText } from '../src/store-language.js';
import {
  COURSE_STATE_BLOCK_REASON,
  applyCourseStateBlock,
  enforceBlockedCourseOrders,
  logCourseStateRefundNeeded,
  paymentAccessDenied,
  paymentIntentReference,
  recordBlockedPayment,
  saveBlockedCourseRule,
  stripeExpireAlreadyClosed,
} from '../src/course-state-enforcement.mjs';

const root = path.resolve(import.meta.dirname, '..');

function lesson() {
  return { title: 'Hour', text: 'Read this lesson.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
}

function course(id, hours = 4) {
  return {
    id, title: 'Anger Management', titleEs: 'Manejo de la ira', hours, category: 'Anger Management',
    published: true, reviewed: true, demo: false, priceCents: hours * 100,
    lessons: Array.from({ length: hours }, () => lesson()),
  };
}

function order(id, extra) {
  return {
    id, user: 'buyer', paid: false, method: 'zelle', amount: 360, index: 0, elapsed: 0,
    courtOrderState: 'TX', course: course('anger-4'), ...extra,
  };
}

function closedError(status) {
  const error = new Error(`This Checkout Session has a status of \`${status}\`. Only Checkout Sessions with a status of \`open\` can be expired.`);
  error.type = 'StripeInvalidRequestError';
  error.raw = { message: error.message, type: 'invalid_request_error' };
  return error;
}

test('the Spanish court-order prompt uses tu and no other court-order line changes', () => {
  const prompt = 'Add the state where your court order was issued before you continue.';
  assert.equal(storeText('es', prompt), 'Indica el estado donde se emitió tu orden judicial antes de continuar.');
  assert.equal(storeText('en', prompt), prompt);
  assert.equal(storeText('es', 'State where your court order was issued'), 'Estado donde se emitió tu orden judicial');
  assert.equal(storeText('es', 'Choose the state where your court order was issued.'), 'Elige el estado donde se emitió tu orden judicial.');
  const source = fs.readFileSync(path.join(root, 'src/store-language.js'), 'utf8');
  assert.equal(source.includes('Indica el estado donde se emitió su orden judicial antes de continuar.'), false);
  assert.equal(
    cancelledOrderNotice('TX', 'en'),
    "This order was cancelled because this course isn't available for orders from Texas. Please don't send a payment. If you already sent one, we'll refund it.",
  );
  assert.equal(
    cancelledOrderNotice('NY', 'es'),
    'Este pedido fue cancelado porque este curso no está disponible para órdenes de Nueva York. No envíes ningún pago. Si ya lo enviaste, te lo reembolsaremos.',
  );
  const cancelled = order('cancelled-zelle', { status: 'cancelled', cancelReason: COURSE_STATE_BLOCK_REASON, paymentCode: 'ABC123' });
  const summary = publicOrderSummary(cancelled);
  const card = clientOrder({ ...summary, title: cancelled.course.title, category: cancelled.course.category });
  assert.equal(card.status, 'course_state_blocked');
  assert.equal(card.amountDue, undefined);
  assert.equal(card.courtOrderState, 'TX');
  assert.equal(summary.amount, undefined);
  const pending = clientOrder(publicOrderSummary(order('still-open', { paymentCode: 'PAY123' })));
  assert.equal(pending.status, 'pending_payment');
  assert.equal(pending.amountDue, '$3.60');
  const refunded = clientOrder(publicOrderSummary(order('needs-refund', {
    status: 'refund_needed', refundNeeded: true, cancelReason: COURSE_STATE_BLOCK_REASON, receivedReference: 'bank-ref-1',
  })));
  assert.equal(refunded.status, 'course_state_blocked');
  assert.equal(refunded.amountDue, undefined);
});

test('blocking a course cancels matching unpaid orders and leaves paid, other states, and other courses alone', async () => {
  const expired = [];
  const logs = [];
  const paid = order('paid-tx', { paid: true, method: 'zelle' });
  const otherState = order('zelle-ca', { courtOrderState: 'CA' });
  const otherCourse = order('zelle-other', { amount: 720, course: course('anger-8', 8) });
  const beforePaid = structuredClone(paid);
  const beforeState = structuredClone(otherState);
  const beforeCourse = structuredClone(otherCourse);
  const orders = {
    'paid-tx': paid,
    'zelle-tx': order('zelle-tx', { paymentCode: 'ABC123' }),
    'stripe-open': order('stripe-open', { method: 'stripe', amount: 400, checkout: 'cs_open' }),
    'stripe-done': order('stripe-done', { method: 'stripe', amount: 400, checkout: 'cs_done' }),
    'stripe-down': order('stripe-down', { method: 'stripe', amount: 400, checkout: 'cs_down' }),
    'zelle-ca': otherState,
    'zelle-other': otherCourse,
  };
  const first = await enforceBlockedCourseOrders(orders, { courseId: 'anger-4', state: 'tx', status: 'blocked' }, {
    now: '2026-12-15T00:00:00.000Z',
    log: line => logs.push(line),
    async expireSession(id) {
      expired.push(id);
      if (id === 'cs_done') throw closedError('complete');
      if (id === 'cs_down') {
        const error = new Error('network');
        error.code = 'api_connection_error';
        throw error;
      }
    },
  });
  assert.equal(first.cancelled, 4);
  assert.equal(first.zelleCancelled, 1);
  assert.equal(first.stripeExpired, 1);
  assert.equal(first.stripeExpireTolerated, 1);
  assert.equal(first.stripeExpireFailed, 1);
  assert.deepEqual(expired, ['cs_open', 'cs_done', 'cs_down']);
  for (const id of ['zelle-tx', 'stripe-open', 'stripe-done', 'stripe-down']) {
    assert.equal(orders[id].status, 'cancelled');
    assert.equal(orders[id].cancelReason, COURSE_STATE_BLOCK_REASON);
    assert.equal(orders[id].paid, false);
    assert.equal(orders[id].cancelledAt, '2026-12-15T00:00:00.000Z');
  }
  assert.deepEqual(orders['paid-tx'], beforePaid);
  assert.deepEqual(orders['zelle-ca'], beforeState);
  assert.deepEqual(orders['zelle-other'], beforeCourse);
  assert.equal(logs.some(line => line.includes('stripe_session_expire_failed') && line.includes('api_connection_error')), true);
  assert.equal(logs.some(line => line.includes('@')), false);
  assert.equal(stripeExpireAlreadyClosed(closedError('expired')), true);

  const again = await enforceBlockedCourseOrders(orders, { courseId: 'anger-4', state: 'TX', status: 'blocked' }, {
    async expireSession(id) { expired.push(id); },
  });
  assert.equal(again.cancelled, 0);
  assert.equal(again.alreadyCancelled, 4);
  assert.equal(again.zelleCancelled, 0);
  assert.equal(again.stripeExpired, 3);
  assert.equal(orders['zelle-tx'].cancelledAt, '2026-12-15T00:00:00.000Z');

  const allowed = await enforceBlockedCourseOrders(orders, { courseId: 'anger-4', state: 'TX', status: 'allowed' }, {
    async expireSession() { throw new Error('should not expire'); },
  });
  assert.equal(allowed.cancelled, 0);
  assert.equal(allowed.alreadyCancelled, 0);
});

test('confirm-time recheck denies access, and a late payment on a cancelled order is flagged for refund', () => {
  const pending = order('pending', { method: 'stripe', checkout: 'cs_open' });
  const blockedRules = [{ courseId: 'anger-4', state: 'TX', status: 'blocked' }];
  assert.equal(paymentAccessDenied(pending, blockedRules), true);
  assert.equal(paymentAccessDenied(pending, []), false);
  assert.equal(paymentAccessDenied(order('paid', { paid: true }), blockedRules), false);
  const cancelled = order('cancelled-zelle', { status: 'cancelled', cancelReason: COURSE_STATE_BLOCK_REASON, paymentCode: 'ABC123' });
  assert.equal(paymentAccessDenied(cancelled, []), true);
  const stamped = '2026-12-15T01:00:00.000Z';
  const recorded = recordBlockedPayment(cancelled, { method: 'zelle', reference: 'bank-ref-1', amount: 360 }, stamped);
  assert.equal(recorded.changed, true);
  assert.equal(cancelled.paid, false);
  assert.equal(cancelled.status, 'refund_needed');
  assert.equal(cancelled.refundNeeded, true);
  assert.equal(cancelled.receivedReference, 'bank-ref-1');
  assert.equal(cancelled.blockedPayment.reference, 'bank-ref-1');
  assert.equal(cancelled.blockedPayment.amount, 360);
  assert.equal(cancelled.cancelReason, COURSE_STATE_BLOCK_REASON);
  const second = recordBlockedPayment(cancelled, { method: 'zelle', reference: 'bank-ref-2', amount: 360 }, '2026-12-15T02:00:00.000Z');
  assert.equal(second.changed, false);
  assert.equal(cancelled.receivedReference, 'bank-ref-1');
  assert.equal(cancelled.paid, false);

  const stripeOrder = order('stripe-late', { method: 'stripe', checkout: 'cs_paid', status: 'cancelled', cancelReason: COURSE_STATE_BLOCK_REASON });
  recordBlockedPayment(stripeOrder, {
    method: 'stripe',
    reference: paymentIntentReference({ payment_intent: { id: 'pi_test_123' } }),
    sessionId: 'cs_paid',
    amount: 400,
  }, stamped);
  assert.equal(stripeOrder.paid, false);
  assert.equal(stripeOrder.refundNeeded, true);
  assert.equal(stripeOrder.receivedReference, 'pi_test_123');
  assert.equal(stripeOrder.blockedPayment.sessionId, 'cs_paid');
  assert.equal(paymentIntentReference({ payment_intent: 'pi_test_456' }), 'pi_test_456');

  const stillOpen = order('open-zelle');
  assert.equal(paymentAccessDenied(stillOpen, [{ courseId: 'anger-4', state: 'TX', status: 'allowed' }]), false);
  const logs = [];
  logCourseStateRefundNeeded(cancelled, line => logs.push(line));
  assert.match(logs[0], /"event":"course_state_refund_needed"/);
  assert.match(logs[0], /"orderId":"cancelled-zelle"/);
  assert.equal(logs[0].includes('@'), false);
  assert.equal(logs[0].includes('bank-ref'), false);
});

test('a stripe expire failure still leaves the saved rule in place', async () => {
  let saved = false;
  const orders = { open: order('open', { method: 'stripe', checkout: 'cs_open' }) };
  const logs = [];
  const result = await saveBlockedCourseRule(
    { courseId: 'anger-4', state: 'TX', status: 'blocked' },
    {
      async writeRule() {
        saved = true;
        return { courseId: 'anger-4', state: 'TX', status: 'blocked', reason: null };
      },
      orders,
      async expireSession() {
        const error = new Error('network');
        error.code = 'api_connection_error';
        throw error;
      },
      save() {},
      log: line => logs.push(line),
    },
  );
  assert.equal(saved, true);
  assert.equal(result.enforcement.stripeExpireFailed, 1);
  assert.equal(result.enforcement.cancelled, 1);
  assert.equal(orders.open.status, 'cancelled');
  assert.equal(orders.open.paid, false);
  assert.equal(logs[0].includes('stripe_session_expire_failed'), true);
  assert.equal(logs[0].includes('@'), false);
});

function ensureShell() {
  const file = path.join(root, 'dist/index.html');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<!doctype html><html><body><div id="root"></div></body></html>');
  }
}

function startServer(env) {
  ensureShell();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server did not start:\n' + output)), 15000);
    const onData = chunk => {
      output += chunk;
      if (output.includes('CourtOrdered.me running')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error('Server exited ' + code + '\n' + output));
    });
  });
  return { child, ready, output: () => output, stop: () => child.kill('SIGTERM') };
}

function freePort() {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

test('the file store cancels unpaid matching orders when a block is saved and keeps a late Zelle payment for refund', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-state-pay-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const buyerSession = 'ab'.repeat(32);
  const adminSession = 'cd'.repeat(32);
  const anger4 = course('anger-4');
  const anger8 = course('anger-8', 8);
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      buyer: { id: 'buyer', name: 'Sam Buyer', email: 'buyer@example.com', salt, password, admin: false },
      admin: { id: 'admin', name: 'Ari Admin', email: 'admin@example.com', salt, password, admin: true },
    },
    sessions: {
      [buyerSession]: { user: 'buyer', expires: Date.now() + 86400000 },
      [adminSession]: { user: 'admin', expires: Date.now() + 86400000 },
    },
    courses: { 'anger-4': anger4, 'anger-8': anger8 },
    orders: {
      'paid-tx': order('paid-tx', { paid: true, course: anger4 }),
      'zelle-tx': order('zelle-tx', { paymentCode: 'ABC123', paymentEmail: 'buyer@example.com', course: anger4 }),
      'stripe-tx': order('stripe-tx', { method: 'stripe', amount: 400, checkout: 'cs_test_open', course: anger4 }),
      'zelle-ca': order('zelle-ca', { courtOrderState: 'CA', paymentCode: 'CA1234', course: anger4 }),
      'zelle-other': order('zelle-other', { amount: 720, course: anger8 }),
    },
    supportThreads: {},
  }));
  const port = await freePort();
  const server = startServer({
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ENABLE_ZELLE_CHECKOUT: 'true',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_OFFICIAL_CERTIFICATES: 'true',
    APPROVED_CERTIFICATE_COURSES: 'anger-4,anger-8',
  });
  const admin = { Cookie: 'co=' + adminSession };
  const buyer = { Cookie: 'co=' + buyerSession };
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const allowed = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ courseId: 'anger-4', state: 'TX', status: 'allowed', reason: 'Sample internal note' }),
    });
    assert.equal(allowed.response.status, 200, allowed.data.error);
    assert.equal(allowed.data.enforcement, undefined);
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['zelle-tx'].status, undefined);

    const saved = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'Sample internal note' }),
    });
    assert.equal(saved.response.status, 200, saved.data.error);
    assert.equal(saved.data.enforcement.cancelled, 2);
    assert.equal(saved.data.enforcement.zelleCancelled, 1);
    assert.equal(saved.data.enforcement.stripeExpireFailed, 1);
    const rules = JSON.parse(fs.readFileSync(path.join(dir, 'course-state-rules.json'), 'utf8'));
    assert.equal(rules[0].status, 'blocked');
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.orders['zelle-tx'].status, 'cancelled');
    assert.equal(stored.orders['zelle-tx'].cancelReason, 'course_state_blocked');
    assert.equal(stored.orders['zelle-tx'].paid, false);
    assert.equal(stored.orders['stripe-tx'].status, 'cancelled');
    assert.equal(stored.orders['stripe-tx'].cancelReason, 'course_state_blocked');
    assert.equal(stored.orders['paid-tx'].paid, true);
    assert.equal(stored.orders['paid-tx'].status, undefined);
    assert.equal(stored.orders['zelle-ca'].status, undefined);
    assert.equal(stored.orders['zelle-ca'].paid, false);
    assert.equal(stored.orders['zelle-other'].status, undefined);
    // The server writes this line to its own process output, which can arrive just after the response.
    for (let i = 0; i < 100 && !/stripe_session_expire_failed/.test(server.output()); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.match(server.output(), /stripe_session_expire_failed/);
    assert.equal(server.output().includes('buyer@example.com'), false);

    const deniedBuyer = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ courseId: 'anger-4', state: 'TX', status: 'blocked' }),
    });
    assert.equal(deniedBuyer.response.status, 403);

    const late = await jsonRequest(base + '/api/admin/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ id: 'zelle-tx', reference: 'bank-ref-1' }),
    });
    assert.equal(late.response.status, 200, late.data.error);
    assert.equal(late.data.refundNeeded, true);
    const afterPay = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['zelle-tx'];
    assert.equal(afterPay.paid, false);
    assert.equal(afterPay.status, 'refund_needed');
    assert.equal(afterPay.refundNeeded, true);
    assert.equal(afterPay.receivedReference, 'bank-ref-1');
    assert.equal(afterPay.blockedPayment.reference, 'bank-ref-1');
    assert.equal(afterPay.index, 0);
    const customer = await jsonRequest(base + '/api/order/zelle-tx', { headers: buyer });
    assert.equal(customer.response.status, 200, customer.data.error);
    assert.equal(customer.data.paid, false);
    assert.deepEqual(customer.data.course.lessons, []);
    assert.equal(customer.data.refundNeeded, undefined);
    assert.equal(customer.data.status, undefined);
    assert.equal(customer.data.courseStateBlocked, true);
    assert.equal(customer.data.courtOrderState, 'TX');
    assert.equal(customer.data.amount, undefined);
    assert.equal(customer.data.reference, undefined);
    assert.equal(customer.data.zelle, undefined);
    assert.equal(customer.data.paymentEmail, undefined);
    assert.equal(JSON.stringify(customer.data).includes('course_state_blocked'), false);
    assert.equal(JSON.stringify(customer.data).includes('bank-ref-1'), false);
    assert.equal(JSON.stringify(customer.data).includes('refund'), false);
    assert.equal(JSON.stringify(customer.data).includes('ABC123'), false);
    const pendingView = await jsonRequest(base + '/api/order/zelle-ca', { headers: buyer });
    assert.equal(pendingView.data.courseStateBlocked, undefined);
    assert.equal(pendingView.data.amount, 360);
    assert.equal(pendingView.data.paid, false);
    const home = await jsonRequest(base + '/api/admin', { headers: admin });
    const flagged = home.data.orders.find(item => item.id === 'zelle-tx');
    assert.equal(flagged.refundNeeded, true);
    assert.equal(flagged.status, 'refund_needed');
    assert.equal(flagged.receivedReference, 'bank-ref-1');
    assert.equal(flagged.paid, false);
    const log = server.output();
    assert.match(log, /"event":"course_state_refund_needed"/);
    assert.equal(log.includes('buyer@example.com'), false);
    assert.equal(log.includes('Sam Buyer'), false);

    const repeat = await jsonRequest(base + '/api/admin/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ id: 'zelle-tx', reference: 'bank-ref-9' }),
    });
    assert.equal(repeat.response.status, 200, repeat.data.error);
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['zelle-tx'].receivedReference, 'bank-ref-1');
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['zelle-tx'].paid, false);

    const sent = await jsonRequest(base + '/api/admin/zelle-request-sent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ id: 'zelle-tx' }),
    });
    assert.equal(sent.response.status, 400);
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['zelle-tx'].zelleRequestSentAt, undefined);

    const openState = await jsonRequest(base + '/api/admin/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ id: 'zelle-ca', reference: 'bank-ref-ca' }),
    });
    assert.equal(openState.response.status, 200, openState.data.error);
    assert.equal(openState.data.refundNeeded, undefined);
    const ca = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['zelle-ca'];
    assert.equal(ca.paid, true);
    assert.equal(ca.reference, 'bank-ref-ca');
    assert.equal(ca.refundNeeded, undefined);
  } finally {
    server.stop();
  }
});

test('a completed Stripe checkout does not grant access when the snapshotted state is blocked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-state-stripe-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const buyerSession = 'ef'.repeat(32);
  const anger4 = course('anger-4');
  const anger8 = course('anger-8', 8);
  fs.writeFileSync(path.join(dir, 'course-state-rules.json'), JSON.stringify([
    { courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'Sample internal note', updatedAt: '2026-12-15T00:00:00.000Z' },
  ]));
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      buyer: { id: 'buyer', name: 'Sam Buyer', email: 'buyer@example.com', salt, password, admin: false },
    },
    sessions: { [buyerSession]: { user: 'buyer', expires: Date.now() + 86400000 } },
    courses: { 'anger-4': anger4, 'anger-8': anger8 },
    orders: {
      'stripe-tx': order('stripe-tx', { method: 'stripe', amount: 400, checkout: 'cs_test_open', course: anger4 }),
      'stripe-ca': order('stripe-ca', { method: 'stripe', amount: 400, checkout: 'cs_test_ca', courtOrderState: 'CA', course: anger4 }),
    },
    supportThreads: {},
  }));
  const port = await freePort();
  const secret = 'whsec_test';
  const server = startServer({
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ENABLE_ZELLE_CHECKOUT: 'true',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_STRIPE: 'true',
    STRIPE_SECRET_KEY: 'sk_test_51234567890',
    STRIPE_WEBHOOK_SECRET: secret,
  });
  function signed(event) {
    const payload = JSON.stringify(event);
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
    return { payload, signature };
  }
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const blockedEvent = {
      id: 'evt_block', object: 'event', type: 'checkout.session.completed',
      data: { object: {
        id: 'cs_test_open', object: 'checkout.session', payment_status: 'paid',
        amount_total: 400, currency: 'usd', payment_intent: 'pi_test_block',
        metadata: { order: 'stripe-tx' },
      } },
    };
    const blockedBody = signed(blockedEvent);
    const blocked = await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': blockedBody.signature },
      body: blockedBody.payload,
    });
    assert.equal(blocked.status, 200);
    const denied = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['stripe-tx'];
    assert.equal(denied.paid, false);
    assert.equal(denied.status, 'refund_needed');
    assert.equal(denied.refundNeeded, true);
    assert.equal(denied.receivedReference, 'pi_test_block');
    assert.equal(denied.blockedPayment.sessionId, 'cs_test_open');
    const customer = await jsonRequest(base + '/api/order/stripe-tx', { headers: { Cookie: 'co=' + buyerSession } });
    assert.equal(customer.data.paid, false);
    assert.deepEqual(customer.data.course.lessons, []);
    assert.equal(JSON.stringify(customer.data).includes('pi_test_block'), false);
    assert.equal(JSON.stringify(customer.data).includes('refundNeeded'), false);
    const openEvent = {
      id: 'evt_open', object: 'event', type: 'checkout.session.completed',
      data: { object: {
        id: 'cs_test_ca', object: 'checkout.session', payment_status: 'paid',
        amount_total: 400, currency: 'usd', payment_intent: 'pi_test_open',
        metadata: { order: 'stripe-ca' },
      } },
    };
    const openBody = signed(openEvent);
    const opened = await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': openBody.signature },
      body: openBody.payload,
    });
    assert.equal(opened.status, 200);
    const allowed = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['stripe-ca'];
    assert.equal(allowed.paid, true);
    assert.equal(allowed.refundNeeded, undefined);
    assert.match(server.output(), /"event":"course_state_refund_needed"/);
    assert.equal(server.output().includes('buyer@example.com'), false);
    assert.equal(server.output().includes('pi_test_block'), false);
  } finally {
    server.stop();
  }
});

test('postgres saves the block before checkout expiration and cancels the same unpaid orders', async () => {
  const previous = process.env.DATABASE_URL;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-state-pay-pg-'));
  const anger4 = course('anger-4');
  const orders = {
    'paid-tx': order('paid-tx', { paid: true, course: anger4 }),
    'zelle-tx': order('zelle-tx', { course: anger4 }),
    'stripe-tx': order('stripe-tx', { method: 'stripe', amount: 400, checkout: 'cs_done', course: anger4 }),
    'zelle-ca': order('zelle-ca', { courtOrderState: 'CA', course: anger4 }),
  };
  const snapshot = {
    users: { admin: { id: 'admin', admin: true } },
    sessions: {},
    courses: { 'anger-4': anger4 },
    orders,
    supportThreads: {},
  };
  const inserted = [];
  const events = [];
  let transactionOpen = false;
  function answer(config) {
    const text = typeof config === 'string' ? config : String(config?.text || '');
    const values = typeof config === 'string' ? [] : (config?.values || []);
    if (text === 'BEGIN') {
      transactionOpen = true;
      events.push('begin');
    }
    if (text === 'COMMIT' || text === 'ROLLBACK') {
      transactionOpen = false;
      events.push(text === 'COMMIT' ? 'commit' : 'rollback');
    }
    if (/UPDATE courtordered_state SET snapshot/.test(text)) events.push('save');
    if (/INSERT INTO course_state_rules/.test(text)) {
      inserted.push(values);
      return { rowCount: 1, rows: [] };
    }
    if (/SELECT snapshot FROM/.test(text)) return { rowCount: 1, rows: [{ snapshot }] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object', course_library: 'snapshot' }] };
    }
    if (/SELECT course_library FROM/.test(text)) return { rowCount: 1, rows: [{ course_library: 'snapshot' }] };
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/UPDATE courtordered_state SET snapshot/.test(text)) return { rowCount: 1, rows: [] };
    return { rowCount: 0, rows: [] };
  }
  class Pool {
    constructor() {}
    on() {}
    async end() {}
    query(config, values) {
      const queryConfig = typeof config === 'string' ? { text: config, values: values || [] } : config;
      return Promise.resolve(answer(queryConfig));
    }
    async connect() {
      return { query: (config, values) => this.query(config, values), release() {} };
    }
  }
  let storage;
  let httpServer;
  const expired = [];
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  try {
    storage = await createStorage(path.join(dir, 'unused.json'), snapshot, undefined, { Pool, env: {} });
    const app = express();
    app.use(express.json());
    app.use('/api', storage.middleware);
    app.post('/api/admin/course-state-rules', async (req, res, next) => {
      try {
        const applied = await applyCourseStateBlock({
          writeRule: () => writeCourseStateRule(req.body, {
            courses: storage.db.courses,
            readCourse: id => storage.readAdminCourse(id),
            saveRule: rule => storage.saveCourseStateRule(rule),
          }),
          orders: storage.db.orders,
          save: storage.save,
          respondAfterCommit: storage.respondAfterCommit,
          async expireSession(id) {
            assert.equal(transactionOpen, false);
            assert.equal(events.at(-1), 'commit');
            events.push('expire');
            expired.push(id);
            throw closedError('expired');
          },
        });
        if (applied.body?.error) return res.status(400).json({ error: applied.body.error });
        if (applied.deferred) {
          res.end();
          return;
        }
        res.json(applied.body);
      } catch (error) {
        next(error);
      }
    });
    httpServer = await new Promise(resolve => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    const base = 'http://127.0.0.1:' + httpServer.address().port;
    const saved = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'Sample internal note' }),
    });
    assert.equal(saved.response.status, 200, saved.data.error);
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0][1], 'TX');
    assert.equal(inserted[0][2], 'blocked');
    assert.equal(saved.data.enforcement.cancelled, 2);
    assert.equal(saved.data.enforcement.zelleCancelled, 1);
    assert.equal(saved.data.enforcement.stripeExpireTolerated, 1);
    assert.deepEqual(expired, ['cs_done']);
    assert.deepEqual(events.slice(-4), ['begin', 'save', 'commit', 'expire']);
    assert.equal(events.includes('save'), true);
    assert.equal(events.filter(event => event === 'expire').length, 1);
    assert.equal(snapshot.orders['zelle-tx'].status, 'cancelled');
    assert.equal(snapshot.orders['zelle-tx'].cancelReason, 'course_state_blocked');
    assert.equal(snapshot.orders['stripe-tx'].status, 'cancelled');
    assert.equal(snapshot.orders['paid-tx'].paid, true);
    assert.equal(snapshot.orders['paid-tx'].status, undefined);
    assert.equal(snapshot.orders['zelle-ca'].status, undefined);
  } finally {
    if (httpServer) await new Promise(resolve => httpServer.close(resolve));
    await storage?.close();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test('a payment without a court order state is held once and never opens the course', async () => {
  const { holdStatelessPayment } = await import('../src/course-state-enforcement.mjs');
  const { cancelUnpaidWithdrawnOrders } = await import('../src/course-state-enforcement.mjs');
  const { withdrawnCourseIds } = await import('../src/unsellable-courses.mjs');
  const logs = [];
  const payment = { method: 'stripe', reference: 'pi_synthetic', sessionId: 'cs_synthetic', amount: 400 };
  const options = { now: '2026-12-22T07:00:00.000Z', log: line => logs.push(JSON.parse(line)) };
  for (const courtOrderState of [undefined, null, '', 'ZZ']) {
    const order = { id: 'o1', course: { id: 'anger-4' }, method: 'stripe', amount: 400, paid: false, courtOrderState };
    assert.equal(holdStatelessPayment(order, payment, options), true);
    assert.equal(holdStatelessPayment(order, payment, options), false);
    assert.equal(order.paid, false);
    assert.deepEqual(order.heldPayment, { ...payment, receivedAt: options.now });
  }
  assert.equal(logs.length, 4);
  assert.equal(logs[0].event, 'payment_waiting_for_court_state');
  for (const order of [{ courtOrderState: ' fl ' }, { paid: true }, { refundNeeded: true }, { course: { demo: true } }]) {
    assert.equal(holdStatelessPayment(order, payment, options), false);
    assert.equal(order.heldPayment, undefined);
  }
  // A bank reference on a waiting Zelle payment cannot confirm a second order.
  const { zelleReferenceTaken } = await import('../src/course-state-enforcement.mjs');
  assert.equal(zelleReferenceTaken({ z: { id: 'z', method: 'zelle', paid: false, reference: 'bank-1', heldPayment: { reference: 'bank-1' } } }, 'other', 'bank-1'), true);
  const id = [...withdrawnCourseIds][0];
  const waiting = { id: 'o2', course: { id }, method: 'stripe', amount: 400, paid: false, heldPayment: { ...payment } };
  cancelUnpaidWithdrawnOrders({ o2: waiting });
  assert.equal(waiting.refundNeeded, true);
  assert.equal(waiting.blockedPayment.reference, 'pi_synthetic');
  assert.equal(waiting.heldPayment, undefined);
});

test('a second payment for a course the buyer already has is flagged once and never opens a copy', async () => {
  const { DUPLICATE_PAYMENT_REASON, customerDuplicatePayment, flagWaitingDuplicates, paidSibling, recordDuplicatePayment } = await import('../src/course-state-enforcement.mjs');
  const make = (id, extra = {}) => ({ id, user: 'u1', course: { id: 'anger-4' }, method: 'stripe', amount: 400, paid: false, ...extra });
  const heldPayment = { method: 'stripe', reference: 'pi_second', sessionId: 'cs_second', amount: 400, receivedAt: '2026-12-01T00:00:00.000Z' };
  const paid = make('paid', { paid: true });
  const orders = {
    paid, waiting: make('waiting', { heldPayment }), unpaid: make('unpaid'),
    other: make('other', { user: 'u2', heldPayment }), course: make('course', { course: { id: 'theft-4' }, heldPayment }),
  };
  assert.equal(paidSibling(orders, orders.waiting), paid);
  for (const id of ['paid', 'other', 'course']) assert.equal(paidSibling(orders, orders[id]), null);
  assert.equal(paidSibling(orders, make('demo', { course: { id: 'anger-4', demo: true } })), null);
  const inTexas = make('tx', { paid: true, courtOrderState: 'TX' });
  assert.equal(paidSibling({ inTexas }, make('ca', { courtOrderState: 'CA' })), null);
  assert.equal(paidSibling({ inTexas }, make('tx2', { courtOrderState: ' tx ' })), inTexas);
  assert.equal(paidSibling({ inTexas }, make('none')), inTexas);
  const logs = [], options = { log: line => logs.push(JSON.parse(line)) };
  assert.equal(flagWaitingDuplicates(orders, orders.unpaid, options), false);
  assert.equal(flagWaitingDuplicates(orders, paid, options), true);
  assert.equal(flagWaitingDuplicates(orders, paid, options), false);
  assert.equal(recordDuplicatePayment(orders.waiting, { reference: 'pi_later' }, options), false);
  assert.equal(orders.waiting.paid, false);
  assert.equal(orders.waiting.heldPayment, undefined);
  assert.equal(orders.waiting.cancelReason, DUPLICATE_PAYMENT_REASON);
  assert.deepEqual(orders.waiting.blockedPayment, heldPayment);
  assert.equal(orders.waiting.receivedReference, 'pi_second');
  assert.equal(customerDuplicatePayment(orders.waiting), true);
  assert.equal(customerDuplicatePayment(paid), false);
  for (const id of ['other', 'course']) assert.deepEqual(orders[id].heldPayment, heldPayment);
  assert.deepEqual(logs.map(line => line.event), ['duplicate_payment_refund_needed']);
});

test('every distinct payment on an order flagged for refund is kept, and a repeat changes nothing', async () => {
  const { keepLaterPayment, zelleReferenceTaken } = await import('../src/course-state-enforcement.mjs');
  const logs = [], options = { now: '2026-12-22T00:00:00.000Z', log: line => logs.push(line) };
  const flagged = { id: 'z1', user: 'u1', course: { id: 'anger-4' }, method: 'zelle', amount: 400, paid: false };
  assert.equal(keepLaterPayment(flagged, { method: 'zelle', reference: 'bank-a' }, options), false);
  recordBlockedPayment(flagged, { method: 'zelle', reference: 'bank-a', amount: 400 }, options.now);
  assert.equal(keepLaterPayment(flagged, { method: 'zelle', reference: 'bank-a' }, options), false);
  assert.equal(keepLaterPayment(flagged, { method: 'zelle', reference: 'bank-b', amount: 400 }, options), true);
  assert.equal(keepLaterPayment(flagged, { method: 'zelle', reference: ' bank-b ' }, options), false);
  assert.equal(keepLaterPayment(flagged, { method: 'zelle', reference: 'bank-c' }, options), true);
  assert.equal(keepLaterPayment(flagged, { method: 'zelle' }, options), false);
  assert.deepEqual(flagged.laterPayments.map(later => later.reference), ['bank-b', 'bank-c']);
  assert.equal(flagged.receivedReference, 'bank-a');
  assert.equal(zelleReferenceTaken({ flagged }, 'z2', 'bank-b'), true);
  assert.equal(zelleReferenceTaken({ flagged }, 'z2', 'bank-d'), false);
  assert.equal(logs.length, 2);
  assert.equal(logs.join('').includes('bank-'), false);
  const card = { id: 's1', method: 'stripe', paid: false, refundNeeded: true, blockedPayment: { method: 'stripe', reference: null, sessionId: 'cs_1' } };
  assert.equal(keepLaterPayment(card, { method: 'stripe', reference: 'pi_1', sessionId: 'cs_1' }, options), false);
});

test('a waiting payment that names a different state is not a duplicate', async () => {
  const { flagWaitingDuplicates } = await import('../src/course-state-enforcement.mjs');
  const make = (id, extra) => ({ id, user: 'u1', course: { id: 'anger-4' }, amount: 400, paid: false, ...extra });
  const heldPayment = { method: 'stripe', reference: 'pi_ca', amount: 400, receivedAt: '2026-12-01T00:00:00.000Z' };
  const paid = make('tx', { paid: true, courtOrderState: 'TX' });
  const orders = { paid, ca: make('ca', { courtOrderState: 'CA', heldPayment }), tx2: make('tx2', { courtOrderState: 'TX', heldPayment }) };
  assert.equal(flagWaitingDuplicates(orders, paid, { log() {} }), true);
  assert.deepEqual(orders.ca.heldPayment, heldPayment);
  assert.equal(orders.ca.refundNeeded, undefined);
  assert.equal(orders.tx2.refundNeeded, true);
});

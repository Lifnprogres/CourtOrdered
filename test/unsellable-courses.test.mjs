import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { courseCanIssue, isSellable, orderCanIssue, regulatedTopicSet } from '../src/eligibility.mjs';
import { clientOrder } from '../src/design/adapters.js';
import { publicOrderSummary } from '../order-progress.mjs';
import {
  cancelUnpaidWithdrawnOrders,
  customerComingSoon,
  recordBlockedPayment,
  withdrawUnsellableOpenOrders,
  WITHDRAWN_SALE_REASON,
} from '../src/course-state-enforcement.mjs';
import { isWithdrawnCourse, withdrawnCourseFamilies, withdrawnCourseIds } from '../src/unsellable-courses.mjs';
import planned from '../src/catalog.json' with { type: 'json' };

const root = path.resolve(import.meta.dirname, '..');
const regulated = regulatedTopicSet(planned);

const readyOptions = {
  certificatesEnabled: true,
  approvedIds: new Set([
    'course-dui-awareness-4h',
    'course-anger-management-4h',
    'anger-4',
    'course-victim-impact-4h',
    'course-ebike-escooter-safety-2h',
    'course-child-abuse-prevention-2h',
    'course-vaping-awareness-1h',
    'dv-4',
  ]),
  regulated,
  demo: false,
  salesEnabled: true,
  paymentReady: true,
};

function readyCourse(id, category) {
  return { id, category, published: true, reviewed: true, demo: false, hours: 4, priceCents: 400 };
}

test('withdrawn course ids are an exact set and leave neighboring courses alone', () => {
  const listed = Object.values(withdrawnCourseFamilies).flat();
  assert.equal(new Set(listed).size, listed.length);
  assert.equal(withdrawnCourseIds.size, listed.length);
  for (const id of listed) {
    assert.equal(isWithdrawnCourse(id), true);
    assert.match(id, /^course-[a-z0-9-]+$/);
  }
  for (const id of [
    'course-anger-management-4h',
    'course-anger-management-52h',
    'anger-4',
    'course-victim-impact-4h',
    'course-victim-impact-6h',
    'course-victim-impact-awareness-2h',
    'course-ebike-escooter-safety-2h',
    'course-ebike-escooter-safety-4h',
    'course-child-abuse-prevention-2h',
    'course-child-abuse-prevention-8h',
    'course-vaping-awareness-1h',
    'plan-146',
    'plan-148',
    'course-dui-awareness',
    'course-dui-awareness-4h-extra',
    'course-road-safety',
    'dui-awareness',
    'dv-4',
  ]) {
    assert.equal(isWithdrawnCourse(id), false, id);
  }
  const covered = new Map([
    ['DUI/DWI Awareness (Education Only)', 'course-dui-awareness-'],
    ['Domestic Violence Awareness (Education Only)', 'course-dv-awareness-'],
    ['Substance Abuse Education', 'course-substance-education-'],
    ['Parenting Education', 'course-parenting-education-'],
    ['High-Conflict Co-Parenting', 'course-high-conflict-coparenting-'],
    ['Alcohol Awareness', 'course-alcohol-awareness-'],
    ['Marijuana & THC Awareness', 'course-thc-awareness-'],
    ['Minor in Possession Awareness', 'course-minor-possession-awareness-'],
    ['Road Safety & Responsible Driving', 'course-road-safety-'],
  ]);
  for (const [category, prefix] of covered) {
    const hours = planned.filter(item => item.category === category && item.hours > 0).map(item => item.hours);
    assert.ok(hours.length > 0, category);
    for (const hoursValue of hours) {
      assert.equal(withdrawnCourseIds.has(prefix + hoursValue + 'h'), true, category + ' ' + hoursValue);
    }
  }
  for (const hoursValue of [8, 10, 12, 16]) {
    assert.equal(withdrawnCourseIds.has('course-coparenting-' + hoursValue + 'h'), true);
  }
  for (const hoursValue of [2, 4, 6]) {
    assert.equal(withdrawnCourseIds.has('course-coparenting-skills-' + hoursValue + 'h'), true);
  }
  assert.equal(withdrawnCourseIds.has('course-vaping-tobacco-2h'), true);
  assert.equal(withdrawnCourseIds.has('course-vaping-tobacco-4h'), true);
  const vapingHours = planned.filter(item => item.category === 'Vaping & Tobacco Awareness').map(item => item.hours);
  assert.deepEqual(vapingHours, [1, 2, 4]);
  const batterer = planned.find(item => item.category === 'Batterer intervention education');
  assert.equal(batterer.regulated, true);
  assert.equal(batterer.hours, 0);
  assert.equal([...withdrawnCourseIds].some(id => id.includes('batter') || id.includes('victim') || id.includes('ebike') || id.includes('child-abuse')), false);
});

test('withdrawn courses are not sellable and paid enrollments can still be certified', () => {
  const dui = readyCourse('course-dui-awareness-4h', 'DUI/DWI Awareness (Education Only)');
  const anger = readyCourse('course-anger-management-4h', 'Anger Management');
  assert.equal(isSellable(dui, readyOptions), false);
  assert.equal(isSellable({ ...dui, salesPaused: false }, readyOptions), false);
  assert.equal(courseCanIssue(dui, readyOptions), true);
  assert.equal(orderCanIssue({ course: dui, acceptance: { confirmed: true } }, readyOptions), true);
  assert.equal(isSellable(anger, readyOptions), true);
  assert.equal(isSellable(readyCourse('anger-4', 'Anger Management'), readyOptions), true);
  assert.equal(isSellable(readyCourse('course-victim-impact-4h', 'Victim Impact Awareness'), readyOptions), true);
  assert.equal(isSellable(readyCourse('course-ebike-escooter-safety-2h', 'E-Bike & E-Scooter Safety'), readyOptions), true);
  assert.equal(isSellable(readyCourse('course-child-abuse-prevention-2h', 'Child Abuse Prevention & Awareness'), readyOptions), true);
  assert.equal(isSellable(readyCourse('course-vaping-awareness-1h', 'Vaping & Tobacco Awareness'), readyOptions), true);
  assert.equal(isSellable(readyCourse('dv-4', 'Domestic Violence Awareness (Education Only)'), readyOptions), true);
  assert.equal(isSellable({ id: 'course-dui-awareness-4h', published: true, demo: true }, { ...readyOptions, demo: true }), false);
});

test('cancelling unpaid withdrawn orders is idempotent and expires Stripe after the save', async () => {
  const order = (id, extra) => ({
    id, paid: false, method: 'zelle', amount: 360, courtOrderState: 'TX', course: { id: 'course-dui-awareness-4h' }, ...extra,
  });
  const paid = order('paid', { paid: true, method: 'stripe' });
  const anger = order('anger', { course: { id: 'course-anger-management-4h' }, method: 'zelle' });
  const victim = order('victim', { course: { id: 'course-victim-impact-4h' } });
  const ebike = order('ebike', { course: { id: 'course-ebike-escooter-safety-2h' } });
  const child = order('child', { course: { id: 'course-child-abuse-prevention-4h' } });
  const vaping = order('vaping', { course: { id: 'course-vaping-awareness-1h' } });
  const stateBlocked = order('state', { status: 'cancelled', cancelReason: 'course_state_blocked', cancelledAt: '2026-12-01T00:00:00.000Z' });
  const refunded = order('refunded', { status: 'refund_needed', refundNeeded: true });
  const stripe = order('stripe', { method: 'stripe', checkout: 'cs_test_open' });
  const zelle = order('zelle');
  const orders = { paid, anger, victim, ebike, child, vaping, stateBlocked, refunded, stripe, zelle };
  const events = [];
  const first = await withdrawUnsellableOpenOrders(async fn => {
    const returned = await fn({ orders });
    events.push(returned === false ? 'skip' : 'save');
  }, {
    now: '2026-12-15T00:00:00.000Z',
    expireSession: async id => { events.push('expire:' + id); },
  });
  assert.deepEqual(events, ['save', 'expire:cs_test_open']);
  assert.equal(first.cancelled, 2);
  assert.equal(first.zelleCancelled, 1);
  assert.equal(first.stripeExpired, 1);
  assert.equal(stripe.status, 'cancelled');
  assert.equal(stripe.cancelReason, WITHDRAWN_SALE_REASON);
  assert.equal(zelle.status, 'cancelled');
  assert.equal(zelle.cancelledAt, '2026-12-15T00:00:00.000Z');
  assert.equal(paid.paid, true);
  assert.equal(paid.status, undefined);
  assert.equal(anger.status, undefined);
  assert.equal(victim.status, undefined);
  assert.equal(ebike.status, undefined);
  assert.equal(child.status, undefined);
  assert.equal(vaping.status, undefined);
  assert.equal(stateBlocked.cancelReason, 'course_state_blocked');
  assert.equal(stateBlocked.cancelledAt, '2026-12-01T00:00:00.000Z');
  assert.equal(refunded.status, 'refund_needed');
  const again = await withdrawUnsellableOpenOrders(async fn => {
    const returned = await fn({ orders });
    events.push(returned === false ? 'skip' : 'save');
  }, { expireSession: async id => { events.push('expire:' + id); } });
  assert.equal(again.cancelled, 0);
  assert.equal(again.alreadyCancelled, 2);
  assert.equal(stripe.cancelledAt, '2026-12-15T00:00:00.000Z');
  assert.deepEqual(events.slice(2), ['skip', 'expire:cs_test_open']);
  const summary = publicOrderSummary({ ...zelle, course: { ...zelle.course, title: 'DUI', hours: 4, lessons: [{ minutes: 60 }], demo: false }, index: 0, elapsed: 0 });
  const card = clientOrder({ ...summary, title: 'DUI', category: 'DUI/DWI Awareness (Education Only)' });
  assert.equal(customerComingSoon(zelle), true);
  assert.equal(summary.comingSoon, true);
  assert.equal(summary.courseStateBlocked, undefined);
  assert.equal(summary.amount, undefined);
  assert.equal(card.status, 'coming_soon');
  assert.equal(card.amountDue, undefined);
  assert.equal(card.courtOrderState, undefined);
  const recorded = recordBlockedPayment(zelle, { method: 'zelle', reference: 'bank-ref-1', amount: 360, cancelReason: WITHDRAWN_SALE_REASON });
  assert.equal(recorded.changed, true);
  assert.equal(zelle.status, 'refund_needed');
  assert.equal(zelle.refundNeeded, true);
  assert.equal(zelle.cancelReason, WITHDRAWN_SALE_REASON);
  assert.equal(recordBlockedPayment(zelle, { method: 'zelle', reference: 'bank-ref-2', amount: 360 }).changed, false);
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

test('startup cancels unpaid withdrawn orders, rejects new checkout, and keeps paid access', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-unsellable-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const buyerSession = 'ab'.repeat(32);
  const adminSession = 'cd'.repeat(32);
  const lesson = { title: 'Hour', text: 'Read this lesson.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
  const dui = {
    id: 'course-dui-awareness-4h', title: 'DUI/DWI Awareness: Preventing Impaired Driving', hours: 4,
    category: 'DUI/DWI Awareness (Education Only)', published: true, reviewed: true, demo: false, priceCents: 400,
    lessons: [lesson],
  };
  const anger = {
    id: 'course-anger-management-4h', title: 'Anger Management', hours: 4, category: 'Anger Management',
    published: true, reviewed: true, demo: false, priceCents: 400, lessons: [lesson],
  };
  const victim = {
    id: 'course-victim-impact-4h', title: 'Victim Impact Awareness', hours: 4, category: 'Victim Impact Awareness',
    published: true, reviewed: true, demo: false, priceCents: 400, lessons: [lesson],
  };
  const stamp = '2026-12-14T00:00:00.000Z';
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      buyer: { id: 'buyer', name: 'Ada Learner', email: 'buyer@example.com', salt, password, admin: false },
      admin: { id: 'admin', name: 'Ari Admin', email: 'admin@example.com', salt, password, admin: true },
    },
    sessions: {
      [buyerSession]: { user: 'buyer', expires: Date.now() + 86400000 },
      [adminSession]: { user: 'admin', expires: Date.now() + 86400000 },
    },
    courses: { [dui.id]: dui, [anger.id]: anger, [victim.id]: victim },
    orders: {
      'dui-zelle': {
        id: 'dui-zelle', user: 'buyer', paid: false, method: 'zelle', amount: 360, index: 0, elapsed: 0,
        paymentCode: 'OPEN1', paymentEmail: 'buyer@example.com', courtOrderState: 'TX', course: dui,
      },
      'dui-stripe': {
        id: 'dui-stripe', user: 'buyer', paid: false, method: 'stripe', amount: 400, index: 0, elapsed: 0,
        checkout: 'cs_test_open', courtOrderState: 'TX', course: dui,
      },
      'dui-paid': {
        id: 'dui-paid', user: 'buyer', paid: true, method: 'stripe', amount: 400, index: 0, elapsed: 3600, last: 0,
        acceptance: { confirmed: true }, course: dui,
      },
      'dui-again': {
        id: 'dui-again', user: 'buyer', paid: false, method: 'zelle', amount: 360, index: 0, elapsed: 0,
        status: 'cancelled', cancelReason: WITHDRAWN_SALE_REASON, cancelledAt: stamp, course: dui,
      },
      'anger-open': {
        id: 'anger-open', user: 'buyer', paid: false, method: 'zelle', amount: 360, index: 0, elapsed: 0,
        paymentCode: 'ANGER1', paymentEmail: 'buyer@example.com', course: anger,
      },
      'victim-open': {
        id: 'victim-open', user: 'buyer', paid: false, method: 'zelle', amount: 360, index: 0, elapsed: 0, course: victim,
      },
    },
    supportThreads: {},
  }));
  const port = await freePort();
  const env = {
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ENABLE_ZELLE_CHECKOUT: 'true',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_OFFICIAL_CERTIFICATES: 'true',
    APPROVED_CERTIFICATE_COURSES: 'course-dui-awareness-4h,course-anger-management-4h,course-victim-impact-4h',
  };
  const buyer = { Cookie: 'co=' + buyerSession };
  const admin = { Cookie: 'co=' + adminSession };
  const server = startServer(env);
  try {
    await server.ready;
    assert.match(server.output(), /stripe_session_expire_failed/);
    assert.match(server.output(), /stripe_unconfigured/);
    assert.equal(server.output().includes('buyer@example.com'), false);
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.orders['dui-zelle'].status, 'cancelled');
    assert.equal(stored.orders['dui-zelle'].cancelReason, WITHDRAWN_SALE_REASON);
    assert.equal(stored.orders['dui-zelle'].paid, false);
    assert.equal(stored.orders['dui-stripe'].status, 'cancelled');
    assert.equal(stored.orders['dui-stripe'].cancelReason, WITHDRAWN_SALE_REASON);
    assert.equal(stored.orders['dui-paid'].paid, true);
    assert.equal(stored.orders['dui-paid'].status, undefined);
    assert.equal(stored.orders['dui-again'].cancelledAt, stamp);
    assert.equal(stored.orders['anger-open'].status, undefined);
    assert.equal(stored.orders['victim-open'].status, undefined);
    assert.equal(fs.existsSync(path.join(dir, 'course-state-rules.json')), false);
    const base = 'http://127.0.0.1:' + port;
    const catalog = await jsonRequest(base + '/api/catalog');
    assert.equal(catalog.data.find(course => course.id === 'course-dui-awareness-4h').sellable, false);
    assert.equal(catalog.data.find(course => course.id === 'course-anger-management-4h').sellable, true);
    assert.equal(catalog.data.find(course => course.id === 'course-anger-management-4h').priceCents, 400);
    assert.equal(catalog.data.find(course => course.id === 'course-victim-impact-4h').sellable, true);
    const acceptance = {
      confirmed: true, legalName: 'Ada Learner', city: 'Austin', authority: 'County probation', date: '2026-12-01',
      paymentEmail: 'buyer@example.com',
    };
    const courtOrder = { state: 'TX', county: 'Travis' };
    const denied = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'course-dui-awareness-4h', method: 'stripe', acceptance, courtOrder, locale: 'en' }),
    });
    assert.equal(denied.response.status, 400);
    assert.equal(denied.data.error, 'Course not available for purchase');
    const zelleDenied = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'course-dui-awareness-4h', method: 'zelle', acceptance, courtOrder, locale: 'en' }),
    });
    assert.equal(zelleDenied.data.error, 'Course not available for purchase');
    const paypalDenied = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'course-dui-awareness-4h', method: 'paypal', acceptance, courtOrder, locale: 'en' }),
    });
    assert.equal(paypalDenied.data.error, 'Course not available for purchase');
    const angerBuy = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'course-anger-management-4h', method: 'zelle', acceptance, courtOrder, locale: 'en' }),
    });
    assert.equal(angerBuy.response.status, 200, angerBuy.data.error);
    assert.equal(typeof angerBuy.data.id, 'string');
    const hidden = await jsonRequest(base + '/api/order/dui-zelle', { headers: buyer });
    assert.equal(hidden.data.comingSoon, true);
    assert.equal(hidden.data.courseStateBlocked, undefined);
    assert.equal(hidden.data.paid, false);
    assert.equal(hidden.data.zelle, undefined);
    assert.equal(hidden.data.amount, undefined);
    assert.equal(hidden.data.approvalUrl, undefined);
    assert.equal(JSON.stringify(hidden.data).includes("isn't available for orders from"), false);
    assert.equal(JSON.stringify(hidden.data).includes('Texas'), false);
    const lessons = await jsonRequest(base + '/api/order/dui-paid', { headers: buyer });
    assert.equal(lessons.data.paid, true);
    assert.equal(lessons.data.comingSoon, undefined);
    assert.equal(lessons.data.course.lessons.length, 1);
    const answered = await jsonRequest(base + '/api/order/dui-paid/answer', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ choice: 1 }),
    });
    assert.equal(answered.response.status, 200, answered.data.error);
    assert.ok(answered.data.cert?.id);
    const verified = await jsonRequest(base + '/api/verify/' + answered.data.cert.id);
    assert.equal(verified.response.status, 200);
    assert.equal(verified.data.id, answered.data.cert.id);
    const sent = await jsonRequest(base + '/api/admin/zelle-request-sent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ id: 'dui-zelle' }),
    });
    assert.equal(sent.response.status, 400);
    const late = await jsonRequest(base + '/api/admin/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ id: 'dui-zelle', reference: 'bank-ref-1' }),
    });
    assert.equal(late.response.status, 200, late.data.error);
    assert.equal(late.data.refundNeeded, true);
    const after = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(after.orders['dui-zelle'].paid, false);
    assert.equal(after.orders['dui-zelle'].status, 'refund_needed');
    assert.equal(after.orders['dui-zelle'].refundNeeded, true);
    assert.equal(after.orders['dui-zelle'].cancelReason, WITHDRAWN_SALE_REASON);
    assert.match(server.output(), /"event":"unsellable_course_refund_needed"/);
    assert.equal(fs.existsSync(path.join(dir, 'course-state-rules.json')), false);
  } finally {
    server.stop();
    await new Promise(resolve => {
      if (server.child.exitCode !== null || server.child.signalCode) resolve();
      else server.child.once('exit', resolve);
    });
  }

  const again = startServer(env);
  try {
    await again.ready;
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.orders['dui-stripe'].status, 'cancelled');
    assert.equal(stored.orders['dui-stripe'].cancelReason, WITHDRAWN_SALE_REASON);
    assert.equal(stored.orders['anger-open'].status, undefined);
    assert.equal(stored.orders['dui-paid'].paid, true);
    assert.ok(stored.orders['dui-paid'].cert?.id);
    assert.equal(fs.existsSync(path.join(dir, 'course-state-rules.json')), false);
  } finally {
    again.stop();
  }
});

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { courseCanIssue, isSellable, orderCanIssue } from '../src/eligibility.mjs';
import { educationNotice } from '../src/education-notices.mjs';
import { hourCopy } from '../src/hour-copy.mjs';
import { pageFromLocation } from '../src/public-routes.js';
import { policyCopy } from '../src/policy-copy.mjs';
import { MAX_REFUND_BYTES, refundErrors, refundFileKind, scaledSize, validateRefundReason, validateRejectionDate } from '../src/refund-evidence.mjs';
import { inspectRefundEvidence } from '../refund-bytes.mjs';
import { zelleCopy } from '../src/zelle-copy.mjs';
import { applyPasswordReset, issuePasswordReset, shouldExposeResetLink } from '../password-reset.mjs';

const root = path.resolve(import.meta.dirname, '..');
const regulated = new Set(['Substance use education']);
// Yesterday, because UTC is already on tomorrow's date during a US evening.
const receivedOn = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

function certificateOptions(extra = {}) {
  return {
    certificatesEnabled: true,
    approvedIds: new Set(['approved-course']),
    regulated,
    demo: false,
    salesEnabled: true,
    paymentReady: true,
    ...extra,
  };
}

test('sellable courses must be able to issue a certificate', () => {
  const ready = { id: 'approved-course', published: true, reviewed: true, category: 'Anger Management' };
  const unapproved = { ...ready, id: 'other-course' };
  const options = certificateOptions();
  assert.equal(courseCanIssue(ready, options), true);
  assert.equal(isSellable(ready, options), true);
  assert.equal(courseCanIssue(unapproved, options), false);
  assert.equal(isSellable(unapproved, options), false);
  assert.equal(isSellable(ready, certificateOptions({ certificatesEnabled: false })), false);
  assert.equal(isSellable({ ...ready, category: 'Substance use education' }, options), false);
  assert.equal(isSellable({ ...ready, published: false }, options), false);
  assert.equal(isSellable({ ...ready, salesPaused: true }, options), false);
  assert.equal(orderCanIssue({ course: ready, acceptance: { confirmed: true } }, options), true);
  assert.equal(orderCanIssue({ course: ready, acceptance: { confirmed: false } }, options), false);
  assert.equal(orderCanIssue({ course: { demo: true }, acceptance: null }, { ...options, demo: true }), true);
  assert.equal(isSellable({ id: 'communication', published: true, demo: true }, { ...options, demo: true }), true);
  assert.equal(isSellable(ready, { ...options, demo: true }), false);
});

test('refund evidence accepts photos up to 10 MB and names the problem', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  assert.equal(validateRejectionDate('2026-12-01', now), '');
  assert.equal(validateRejectionDate('2026-10-01', now), refundErrors.window);
  assert.equal(validateRejectionDate('not-a-date', now), refundErrors.date);
  assert.equal(validateRefundReason('Probation office, phone on the letter'), '');
  assert.equal(validateRefundReason('  '), refundErrors.reason);
  assert.equal(refundFileKind({ name: 'letter.HEIC', type: '' }), 'heic');
  assert.equal(refundFileKind({ name: 'letter.pdf', type: 'application/pdf' }), 'pdf');
  assert.equal(refundFileKind({ name: 'notes.txt', type: 'text/plain' }), 'unsupported');
  assert.deepEqual(scaledSize(4000, 2000, 2000), { width: 2000, height: 1000 });

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const accepted = inspectRefundEvidence({ name: 'letter.jpg', type: 'image/jpeg', data: jpeg.toString('base64') });
  assert.equal(accepted.evidence.ext, 'jpg');
  const large = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(MAX_REFUND_BYTES)]);
  assert.equal(inspectRefundEvidence({ name: 'big.jpg', type: 'image/jpeg', data: large.toString('base64') }).error, refundErrors.tooLarge);
  const mid = Buffer.concat([jpeg, Buffer.alloc(1024 * 1024)]);
  assert.equal(inspectRefundEvidence({ name: 'mid.jpg', type: 'image/jpeg', data: mid.toString('base64') }).error, undefined);
  assert.match(inspectRefundEvidence({ name: 'shot.heic', type: 'image/heic', data: jpeg.toString('base64') }).error, /PDF, JPG, or PNG/);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  assert.equal(inspectRefundEvidence({ name: 'letter.png', type: 'image/png', data: png.toString('base64') }).evidence.ext, 'png');
});

test('password reset tokens are hashed, expiring, and single-use', () => {
  const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
  const db = { users: { u1: { id: 'u1', email: 'ada@example.com', salt: 'old', password: 'old' } }, sessions: { sess: { user: 'u1' } }, passwordResets: {} };
  const now = Date.parse('2026-12-12T00:00:00Z');
  const token = issuePasswordReset(db, 'u1', now);
  assert.equal(db.passwordResets[token], undefined);
  assert.equal(Object.keys(db.passwordResets).length, 1);
  const short = applyPasswordReset(db, token, 'short', hashPassword, now);
  assert.equal(short.ok, false);
  assert.equal(Object.keys(db.passwordResets).length, 1);
  const applied = applyPasswordReset(db, token, 'new-password-9', hashPassword, now);
  assert.equal(applied.ok, true);
  assert.equal(db.sessions.sess, undefined);
  assert.equal(crypto.timingSafeEqual(Buffer.from(hashPassword('new-password-9', db.users.u1.salt), 'hex'), Buffer.from(db.users.u1.password, 'hex')), true);
  assert.match(applyPasswordReset(db, token, 'new-password-9', hashPassword, now).error, /invalid or has expired/);
  const again = issuePasswordReset(db, 'u1', now);
  assert.match(applyPasswordReset(db, again, 'another-password', hashPassword, now + 60 * 60 * 1000).error, /invalid or has expired/);
  assert.equal(shouldExposeResetLink({ PASSWORD_RESET_DEV_LINK: 'true', NODE_ENV: 'test', DEMO: 'true' }), true);
  assert.equal(shouldExposeResetLink({ PASSWORD_RESET_DEV_LINK: 'true', NODE_ENV: 'production', DEMO: 'true' }), false);
  assert.equal(shouldExposeResetLink({ PASSWORD_RESET_DEV_LINK: 'true', NODE_ENV: 'test', DEMO: 'false' }), false);
  assert.equal(issuePasswordReset({ users: {}, passwordResets: {} }, 'missing', now).length, 64);
});

test('public routes, policy copy, Zelle wording, and education notices', () => {
  assert.equal(pageFromLocation({ pathname: '/privacy' }), 'privacy');
  assert.equal(pageFromLocation({ pathname: '/terms/' }), 'terms');
  assert.equal(pageFromLocation({ pathname: '/accessibility' }), 'accessibility');
  assert.equal(pageFromLocation({ pathname: '/reset-password' }), 'reset-password');
  assert.equal(pageFromLocation({ pathname: '/' }), null);
  for (const page of ['privacy', 'terms', 'accessibility']) {
    const text = policyCopy[page].en.paragraphs.join('\n');
    assert.match(text, /CourtOrdered\.me/);
    assert.match(text, /\$1/);
    assert.match(text, /self-paced/i);
    assert.doesNotMatch(text, /DisabilityRecon|guaranteed to be accepted|we guarantee/i);
    assert.match(text, /does not guarantee|not guaranteed|not a claim/i);
  }
  assert.match(policyCopy.terms.en.paragraphs.join('\n'), /Apply for Refund/);
  assert.match(policyCopy.terms.en.paragraphs.join('\n'), /Company Pro LLC \(Develup Consulting LLC\)/);
  assert.match(policyCopy.terms.en.paragraphs.join('\n'), /10%/);
  assert.match(policyCopy.accessibility.en.paragraphs.join('\n'), /Call or text 988 — Veterans: call 988 and press 1, or text 838255/);
  assert.match(policyCopy.privacy.en.paragraphs.join('\n'), /legal name on the certificate/);
  assert.match(policyCopy.privacy.es.paragraphs.join('\n'), /nombre legal del certificado/);
  assert.equal(policyCopy.privacy.en.updated, 'December 13, 2026');
  assert.equal(policyCopy.privacy.es.updated, '13 de diciembre de 2026');
  assert.ok(policyCopy.privacy.en.paragraphs.includes('If you choose to enter a case number for your certificate, we store it with your order only to show it on your certificate. It is visible only to you and never appears on the public verification page. You can remove it at any time in your client portal; a removed case number may remain in our backups for a limited time before it is deleted.'));
  assert.ok(policyCopy.privacy.es.paragraphs.includes('Si decides escribir un número de caso para tu certificado, lo guardamos con tu pedido solo para mostrarlo en tu certificado. Solo tú puedes verlo y nunca aparece en la página pública de verificación. Puedes eliminarlo en cualquier momento desde tu portal de cliente; un número de caso eliminado puede permanecer en nuestras copias de seguridad durante un tiempo limitado antes de borrarse.'));
  assert.match(zelleCopy.en.payee, /Company Pro LLC \(Develup Consulting LLC\)/);
  assert.match(zelleCopy.en.timing, /not instant/);
  assert.match(zelleCopy.en.discount, /\$1 per hour/);
  assert.match(zelleCopy.en.discount, /10%/);
  assert.match(hourCopy.en.pricing, /1, 2, 4, 8, 12, 16, 20, 24, 32, 40, or 52/);
  assert.doesNotMatch(hourCopy.en.pricing, /exact number of hours/);
  for (const topic of ['Domestic Violence Awareness (Education Only)', 'DUI/DWI Awareness (Education Only)', 'Substance Abuse Education']) {
    const notice = educationNotice(topic, 'en');
    assert.match(notice, /educational course/);
    assert.match(notice, /not/);
    assert.match(notice, /does not mean a court/);
  }
});

test('storefront source includes the P0 accessibility and refund fixes', () => {
  const main = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  const portal = fs.readFileSync(path.join(root, 'src/design/client/ClientPortal.jsx'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/design/store.css'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  assert.doesNotMatch(main, /prompt\('Describe the court rejection/);
  assert.match(main, /Apply for Refund/);
  assert.match(main, /Need to talk to someone now\? Call or text 988 — Veterans: call 988 and press 1, or text 838255/);
  assert.match(main, /href="tel:988"/);
  assert.match(main, /href="sms:988"/);
  assert.match(main, /href="sms:838255"/);
  assert.match(main, /Privacy Policy · CourtOrdered\.me|titles\[page\]/);
  assert.match(main, /Time paused — screen off/);
  assert.match(portal, /role="alert"/);
  assert.match(portal, /prepareRefundEvidence/);
  assert.match(css, /\.payment-method:focus-visible \{[^}]*outline: 3px solid var\(--teal\)/);
  assert.doesNotMatch(css, /\.payment-method:focus-visible \{[^}]*outline:\s*none/);
  assert.match(server, /orderCanIssue/);
  assert.doesNotMatch(server, /exceeds 1 MB|up to 1 MB/);
});

function ensureShell() {
  const file = path.join(root, 'dist/index.html');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<!doctype html><html><body><div id="root"></div></body></html>');
  }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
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
  return { child, ready, stop: () => child.kill('SIGTERM') };
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

test('policy pages, refund uploads, and password reset work over HTTP', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-p0-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const userId = 'user-1';
  const session = 'ab'.repeat(32);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1024 * 1024, 1)]);
  fs.writeFileSync(dataFile, JSON.stringify({
    users: { [userId]: { id: userId, name: 'Ada Learner', email: 'ada@example.com', salt, password: hashPassword('correct-horse', salt), admin: true } },
    sessions: { [session]: { user: userId, expires: Date.now() + 86400000 } },
    courses: {},
    orders: {
      order1: {
        id: 'order1', user: userId, paid: true, method: 'zelle', amount: 720, index: 1, elapsed: 0,
        course: { id: 'anger', title: 'Anger Management', hours: 8, demo: false, category: 'Anger Management', lessons: [{ title: 'Hour', minutes: 60 }] },
        cert: { id: 'cert-1', name: 'Ada Learner', title: 'Anger Management', hours: 8, demo: false, date: '2026-12-01' },
      },
      order2: {
        id: 'order2', user: userId, paid: false, method: 'zelle', amount: 720, index: 0, elapsed: 0,
        course: { id: 'anger', title: 'Anger Management', hours: 8, demo: false, category: 'Anger Management', lessons: [{ title: 'Hour', minutes: 60 }] },
      },
    },
    supportThreads: {},
  }));
  const port = 32121;
  const server = startServer({
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'true',
    PASSWORD_RESET_DEV_LINK: 'true',
  });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    for (const route of ['/privacy', '/terms', '/accessibility', '/forgot-password', '/reset-password']) {
      const response = await fetch(base + route);
      const html = await response.text();
      assert.equal(response.status, 200, route);
      assert.match(response.headers.get('content-type') || '', /html/);
      assert.match(html, /id="root"/);
    }
    const cookie = 'co=' + session;
    const skipped = await jsonRequest(base + '/api/order/order2/refund', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: 'not-json',
    });
    assert.equal(skipped.data.error, 'Refund request unavailable');
    const missing = await jsonRequest(base + '/api/order/order1/refund', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ reason: 'Only a reason, like the old prompt button' }),
    });
    assert.equal(missing.response.status, 400);
    assert.equal(missing.data.error, refundErrors.date);
    const uploaded = await jsonRequest(base + '/api/order/order1/refund', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        rejectionDate: receivedOn, reason: 'County probation rejected the certificate. Phone is on the letter.',
        evidence: { name: 'letter.jpg', type: 'image/jpeg', data: jpeg.toString('base64') },
      }),
    });
    assert.equal(uploaded.response.status, 200, uploaded.data.error);
    assert.equal(uploaded.data.refund.status, 'requested');
    assert.equal(uploaded.data.refund.evidenceName, 'letter.jpg');
    assert.equal(uploaded.data.refund.evidence, undefined);
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    const refund = stored.orders.order1.refund;
    assert.equal(refund.evidence, undefined);
    assert.equal(refund.evidenceBytes, jpeg.length);
    assert.equal(JSON.stringify(stored).includes(jpeg.toString('base64')), false);
    const evidenceFile = fs.readFileSync(path.join(dir, 'refund-evidence', refund.evidenceId + '.bin'));
    assert.equal(evidenceFile.length, jpeg.length);
    const download = await fetch(base + '/api/admin/refund/order1/evidence', { headers: { Cookie: cookie } });
    assert.equal(download.status, 200);
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
    assert.match(download.headers.get('content-disposition') || '', /filename="rejection-letter\.jpg"/);
    assert.equal(Buffer.from(await download.arrayBuffer()).length, jpeg.length);
    const byId = await fetch(base + '/api/admin/refund-evidence/' + refund.evidenceId, { headers: { Cookie: cookie } });
    assert.equal(byId.status, 200);
    const duplicate = await jsonRequest(base + '/api/order/order1/refund', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ rejectionDate: receivedOn, reason: 'Again', evidence: { name: 'letter.jpg', type: 'image/jpeg', data: jpeg.toString('base64') } }),
    });
    assert.equal(duplicate.data.error, 'Refund request unavailable');
    const unknown = await jsonRequest(base + '/api/password/forgot', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'missing@example.com' }),
    });
    const known = await jsonRequest(base + '/api/password/forgot', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com' }),
    });
    assert.equal(unknown.data.message, known.data.message);
    assert.equal(unknown.data.resetPath, undefined);
    assert.match(known.data.resetPath, /^\/reset-password\?token=[a-f0-9]{64}$/);
    const spanish = await jsonRequest(base + '/api/password/forgot', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', locale: 'es' }),
    });
    assert.equal(spanish.data.message, known.data.message);
    assert.match(spanish.data.resetPath, /^\/es\/restablecer-contrasena\?token=[a-f0-9]{64}$/);
    const token = new URL('http://localhost' + spanish.data.resetPath).searchParams.get('token');
    const persisted = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(JSON.stringify(persisted).includes(token), false);
    assert.equal(persisted.emailOutbox, undefined);
    const weak = await jsonRequest(base + '/api/password/reset', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: 'short' }),
    });
    assert.equal(weak.response.status, 400);
    const reset = await jsonRequest(base + '/api/password/reset', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: 'new-password-9' }),
    });
    assert.equal(reset.response.status, 200, reset.data.error);
    const oldLogin = await jsonRequest(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', password: 'correct-horse' }),
    });
    assert.equal(oldLogin.response.status, 401);
    const newLogin = await jsonRequest(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'ada@example.com', password: 'new-password-9' }),
    });
    assert.equal(newLogin.response.status, 200);
    const reused = await jsonRequest(base + '/api/password/reset', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: 'another-password' }),
    });
    assert.equal(reused.response.status, 400);
  } finally {
    server.stop();
  }
});

test('a course cannot be purchased unless it can issue a certificate', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-sell-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const session = 'cd'.repeat(32);
  const lesson = { title: 'Hour', text: 'Read this lesson.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
  fs.writeFileSync(dataFile, JSON.stringify({
    users: { buyer: { id: 'buyer', name: 'Ada Learner', email: 'buyer@example.com', salt, password: hashPassword('correct-horse', salt), admin: false } },
    sessions: { [session]: { user: 'buyer', expires: Date.now() + 86400000 } },
    courses: {
      'approved-course': { id: 'approved-course', title: 'Anger Management', hours: 8, category: 'Anger Management', published: true, reviewed: true, demo: false, lessons: Array.from({ length: 8 }, () => lesson), priceCents: 800 },
      'unapproved-course': { id: 'unapproved-course', title: 'Parenting Education', hours: 4, category: 'Parenting Education', published: true, reviewed: true, demo: false, lessons: Array.from({ length: 4 }, () => lesson), priceCents: 400 },
    },
    orders: {},
    supportThreads: {},
  }));
  const port = 32122;
  const server = startServer({
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ENABLE_ZELLE_CHECKOUT: 'true',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_OFFICIAL_CERTIFICATES: 'true',
    APPROVED_CERTIFICATE_COURSES: 'approved-course',
  });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const catalog = await jsonRequest(base + '/api/catalog');
    const approved = catalog.data.find(course => course.id === 'approved-course');
    const unapproved = catalog.data.find(course => course.id === 'unapproved-course');
    assert.equal(approved.sellable, true);
    assert.equal(unapproved.sellable, false);
    const cookie = 'co=' + session;
    const acceptance = { confirmed: true, legalName: 'Ada Learner', city: 'Austin', state: 'TX', authority: 'County probation', date: '2026-12-01', paymentEmail: 'buyer@example.com' };
    const blocked = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'unapproved-course', method: 'zelle', acceptance }),
    });
    assert.equal(blocked.response.status, 400);
    assert.equal(blocked.data.error, 'Course not available for purchase');
    const bought = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ id: 'approved-course', method: 'zelle', acceptance, courtOrder: { state: 'TX', county: 'Travis' } }),
    });
    assert.equal(bought.response.status, 200, bought.data.error);
    assert.ok(bought.data.id);
    const forgot = await jsonRequest(base + '/api/password/forgot', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'buyer@example.com' }),
    });
    assert.equal(forgot.data.resetPath, undefined);
    assert.match(forgot.data.message, /not configured/);
  } finally {
    server.stop();
  }
});

test('new Zelle checkout stays off until ENABLE_ZELLE_CHECKOUT is true', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-zelle-gate-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const buyerSession = 'ab'.repeat(32);
  const adminSession = 'cd'.repeat(32);
  const lesson = { title: 'Hour', text: 'Read this lesson.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
  const uuid = '11111111-1111-4111-8111-111111111111';
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      buyer: { id: 'buyer', name: 'Ada Learner', email: 'buyer@example.com', salt, password: hashPassword('correct-horse', salt), admin: false },
      admin: { id: 'admin', name: 'Ari Admin', email: 'admin@example.com', salt, password: hashPassword('correct-horse', salt), admin: true },
    },
    sessions: {
      [buyerSession]: { user: 'buyer', expires: Date.now() + 86400000 },
      [adminSession]: { user: 'admin', expires: Date.now() + 86400000 },
    },
    courses: {
      'anger-4': { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 4, category: 'Anger Management', published: true, reviewed: true, demo: false, lessons: Array.from({ length: 4 }, () => lesson), priceCents: 400 },
      [uuid]: { id: uuid, title: 'UUID test course', hours: 1, category: 'Anger Management', published: true, reviewed: true, demo: false, lessons: [lesson], priceCents: 100 },
      'course-4e659669-1111-4111-8111-111111111111': { id: 'course-4e659669-1111-4111-8111-111111111111', title: 'Hidden UUID test A', hours: 1, category: 'Anger Management', published: true, reviewed: true, demo: false, lessons: [lesson], priceCents: 100 },
      'course-6db8a82d-2222-4222-8222-222222222222': { id: 'course-6db8a82d-2222-4222-8222-222222222222', title: 'Hidden UUID test B', hours: 1, category: 'Anger Management', published: true, reviewed: true, demo: false, lessons: [lesson], priceCents: 100 },
      'course-967ee702-3333-4333-8333-333333333333': { id: 'course-967ee702-3333-4333-8333-333333333333', title: 'Hidden UUID test C', hours: 1, category: 'Anger Management', published: true, reviewed: true, demo: false, lessons: [lesson], priceCents: 100 },
      'course-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa': { id: 'course-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Sellable UUID course', hours: 2, category: 'Life Skills', published: true, reviewed: true, demo: false, lessons: [lesson, lesson], priceCents: 200 },
    },
    orders: {
      'pending-zelle': {
        id: 'pending-zelle', user: 'buyer', paid: false, method: 'zelle', amount: 360, index: 0, elapsed: 0,
        course: { id: 'anger-legacy', title: 'Anger Management', hours: 4, demo: false, category: 'Anger Management', lessons: [lesson] },
        paymentEmail: 'buyer@example.com',
      },
    },
    supportThreads: {},
  }));
  const port = 32123;
  const server = startServer({
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_STRIPE: 'true',
    STRIPE_SECRET_KEY: 'sk_test_51234567890',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    ENABLE_OFFICIAL_CERTIFICATES: 'true',
    APPROVED_CERTIFICATE_COURSES: 'anger-4,course-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const catalog = await jsonRequest(base + '/api/catalog');
    const anger = catalog.data.find(course => course.id === 'anger-4');
    assert.equal(anger.sellable, true);
    assert.equal(anger.priceCents, 400);
    assert.equal(anger.zelleEnabled, false);
    assert.equal(anger.cardEnabled, true);
    assert.equal(catalog.data.some(course => course.id === uuid), false);
    for (const hidden of [
      'course-4e659669-1111-4111-8111-111111111111',
      'course-6db8a82d-2222-4222-8222-222222222222',
      'course-967ee702-3333-4333-8333-333333333333',
    ]) {
      assert.equal(catalog.data.some(course => course.id === hidden), false, hidden);
    }
    const sellableUuid = catalog.data.find(course => course.id === 'course-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    assert.equal(sellableUuid.sellable, true);
    assert.equal(sellableUuid.hours, 2);
    const acceptance = { confirmed: true, legalName: 'Ada Learner', city: 'Austin', state: 'TX', authority: 'County probation', date: '2026-12-01', paymentEmail: 'buyer@example.com' };
    const blocked = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'co=' + buyerSession },
      body: JSON.stringify({ id: 'anger-4', method: 'zelle', acceptance }),
    });
    assert.equal(blocked.response.status, 400);
    assert.equal(blocked.data.error, 'Zelle not configured');
    const confirmed = await jsonRequest(base + '/api/admin/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'co=' + adminSession },
      body: JSON.stringify({ id: 'pending-zelle', reference: 'bank-ref-1' }),
    });
    assert.equal(confirmed.response.status, 200, confirmed.data.error);
    // This older order has no court order state. The payment is kept and the course opens once the buyer declares it.
    assert.equal(confirmed.data.courtStateNeeded, true);
    const waiting = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['pending-zelle'];
    assert.equal(waiting.paid, false);
    assert.equal(waiting.heldPayment.reference, 'bank-ref-1');
    const declared = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'co=' + buyerSession },
      body: JSON.stringify({ id: 'anger-legacy', method: 'zelle', acceptance, courtOrder: { state: 'TX' } }),
    });
    assert.equal(declared.response.status, 200, declared.data.error);
    assert.equal(declared.data.id, 'pending-zelle');
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.orders['pending-zelle'].paid, true);
    assert.equal(stored.orders['pending-zelle'].reference, 'bank-ref-1');
    assert.equal(stored.orders['pending-zelle'].heldPayment, undefined);
    assert.equal(stored.orders['pending-zelle'].amount, 360);
  } finally {
    server.stop();
  }
});

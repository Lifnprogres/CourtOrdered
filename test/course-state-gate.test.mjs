import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import {
  blockedCourseLine,
  courseStateDecision,
  normalizeStateCode,
  parseCourtOrder,
  suggestStateFromHeaders,
} from '../src/course-state-gate.mjs';
import {
  applyCourtOrderSchema,
  courtOrderProfileColumnsSql,
  courtOrderSchemaLockSql,
  courseStateRulesTableSql,
  ensureCourtOrderSchema,
} from '../storage.mjs';
import { courseStateRuleWriteError } from '../src/course-state-gate.mjs';

const root = path.resolve(import.meta.dirname, '..');
const today = '2026-12-01';

test('an empty rule list allows every course and only an explicit block stops one', () => {
  assert.equal(courseStateDecision([], 'anger-4', 'TX').blocked, false);
  assert.equal(courseStateDecision([{ courseId: 'anger-4', state: 'CA', status: 'blocked' }], 'anger-4', 'TX').blocked, false);
  assert.equal(courseStateDecision([{ courseId: 'anger-4', state: 'TX', status: 'allowed' }], 'anger-4', 'TX').blocked, false);
  const blocked = courseStateDecision([{ courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'Sample internal note' }], 'anger-4', 'TX');
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.reason, 'Sample internal note');
  assert.equal(blockedCourseLine('TX', 'en'), "This course isn't available for orders from Texas.");
  assert.equal(blockedCourseLine('NY', 'es'), 'Este curso no está disponible para órdenes de Nueva York.');
  for (const line of [blockedCourseLine('TX', 'en'), blockedCourseLine('TX', 'es')]) {
    assert.doesNotMatch(line, /official|court-ready|court-approved|guaranteed|accepted/i);
  }
  assert.equal(parseCourtOrder({ state: 'tx', county: '  Travis County  ' }).county, 'Travis County');
  assert.equal(parseCourtOrder({ state: 'ZZ' }).ok, false);
  assert.equal(parseCourtOrder({}).ok, false);
  assert.equal(normalizeStateCode('US-CA'), 'CA');
  assert.equal(courseStateRuleWriteError({ courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'x'.repeat(501) }), 'Internal note must be 500 characters or fewer');
  assert.equal(courseStateRuleWriteError({ courseId: 'anger-4', state: 'TX', status: 'blocked', reason: 'x'.repeat(500) }), '');
});

test('the court-order schema migration takes a short lock timeout', async () => {
  const queries = [];
  const client = {
    async query(text) {
      queries.push(String(text));
      return { rows: [] };
    },
    release() {},
  };
  await applyCourtOrderSchema({ async connect() { return client; } });
  assert.equal(queries[0], 'BEGIN');
  assert.equal(queries[1], courtOrderSchemaLockSql);
  assert.match(queries.join('\n'), /ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS court_order_state/);
  assert.match(queries.join('\n'), /ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS court_order_county/);
  assert.equal(queries.at(-1), 'COMMIT');
  assert.doesNotMatch(queries.join('\n'), /INSERT INTO course_state_rules/);
});

test('a region header can suggest a state and an IP header cannot', () => {
  assert.equal(suggestStateFromHeaders({ 'x-vercel-ip-country': 'US', 'x-vercel-ip-country-region': 'CA' }), 'CA');
  assert.equal(suggestStateFromHeaders({ 'cloudfront-viewer-country': 'US', 'cloudfront-viewer-country-region': 'US-TX' }), 'TX');
  assert.equal(suggestStateFromHeaders({ 'x-vercel-ip-country': 'MX', 'x-vercel-ip-country-region': 'CA' }), null);
  assert.equal(suggestStateFromHeaders({ 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': '203.0.113.10' }), null);
  assert.equal(suggestStateFromHeaders({ 'cf-ipcountry': 'US' }), null);
});

test('the court-order migration is additive, nullable, and idempotent', async () => {
  for (const sql of [courseStateRulesTableSql, ...courtOrderProfileColumnsSql]) {
    assert.match(sql, /IF NOT EXISTS/);
    assert.doesNotMatch(sql, /\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i);
  }
  for (const sql of courtOrderProfileColumnsSql) assert.doesNotMatch(sql, /NOT NULL/);
  const db = new PGlite();
  const pool = new pg.Pool(createPgConfig(db));
  try {
    await pool.query('CREATE TABLE user_profiles (user_id text PRIMARY KEY, email text)');
    await pool.query(`INSERT INTO user_profiles (user_id, email) VALUES ('buyer', 'buyer@example.com')`);
    await ensureCourtOrderSchema(sql => pool.query(sql));
    await ensureCourtOrderSchema(sql => pool.query(sql));
    const columns = await pool.query(`SELECT column_name, is_nullable
      FROM information_schema.columns
      WHERE table_name = 'user_profiles' AND column_name LIKE 'court_order_%'
      ORDER BY column_name`);
    assert.deepEqual(columns.rows, [
      { column_name: 'court_order_county', is_nullable: 'YES' },
      { column_name: 'court_order_state', is_nullable: 'YES' },
    ]);
    const kept = await pool.query('SELECT email, court_order_state FROM user_profiles WHERE user_id = $1', ['buyer']);
    assert.equal(kept.rows[0].email, 'buyer@example.com');
    assert.equal(kept.rows[0].court_order_state, null);
    const count = await pool.query('SELECT count(*)::int AS n FROM course_state_rules');
    assert.equal(count.rows[0].n, 0);
    await assert.rejects(pool.query(
      `INSERT INTO course_state_rules (course_id, state_code, status) VALUES ('anger-4', 'TX', 'nope')`,
    ));
  } finally {
    await pool.end();
  }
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
  return { child, ready, stop: () => child.kill('SIGTERM') };
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

test('checkout stores the declared state and rejects a blocked pair on the server', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-state-gate-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const buyerSession = 'ab'.repeat(32);
  const adminSession = 'cd'.repeat(32);
  const lesson = { title: 'Hour', text: 'Read this lesson.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
  const course = (id, hours) => ({
    id, title: 'Anger Management', hours, category: 'Anger Management', published: true, reviewed: true,
    demo: false, priceCents: hours * 100, lessons: Array.from({ length: hours }, () => lesson),
  });
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      buyer: { id: 'buyer', name: 'Sam Buyer', email: 'buyer@example.com', salt, password, admin: false },
      admin: { id: 'admin', name: 'Ari Admin', email: 'admin@example.com', salt, password, admin: true },
    },
    sessions: {
      [buyerSession]: { user: 'buyer', expires: Date.now() + 86400000 },
      [adminSession]: { user: 'admin', expires: Date.now() + 86400000 },
    },
    courses: { 'anger-4': course('anger-4', 4), 'anger-8': course('anger-8', 8), 'older-4': course('older-4', 4) },
    orders: {
      kept: {
        id: 'kept', user: 'buyer', paid: true, method: 'zelle', amount: 100, index: 0, elapsed: 0,
        course: { id: 'kept-course', title: 'Older course', hours: 1, demo: false, lessons: [lesson] },
        acceptance: { legalName: 'Sam Buyer', city: 'Austin', state: 'California', authority: 'County probation', date: today, confirmed: true },
      },
      'pending-old': {
        id: 'pending-old', user: 'buyer', paid: false, method: 'zelle', amount: 400, index: 0, elapsed: 0,
        paymentEmail: 'buyer@example.com',
        course: { id: 'older-4', title: 'Anger Management', hours: 4, demo: false, lessons: [lesson] },
        acceptance: { legalName: 'Sam Buyer', city: 'Dallas', state: 'California', authority: 'County probation', date: today, confirmed: true },
      },
    },
    supportThreads: {},
  }));
  const port = 32155;
  const server = startServer({
    PORT: String(port),
    DATA_FILE: dataFile,
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ENABLE_ZELLE_CHECKOUT: 'true',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_OFFICIAL_CERTIFICATES: 'true',
    APPROVED_CERTIFICATE_COURSES: 'anger-4,anger-8,older-4',
  });
  const buyer = { Cookie: 'co=' + buyerSession };
  const admin = { Cookie: 'co=' + adminSession };
  const acceptance = {
    confirmed: true, legalName: 'Sam Buyer', city: 'Austin', state: 'TX', authority: 'County probation', date: today,
    paymentEmail: 'buyer@example.com',
  };
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const missing = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'anger-8', method: 'zelle', acceptance }),
    });
    assert.equal(missing.response.status, 400);
    assert.equal(missing.data.error, 'court_order_state_required');
    const untouched = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(untouched.orders.kept.acceptance.state, 'California');
    assert.equal(untouched.orders['pending-old'].acceptance.state, 'California');

    const bought = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({
        id: 'anger-4', method: 'zelle',
        acceptance: { ...acceptance, state: 'Nope' },
        courtOrder: { state: 'tx', county: '  Travis County ' },
      }),
    });
    assert.equal(bought.response.status, 200, bought.data.error);
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.users.buyer.courtOrderState, 'TX');
    assert.equal(stored.users.buyer.courtOrderCounty, 'Travis County');
    assert.equal(stored.orders.kept.acceptance.state, 'California');
    const order = stored.orders[bought.data.id];
    assert.equal(order.courtOrderState, 'TX');
    assert.equal(order.courtOrderCounty, 'Travis County');
    assert.equal(order.acceptance.state, 'TX');
    assert.equal(order.acceptance.city, 'Austin');
    assert.equal(order.user, 'buyer');
    const loggedIn = await jsonRequest(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', password: 'correct-horse' }),
    });
    assert.equal(loggedIn.response.status, 200, loggedIn.data.error);
    assert.equal(loggedIn.data.courtOrderState, 'TX');
    assert.equal(loggedIn.data.courtOrderCounty, 'Travis County');
    assert.equal(loggedIn.data.password, undefined);
    const resumed = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({
        id: 'older-4', method: 'zelle',
        acceptance: { ...acceptance, state: 'Nope' },
        courtOrder: { state: 'NY' },
      }),
    });
    assert.equal(resumed.response.status, 200, resumed.data.error);
    assert.equal(resumed.data.id, 'pending-old');
    const resumedOrder = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders['pending-old'];
    assert.equal(resumedOrder.acceptance.state, 'California');
    assert.equal(resumedOrder.courtOrderState, 'NY');

    const hinted = await jsonRequest(base + '/api/course-availability', {
      headers: {
        ...buyer,
        'x-vercel-ip-country': 'US',
        'x-vercel-ip-country-region': 'CA',
        'cf-connecting-ip': '203.0.113.10',
      },
    });
    assert.equal(hinted.data.state, 'NY');
    assert.equal(hinted.data.suggestedState, 'CA');
    assert.deepEqual(hinted.data.blockedCourseIds, []);
    assert.equal(JSON.stringify(hinted.data).includes('203.0.113.10'), false);
    assert.equal(JSON.parse(fs.readFileSync(dataFile, 'utf8')).users.buyer.courtOrderState, 'NY');

    const denied = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ courseId: 'anger-8', state: 'TX', status: 'blocked', reason: 'Sample internal note' }),
    });
    assert.equal(denied.response.status, 403);
    const saved = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ courseId: 'anger-8', state: 'TX', status: 'blocked', reason: 'Sample internal note' }),
    });
    assert.equal(saved.response.status, 200, saved.data.error);
    assert.equal(saved.data.reason, 'Sample internal note');
    const unknown = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ courseId: 'not-a-course', state: 'TX', status: 'blocked', reason: 'Sample internal note' }),
    });
    assert.equal(unknown.response.status, 400);
    assert.equal(unknown.data.error, 'Unknown course');
    const tooLong = await jsonRequest(base + '/api/admin/course-state-rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ courseId: 'anger-8', state: 'TX', status: 'blocked', reason: 'x'.repeat(501) }),
    });
    assert.equal(tooLong.response.status, 400);
    assert.equal(tooLong.data.error, 'Internal note must be 500 characters or fewer');
    const rules = JSON.parse(fs.readFileSync(path.join(dir, 'course-state-rules.json'), 'utf8'));
    assert.equal(rules.length, 1);
    assert.equal(rules[0].status, 'blocked');

    const hidden = await jsonRequest(base + '/api/course-availability?state=TX', { headers: buyer });
    assert.deepEqual(hidden.data.blockedCourseIds, ['anger-8']);
    assert.equal(JSON.stringify(hidden.data).includes('Sample internal note'), false);
    const adminList = await jsonRequest(base + '/api/admin/course-state-rules', { headers: admin });
    assert.equal(adminList.data.rules[0].reason, 'Sample internal note');

    const blocked = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'anger-8', method: 'zelle', acceptance, courtOrder: { state: 'TX' } }),
    });
    assert.equal(blocked.response.status, 403);
    assert.equal(blocked.data.error, 'course_state_blocked');
    assert.equal(blocked.data.reason, undefined);
    const afterBlock = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(Object.values(afterBlock.orders).some(item => item.course.id === 'anger-8'), false);
    assert.equal(afterBlock.users.buyer.courtOrderState, 'TX');

    const otherState = await jsonRequest(base + '/api/buy', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...buyer },
      body: JSON.stringify({ id: 'anger-8', method: 'zelle', acceptance, courtOrder: { state: 'CA', county: 'Alameda' } }),
    });
    assert.equal(otherState.response.status, 200, otherState.data.error);
    const moved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(moved.users.buyer.courtOrderState, 'CA');
    assert.equal(moved.users.buyer.courtOrderCounty, 'Alameda');
    assert.equal(moved.orders[otherState.data.id].courtOrderState, 'CA');
    assert.equal(moved.orders[otherState.data.id].acceptance.state, 'CA');
    assert.equal(moved.orders.kept.acceptance.state, 'California');
    assert.equal(moved.orders['pending-old'].acceptance.state, 'California');

    const removed = await jsonRequest(base + '/api/admin/course-state-rules/delete', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...admin },
      body: JSON.stringify({ courseId: 'anger-8', state: 'TX' }),
    });
    assert.equal(removed.response.status, 200);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'course-state-rules.json'), 'utf8')), []);
    const open = await jsonRequest(base + '/api/course-availability?state=TX', { headers: buyer });
    assert.deepEqual(open.data.blockedCourseIds, []);
  } finally {
    server.stop();
  }
});

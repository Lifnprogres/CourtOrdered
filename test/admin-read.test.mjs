import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { lessonRequiredSeconds, orderCompleted, publicRefund } from '../order-progress.mjs';
import {
  adminCourseSql,
  courseForSave,
  adminEvidenceOwned,
  adminEvidenceSql,
  adminFeedbackFromState,
  adminFeedbackRowFromSnapshot,
  adminFeedbackSql,
  adminFeedbackStateFromRow,
  courseSummary,
  courseSummaryFields,
  adminHomeFromState,
  adminHomeRowFromSnapshot,
  adminHomeSql,
  adminHomeStateFromRow,
  adminRefundRowFromSnapshot,
  adminRefundSql,
  adminReportFromState,
  adminReportRowFromSnapshot,
  adminReportSql,
  adminReportStateFromRow,
  adminSupportFromState,
  adminSupportRowFromSnapshot,
  adminSupportSql,
  adminSupportStateFromRow,
  refundEvidenceSource,
} from '../admin-read.mjs';
import { handleApiError } from '../api-error.mjs';
import { createBigRowGate } from '../big-row-read.mjs';
import { adminCourseFromApi, adminCourseToApi } from '../src/design/adapters.js';
import { adminReadWithoutSnapshot, createStorage } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');

function lesson(text, minutes = 60) {
  return { title: 'Hour', text, question: 'Ready?', options: ['Yes', 'No'], correct: 0, minutes };
}

function fixture() {
  return {
    users: {
      ada: { id: 'ada', name: 'Ada Learner', email: 'ada@example.com', password: 'secret-hash', salt: 'salt', admin: true },
      bob: { id: 'bob', name: null, email: 'bob@example.com', password: 'other-hash' },
      noname: { id: 'noname', email: 'noname@example.com' },
    },
    sessions: {},
    courses: {
      anger: { id: 'anger', title: 'Anger', hours: 1, demo: false, lessons: [lesson('COURSE-HUGE')], published: true },
      demo: { id: 'demo', title: 'Demo course', hours: 1, demo: true, lessons: [lesson('DEMO-BODY', 15)] },
    },
    orders: {
      partial: {
        id: 'partial', user: 'ada', paid: true, method: 'stripe', amount: 2500,
        reference: 'bank-ref', paymentCode: 'CODE-1', created: '2026-06-01T00:00:00.000Z',
        paidAt: '2026-06-02T00:00:00.000Z', index: 0, elapsed: 30, zelleRequestSentAt: '2026-06-01T01:00:00.000Z',
        course: { id: 'anger', title: 'Anger', hours: 1, demo: false, lessons: [lesson('ORDER-HUGE')] },
        acceptance: { state: 'CA', county: 'Hidden County' },
        cert: { id: 'cert-1', date: '2026-06-03', holderName: 'Ada Learner' },
        refund: {
          status: 'requested', reason: 'court', evidenceName: 'letter.pdf', evidenceId: 'ev-1',
          evidence: { name: 'letter.pdf', type: 'application/pdf', ext: 'pdf', data: 'ORDER-BASE64-DATA' },
        },
      },
      zelle: {
        id: 'zelle', user: 'bob', paid: false, method: 'zelle', amount: 900, reference: 'zelle-code',
        created: '2026-12-01T00:00:00.000Z', index: 0, elapsed: 0,
        course: { id: 'anger', title: 'Anger', hours: 1, demo: false, lessons: [lesson('ZELLE-HUGE')] },
      },
      legacy: {
        id: 'legacy', user: 'noname', paid: false, method: 'zelle', amount: 100, reference: 'legacy-ref',
        paymentEmail: 'payer@example.com', created: '2025-01-01T00:00:00.000Z', index: 1, elapsed: 0,
        course: { id: 'demo', title: 'Demo course', hours: 1, demo: true, lessons: [lesson('LEGACY-HUGE', 15)] },
        refund: { status: 'refunded', refundedAt: '2026-12-10T00:00:00.000Z', evidence: { name: 'old.pdf', data: 'OLD-BASE64' } },
        feedback: { reflections: 'Learned a lot', survey: { pace: 'good' } },
      },
      missingAmount: {
        id: 'missing-amount', user: 'missing-user', paid: true, method: 'stripe', created: '2026-06-01T00:00:00.000Z',
        index: 0, elapsed: 0,
        course: { id: 'anger', title: 'Anger', hours: 1, demo: false, lessons: [lesson('AMOUNT-HUGE')] },
      },
    },
    supportThreads: {
      old: { id: 'old', owner: 'ada', subject: 'Older', status: 'open', updatedAt: '2026-01-01T00:00:00.000Z', messages: [{ body: 'Earlier' }] },
      fresh: { id: 'fresh', owner: 'bob', subject: 'Newer', status: 'unread', updatedAt: '2026-02-01T00:00:00.000Z', messages: [{ body: 'Later' }] },
      tie: { id: 'tie', owner: 'noname', subject: 'Same time', status: 'open', updatedAt: '2026-02-01T00:00:00.000Z', messages: [] },
    },
  };
}

function expectedHome(db) {
  const home = legacyHome(db);
  home.courses = home.courses.map(courseSummary);
  return home;
}

function legacyHome(db) {
  return {
    courses: Object.values(db.courses),
    orders: Object.values(db.orders).map(order => ({
      id: order.id,
      reference: order.paymentCode ?? (!order.paid ? order.reference : undefined) ?? order.id,
      zelleRequestSentAt: order.zelleRequestSentAt,
      name: db.users[order.user]?.name,
      paymentEmail: order.method === 'zelle' && !order.paid ? order.paymentEmail ?? db.users[order.user]?.email : undefined,
      title: order.course.title,
      hours: order.course.hours,
      created: order.created,
      demo: order.course.demo,
      progress: orderCompleted(order) ? 100 : Math.min(99, Math.floor(100 * (order.index + (order.elapsed / (lessonRequiredSeconds(order) || 1))) / order.course.lessons.length)),
      amount: order.amount,
      method: order.method,
      paid: order.paid,
      acceptance: order.acceptance,
      ...(order.refundNeeded === true ? { refundNeeded: true } : {}),
      ...(order.status === 'cancelled' || order.status === 'refund_needed' ? { status: order.status } : {}),
      ...(typeof order.receivedReference === 'string' && order.receivedReference.trim() ? { receivedReference: order.receivedReference.trim().slice(0, 200) } : {}),
      refund: publicRefund(order.refund),
      completed: orderCompleted(order),
      cert: order.cert,
    })),
  };
}

function legacySupport(db) {
  return Object.values(db.supportThreads).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(thread => ({
    id: thread.id,
    subject: thread.subject,
    status: thread.status,
    updatedAt: thread.updatedAt,
    messages: thread.messages,
    clientName: db.users[thread.owner]?.name,
    clientEmail: db.users[thread.owner]?.email,
  }));
}

function legacyFeedback(db, courseId) {
  if (typeof courseId !== 'string' || !Object.hasOwn(db.courses, courseId)) return null;
  return {
    courseId,
    feedback: Object.values(db.orders).filter(order => order.paid && order.feedback && order.course.id === courseId)
      .map(order => ({ reflections: order.feedback.reflections, survey: order.feedback.survey })),
  };
}

function legacyReport(db, range, now) {
  const days = { '7d': 7, '30d': 30, '90d': 90 };
  const start = range === 'ytd'
    ? Date.UTC(new Date(now).getUTCFullYear(), 0, 1)
    : Object.hasOwn(days, range) ? now - days[range] * 86400000 : -Infinity;
  const all = Object.values(db.orders).filter(order => !order.course.demo);
  const orders = all.filter(order => start === -Infinity || Date.parse(order.created) >= start);
  const paid = all.filter(order => order.paid && (start === -Infinity || Date.parse(order.paidAt || order.created) >= start));
  const gross = paid.reduce((sum, order) => sum + order.amount, 0);
  const refunds = all.filter(order => order.paid && order.refund?.status === 'refunded' && (start === -Infinity || Date.parse(order.refund.refundedAt) >= start))
    .reduce((sum, order) => sum + order.amount, 0);
  const states = {};
  for (const order of paid) {
    const key = order.acceptance?.state || 'Unknown';
    states[key] = (states[key] || 0) + 1;
  }
  return {
    students: Object.keys(db.users).length,
    gross,
    refunds,
    net: gross - refunds,
    pending: orders.filter(order => !order.paid).length,
    completed: all.filter(order => order.cert && (start === -Infinity || Date.parse(order.cert.date) >= start)).length,
    enrollments: orders.filter(order => order.paid).length,
    states,
  };
}

test('an empty lesson list is rejected for any existing course that already has lessons', () => {
  const existing = { id: 'anger', title: 'Anger', lessons: [{ title: 'Hour', text: 'KEEP', minutes: 60 }] };
  assert.equal(courseForSave({ id: 'anger', title: 'Anger', hours: 1, published: false, lessons: [], lessonCount: 1 }, existing), null);
  assert.equal(courseForSave({ id: 'anger', title: 'Anger', hours: 1, published: true, lessons: [] }, existing), null);
  assert.equal(courseForSave({ id: 'anger', title: 'Anger', hours: 1, published: false, lessonCount: 1, hasSpanishLessons: false }, existing), null);
  const saved = courseForSave({
    id: 'anger', title: 'Anger', hours: 1, published: true, priceCents: 100,
    lessons: existing.lessons, lessonCount: 1, hasSpanishLessons: false, price: 1, availability: 'Available',
  }, existing);
  assert.equal(saved.lessons[0].text, 'KEEP');
  assert.equal(saved.lessonCount, undefined);
  assert.equal(saved.hasSpanishLessons, undefined);
  assert.equal(saved.price, undefined);
  assert.equal(saved.availability, undefined);
  assert.deepEqual(courseForSave({ id: 'new', title: 'New', lessons: [], published: false }, undefined).lessons, []);

  const summary = adminCourseFromApi({ id: 'anger', title: 'Anger', hours: 1, priceCents: 100, lessonCount: 1, published: true });
  assert.equal(summary.lessons, undefined);
  assert.throws(() => adminCourseToApi(summary), /Open the course before saving it/);
  const editable = adminCourseFromApi({
    id: 'anger', title: 'Anger', hours: 1, priceCents: 100, published: true,
    lessons: [{ title: 'Hour', text: 'KEEP', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 }],
  });
  const api = adminCourseToApi({ ...editable, published: false });
  assert.equal(api.lessons[0].text, 'KEEP');
  assert.equal(api.lessonCount, undefined);
  assert.equal(api.hasSpanishLessons, undefined);
  assert.equal(api.price, undefined);
  assert.equal(api.availability, undefined);
});

test('targeted admin payloads match the previous snapshot handlers', () => {
  const snapshot = fixture();
  const now = Date.parse('2026-12-14T12:00:00.000Z');
  assert.equal(JSON.stringify(adminHomeFromState(snapshot)), JSON.stringify(expectedHome(snapshot)));
  assert.equal(
    JSON.stringify(adminHomeFromState(adminHomeStateFromRow(adminHomeRowFromSnapshot(snapshot)))),
    JSON.stringify(expectedHome(snapshot)),
  );
  const home = adminHomeFromState(adminHomeStateFromRow(adminHomeRowFromSnapshot(snapshot)));
  const homeText = JSON.stringify(home);
  assert.equal(homeText.includes('COURSE-HUGE'), false);
  assert.equal(home.courses.every(course => !Object.hasOwn(course, 'lessons')), true);
  assert.equal(home.courses.find(course => course.id === 'anger').lessonCount, 1);
  assert.equal(home.courses.find(course => course.id === 'anger').hasSpanishLessons, false);
  const spanish = courseSummary({ id: 's', title: 'Skills', lessons: [{ text: 'HIDDEN-LESSON', es: { title: 'Hola' } }, { title: 'No' }] });
  assert.equal(spanish.lessonCount, 2);
  assert.equal(spanish.hasSpanishLessons, true);
  assert.equal(JSON.stringify(spanish).includes('HIDDEN-LESSON'), false);
  assert.equal(JSON.stringify(spanish).includes('Hola'), false);
  assert.equal(courseSummary(spanish).lessonCount, 2);
  assert.equal(homeText.includes('ORDER-HUGE'), false);
  assert.equal(homeText.includes('secret-hash'), false);
  assert.equal(homeText.includes('ORDER-BASE64-DATA'), false);
  assert.equal(home.orders.find(order => order.id === 'partial').refund.evidenceName, 'letter.pdf');
  assert.equal(home.orders.find(order => order.id === 'partial').name, 'Ada Learner');
  assert.equal(home.orders.find(order => order.id === 'zelle').paymentEmail, 'bob@example.com');
  assert.equal(home.orders.find(order => order.id === 'legacy').paymentEmail, 'payer@example.com');
  assert.equal(home.orders.find(order => order.id === 'legacy').progress, 100);
  assert.equal(home.orders.find(order => order.id === 'bob'), undefined);

  const row = adminHomeRowFromSnapshot(snapshot);
  assert.equal(JSON.stringify(row.courses).includes('COURSE-HUGE'), false);
  assert.equal(row.courses.anger.lessonCount, 1);
  assert.equal(JSON.stringify(row.orders).includes('ORDER-HUGE'), false);
  assert.equal(JSON.stringify(row.orders).includes('ORDER-BASE64-DATA'), false);
  assert.equal(JSON.stringify(row.users).includes('secret-hash'), false);
  assert.equal(JSON.stringify(row.users).includes('salt'), false);

  assert.equal(JSON.stringify(adminSupportFromState(snapshot)), JSON.stringify(legacySupport(snapshot)));
  assert.equal(
    JSON.stringify(adminSupportFromState(adminSupportStateFromRow(adminSupportRowFromSnapshot(snapshot)))),
    JSON.stringify(legacySupport(snapshot)),
  );
  assert.deepEqual(adminSupportFromState(snapshot).map(thread => thread.id), ['fresh', 'tie', 'old']);

  assert.equal(adminFeedbackFromState(snapshot, 'nope'), null);
  assert.equal(JSON.stringify(adminFeedbackFromState(snapshot, 'demo')), JSON.stringify(legacyFeedback(snapshot, 'demo')));
  assert.equal(
    JSON.stringify(adminFeedbackFromState(adminFeedbackStateFromRow(adminFeedbackRowFromSnapshot(snapshot, 'demo'), 'demo'), 'demo')),
    JSON.stringify(legacyFeedback(snapshot, 'demo')),
  );
  assert.equal(JSON.stringify(adminFeedbackFromState(snapshot, 'anger')), JSON.stringify({ courseId: 'anger', feedback: [] }));

  for (const range of [undefined, '7d', '30d', '90d', 'ytd', 'all']) {
    assert.equal(
      JSON.stringify(adminReportFromState(snapshot, range, now)),
      JSON.stringify(legacyReport(snapshot, range, now)),
    );
    assert.equal(
      JSON.stringify(adminReportFromState(adminReportStateFromRow(adminReportRowFromSnapshot(snapshot)), range, now)),
      JSON.stringify(legacyReport(snapshot, range, now)),
    );
  }

  const legacyRefund = order => {
    const refund = order?.refund;
    if (!order || refund?.status !== 'requested') return null;
    if (refund.evidenceId) return { evidenceId: refund.evidenceId };
    if (!refund.evidence?.data) return null;
    return { legacy: { mime: refund.evidence.type, ext: refund.evidence.ext, data: refund.evidence.data } };
  };
  assert.deepEqual(refundEvidenceSource({ present: true, refund: snapshot.orders.partial.refund }), legacyRefund(snapshot.orders.partial));
  const slimRefund = adminRefundRowFromSnapshot(snapshot, 'partial');
  assert.equal(slimRefund.refund.evidence, undefined);
  assert.deepEqual(refundEvidenceSource(slimRefund), { evidenceId: 'ev-1' });
  assert.deepEqual(refundEvidenceSource(adminRefundRowFromSnapshot(snapshot, 'legacy')), null);
  assert.equal(refundEvidenceSource(adminRefundRowFromSnapshot(snapshot, 'missing')), null);
  assert.equal(adminEvidenceOwned(snapshot.orders, 'ev-1'), true);
  assert.equal(adminEvidenceOwned(snapshot.orders, 'missing'), false);

  for (const sql of [adminHomeSql, adminCourseSql, adminSupportSql, adminReportSql, adminFeedbackSql, adminRefundSql, adminEvidenceSql]) {
    assert.doesNotMatch(sql, /SELECT\s+snapshot\s+FROM/i);
    assert.doesNotMatch(sql, /FOR UPDATE/);
    assert.doesNotMatch(sql, /password|salt|googleSubject/);
  }
  assert.match(adminHomeSql, /jsonb_set\(/);
  assert.match(adminHomeSql, /'minutes'/);
  assert.match(adminHomeSql, /#-\s*'\{refund,evidence,data\}'/);
  assert.match(adminHomeSql, /jsonb_each\(COALESCE\(snapshot -> 'courses'/);
  assert.doesNotMatch(adminHomeSql, /COALESCE\(snapshot -> 'courses', '\{\}'::jsonb\) AS courses/);
  assert.match(adminHomeSql, /lessonCount/);
  assert.match(adminHomeSql, /jsonb_array_length/);
  assert.match(adminHomeSql, /hasSpanishLessons/);
  assert.match(adminHomeSql, /jsonb_strip_nulls/);
  assert.doesNotMatch(adminHomeSql, /'lessons',\s*course\.value\s*->\s*'lessons'/);
  for (const field of courseSummaryFields) assert.match(adminHomeSql, new RegExp("'" + field + "', course\\.value -> '" + field + "'"));
  assert.match(adminCourseSql, /ARRAY\['courses', \$1::text\]/);
  assert.match(adminHomeSql, /has_name/);
  assert.match(adminRefundSql, /ARRAY\['orders', \$1::text\]/);
  assert.match(adminEvidenceSql, /\{refund,evidenceId\}/);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'HEAD', path: '/admin/support' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/course-feedback' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/report' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/refund/order-1/evidence' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/refund-evidence/ev-1' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'POST', path: '/admin' }), false);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/course/anger-4' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/course' }), false);
  assert.equal(adminReadWithoutSnapshot({ method: 'POST', path: '/admin/course/anger-4' }), false);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/orders' }), false);
});

test('file storage admin reads match the handler and skip the database', async () => {
  const snapshot = fixture();
  const file = path.join(os.tmpdir(), 'co-admin-file-' + process.pid + '.json');
  fs.rmSync(file, { force: true });
  const previous = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const storage = await createStorage(file, snapshot);
    assert.equal(JSON.stringify(await storage.readAdminHome()), JSON.stringify(expectedHome(snapshot)));
    assert.equal((await storage.readAdminCourse('anger')).lessons[0].text, 'COURSE-HUGE');
    assert.equal(await storage.readAdminCourse('missing'), null);
    assert.equal(await storage.readAdminCourse('../secret'), null);
    assert.equal(JSON.stringify(await storage.readAdminSupport()), JSON.stringify(legacySupport(snapshot)));
    assert.equal(await storage.readAdminEvidenceOwned('ev-1'), true);
    assert.deepEqual(refundEvidenceSource(await storage.readAdminRefund('partial')), { evidenceId: 'ev-1' });
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
    fs.rmSync(file, { force: true });
  }
});

function queryText(config) {
  return typeof config === 'string' ? config : config.text;
}

test('postgres admin reads and the snapshot gate do not load the whole row together', async () => {
  const snapshot = fixture();
  const queries = [];
  const calls = [];
  let releaseSnapshot;
  let snapshotReads = 0;
  let orderReads = 0;
  function answer(config) {
    const text = queryText(config);
    const values = typeof config === 'string' ? [] : (config.values || []);
    queries.push(text);
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/SELECT course_library FROM/.test(text)) return { rowCount: 1, rows: [{ course_library: 'snapshot' }] };
    calls.push({ text, timeout: typeof config === 'object' && config ? config.query_timeout : undefined });
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)( READ ONLY)?$/.test(text) || /SET LOCAL/.test(text)) return { rowCount: 0, rows: [] };
    if (text === adminHomeSql) return { rowCount: 1, rows: [adminHomeRowFromSnapshot(snapshot)] };
    if (text === adminCourseSql) return { rowCount: 1, rows: [{ course: snapshot.courses[values[0]] || null }] };
    if (text === adminSupportSql) return { rowCount: 1, rows: [adminSupportRowFromSnapshot(snapshot)] };
    if (/SELECT snapshot FROM/.test(text) && /FOR UPDATE/.test(text)) {
      return { rowCount: 1, rows: [{ snapshot }] };
    }
    if (/SELECT snapshot FROM/.test(text)) {
      snapshotReads += 1;
      return new Promise(resolve => {
        releaseSnapshot = () => resolve({ rowCount: 1, rows: [{ snapshot: { ...snapshot, marker: 'shared' } }] });
      });
    }
    if (/UPDATE courtordered_state SET snapshot/.test(text)) {
      if (values[0]?.failWrite) {
        const error = new Error('snapshot update failed');
        error.code = '57014';
        throw error;
      }
      return { rowCount: 1, rows: [] };
    }
    if (/jsonb_each\(COALESCE\(snapshot -> 'orders'/.test(text)) {
      orderReads += 1;
      const rows = Object.values(snapshot.orders).filter(order => order.user === values[0]).map(value => ({ value }));
      return { rowCount: rows.length, rows };
    }
    throw new Error('unexpected query: ' + text);
  }
  class Pool {
    constructor(config) {
      this.application_name = config.application_name;
      this.totalCount = 2;
      this.idleCount = 1;
      this.waitingCount = 0;
    }
    on() {}
    async end() {}
    query(config) { return Promise.resolve().then(() => answer(config)); }
    async connect() {
      return {
        query: (config, values) => this.query(typeof config === 'string' ? { text: config, values: values || [] } : config),
        release() {},
      };
    }
  }
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  const logged = [];
  const originalError = console.error;
  console.error = (message, fields) => logged.push({ message, fields });
  let storage;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-admin-pg.json'), snapshot, undefined, { Pool, env: {} });
    const home = await storage.readAdminHome();
    assert.equal(JSON.stringify(home), JSON.stringify(expectedHome(snapshot)));
    assert.equal(home.courses.find(course => course.id === 'anger').lessonCount, 1);
    assert.equal(JSON.stringify(home).includes('COURSE-HUGE'), false);
    const course = await storage.readAdminCourse('anger');
    assert.equal(course.lessons[0].text, 'COURSE-HUGE');
    assert.equal(await storage.readAdminCourse('missing'), null);
    assert.equal(queries.some(sql => sql === adminHomeSql), true);
    assert.equal(queries.some(sql => sql === adminCourseSql), true);
    assert.equal(calls.find(call => call.text === adminHomeSql).timeout, 15_000);
    assert.equal(calls.find(call => call.text === adminCourseSql).timeout, 15_000);
    assert.equal(calls.some(call => call.text === "SET LOCAL statement_timeout = '17s'"), true);
    assert.equal(queries.some(sql => /SELECT snapshot FROM/.test(sql)), false);
    const raisedBeforeSnapshot = calls.filter(call => call.text === "SET LOCAL statement_timeout = '17s'").length;
    assert.equal(JSON.stringify(await storage.readAdminSupport()), JSON.stringify(legacySupport(snapshot)));
    assert.equal(calls.find(call => call.text === adminSupportSql).timeout, 15_000);

    const app = express();
    app.use('/api', storage.middleware);
    app.get('/api/admin', async (req, res, next) => {
      try { res.json(await storage.readAdminHome()); } catch (error) { next(error); }
    });
    app.use('/api', handleApiError);
    const server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    try {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/admin');
      assert.equal(response.status, 200);
      assert.equal(JSON.stringify(await response.json()), JSON.stringify(expectedHome(snapshot)));
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
    assert.equal(queries.filter(sql => /SELECT snapshot FROM/.test(sql)).length, 0);
    assert.ok(calls.filter(call => call.text === "SET LOCAL statement_timeout = '17s'").length > raisedBeforeSnapshot);

    const first = storage.readUnlocked(state => state.marker);
    const second = storage.readUnlocked(state => state.marker);
    const orders = storage.readOrdersForUser('ada');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(snapshotReads, 1);
    assert.equal(orderReads, 0);
    const snapshotQuery = calls.find(call => /SELECT snapshot FROM/.test(call.text) && !/FOR UPDATE/.test(call.text));
    assert.equal(snapshotQuery.timeout, 8000);
    assert.equal(calls.filter(call => call.text === "SET LOCAL statement_timeout = '8s'").length, 0);
    releaseSnapshot();
    assert.equal(await first, 'shared');
    assert.equal(await second, 'shared');
    const adaOrders = await orders;
    assert.equal(orderReads, 1);
    const orderTimeout = calls.find(call => /->> 'user'/.test(call.text)).timeout;
    assert.ok(orderTimeout <= 8000 && orderTimeout > 7000);
    assert.deepEqual(adaOrders.map(order => order.id), ['partial']);

    await assert.rejects(storage.change(state => { state.failWrite = true; }), /snapshot update failed/);
    assert.equal(logged.some(entry => entry.message === 'Snapshot write failed'), true);
    const failure = logged.find(entry => entry.message === 'Snapshot write failed');
    assert.equal(failure.fields.step, 'snapshot_write');
    assert.equal(failure.fields.pool, 'write');
    assert.equal(failure.fields.code, 'STATEMENT_TIMEOUT');
    assert.equal(Number.isInteger(failure.fields.elapsedMs), true);
    assert.equal(failure.fields.payloadBytes, undefined);
    assert.deepEqual(failure.fields.poolStats, { totalCount: 2, idleCount: 1, waitingCount: 0 });
    const serialized = JSON.stringify(failure);
    assert.equal(serialized.includes('ada@example.com'), false);
    assert.equal(serialized.includes('secret-hash'), false);
    assert.equal(serialized.includes('ORDER-HUGE'), false);
    assert.equal(serialized.includes('ORDER-BASE64-DATA'), false);
    assert.equal(serialized.includes('Ada Learner'), false);
  } finally {
    console.error = originalError;
    await storage?.close();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test('a GET started after commit does not reuse a snapshot read from before it', async () => {
  const state = { version: 1, users: {}, sessions: {}, courses: {}, orders: {} };
  const releases = [];
  let snapshotReads = 0;
  function answer(config) {
    const text = queryText(config);
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) || /SET LOCAL/.test(text)) return { rowCount: 0, rows: [] };
    if (/SELECT snapshot FROM/.test(text) && /FOR UPDATE/.test(text)) {
      return { rowCount: 1, rows: [{ snapshot: state }] };
    }
    if (/SELECT snapshot FROM/.test(text)) {
      snapshotReads += 1;
      const version = state.version;
      return new Promise(resolve => {
        releases.push(() => resolve({
          rowCount: 1,
          rows: [{ snapshot: { users: {}, sessions: {}, courses: {}, orders: {}, version } }],
        }));
      });
    }
    if (/UPDATE courtordered_state SET snapshot/.test(text)) return { rowCount: 1, rows: [] };
    throw new Error('unexpected generation query: ' + text);
  }
  class Pool {
    constructor() { this.totalCount = 1; this.idleCount = 1; this.waitingCount = 0; }
    on() {}
    async end() {}
    query(config) { return Promise.resolve().then(() => answer(config)); }
    async connect() {
      return {
        query: (config, values) => this.query(typeof config === 'string' ? { text: config, values: values || [] } : config),
        release() {},
      };
    }
  }
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-generation.json'), state, undefined, { Pool });
    let frozen = false;
    const first = storage.readUnlocked(snapshot => {
      frozen = Object.isFrozen(snapshot);
      return snapshot.version;
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(snapshotReads, 1);
    await storage.change(snapshot => { snapshot.version = 2; });
    const second = storage.readUnlocked(snapshot => snapshot.version);
    releases[0]();
    assert.equal(await first, 1);
    assert.equal(frozen, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(snapshotReads, 2);
    releases[1]();
    assert.equal(await second, 2);
  } finally {
    await storage?.close();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

test('a queued orders read times out on the big-row gate and a write still commits', async () => {
  const time = {
    nowMs: 0,
    timers: [],
  };
  const gate = createBigRowGate({
    limit: 1,
    now: () => time.nowMs,
    setTimer(fn, ms) {
      const timer = { fn, at: time.nowMs + ms, cleared: false, fired: false };
      time.timers.push(timer);
      return timer;
    },
    clearTimer(timer) { if (timer) timer.cleared = true; },
  });
  const snapshot = {
    users: { ada: { id: 'ada', name: 'Ada', email: 'ada@example.com' } },
    sessions: {},
    courses: {},
    orders: { one: { id: 'one', user: 'ada', course: { title: 'T', lessons: [] }, paid: true } },
  };
  function answer(text) {
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) || /SET LOCAL/.test(text)) return { rowCount: 0, rows: [] };
    if (/SELECT snapshot FROM/.test(text)) return { rowCount: 1, rows: [{ snapshot }] };
    if (/UPDATE courtordered_state SET snapshot/.test(text)) return { rowCount: 1, rows: [] };
    if (/jsonb_each\(COALESCE\(snapshot -> 'orders'/.test(text)) return { rowCount: 0, rows: [] };
    throw new Error('unexpected timeout-test query: ' + text);
  }
  class Pool {
    constructor() { this.totalCount = 1; this.idleCount = 1; this.waitingCount = 3; }
    on() {}
    async end() {}
    query(config) { return Promise.resolve(answer(queryText(config))); }
    async connect() { return { query: config => this.query(config), release() {} }; }
  }
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-gate-timeout.json'), snapshot, undefined, { Pool, bigRowGate: gate });
    const held = gate.run({ key: 'block', timeoutMs: 100000, task: () => new Promise(() => {}) });
    await new Promise(resolve => setImmediate(resolve));
    const orders = storage.readOrdersForUser('ada');
    time.nowMs += 8000;
    for (const timer of time.timers) {
      if (!timer.cleared && !timer.fired && timer.at <= time.nowMs) {
        timer.fired = true;
        timer.fn();
      }
    }
    await assert.rejects(orders, /Query read timeout/);
    let wrote = false;
    await storage.change(() => { wrote = true; });
    assert.equal(wrote, true);
    assert.equal(held instanceof Promise, true);
    const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
    const storageSource = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
    assert.match(server, /storage\.readAdminHome\(\)/);
    assert.match(server, /storage\.readAdminCourse\(/);
    assert.ok(server.indexOf("app.get('/api/admin/course/:id'") > server.indexOf("app.use('/api/admin'"));
    assert.match(server, /storage\.readAdminSupport\(\)/);
    assert.match(server, /storage\.readAdminReport\(/);
    assert.match(storageSource, /adminReadWithoutSnapshot\(req\)/);
    assert.match(storageSource, /singleFlight: true/);
    assert.match(storageSource, /if \(lock\)/);
    assert.doesNotMatch(storageSource.slice(storageSource.indexOf('if (lock)'), storageSource.indexOf('const snapshot = await timeStep')), /withHeavyRead|bigRowGate/);
  } finally {
    await storage?.close();
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { adminHomeSql } from '../admin-read.mjs';
import {
  dropsLiveLessons,
  mergeApprovedCourse,
  storedCourse,
  applyRevisionToMap,
  contentHash,
  courseReviseImmediate,
  emptyCourseStore,
  jsonBytes,
  mergeRevisionNarration,
  migrateSnapshot,
  narrationSummary,
  orderCourseStub,
  prepareCourseRevision,
  restoreSnapshot,
  snapshotSizeStats,
} from '../course-library.mjs';
import {
  migrationLockKey,
  migrationLockSql,
  runCourseMigration,
} from '../course-migrate.mjs';
import { adminReadWithoutSnapshot } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');
const catalog = [{ category: 'Anger Management', hours: 1, regulated: false }];

function lesson(extra = {}) {
  return {
    title: 'Pause and plan',
    text: 'Read the lesson.',
    narrationScript: 'Listen to the lesson.',
    question: 'Ready?',
    options: ['No', 'Yes'],
    correct: 1,
    minutes: 60,
    quiz: [
      { question: 'One?', options: ['A', 'B', 'C'], correct: 0 },
      { question: 'Two?', options: ['A', 'B', 'C'], correct: 1 },
      { question: 'Three?', options: ['A', 'B', 'C'], correct: 2 },
    ],
    es: {
      title: 'Pausa y plan',
      text: 'Lee la leccion.',
      narrationScript: 'Escucha la leccion.',
      question: 'Listo?',
      options: ['No', 'Si'],
      quiz: [
        { question: 'Uno?', options: ['A', 'B', 'C'] },
        { question: 'Dos?', options: ['A', 'B', 'C'] },
        { question: 'Tres?', options: ['A', 'B', 'C'] },
      ],
    },
    ...extra,
  };
}

function course(extra = {}) {
  return {
    id: 'course-sample-hour',
    title: 'Sample Skills Hour',
    titleEs: 'Hora de ejemplo',
    category: 'Anger Management',
    hours: 1,
    published: true,
    reviewed: true,
    salesPaused: false,
    priceCents: 100,
    demo: false,
    lessons: [lesson()],
    ...extra,
  };
}

test('revisions keep narration when the script is unchanged and flag it when the script changes', () => {
  const original = course({
    lessons: [lesson({ narration: { googleFemale: 'wavenet-abc.mp3' }, es: { ...lesson().es, narration: { googleFemale: 'wavenet-es.mp3' } } })],
  });
  const same = course();
  const kept = mergeRevisionNarration(original, same);
  assert.equal(kept.lessons[0].narration.googleFemale, 'wavenet-abc.mp3');
  assert.equal(kept.lessons[0].es.narration.googleFemale, 'wavenet-es.mp3');
  assert.equal(narrationSummary(kept.flags), 'preserved');

  const changed = course({ lessons: [lesson({ narrationScript: 'A different script.' })] });
  const dropped = mergeRevisionNarration(original, changed);
  assert.equal(dropped.lessons[0].narration, undefined);
  assert.equal(narrationSummary(dropped.flags), 'rerecord');
  assert.equal(dropped.flags.some(flag => flag.locale === 'en' && flag.status === 'rerecord'), true);
});

test('a pending revision does not replace the live lesson text', () => {
  assert.equal(courseReviseImmediate({}), false);
  assert.equal(courseReviseImmediate({ COURSE_REVISE_IMMEDIATE: 'true' }), true);
  const original = course();
  const revised = course({ lessons: [lesson({ text: 'Updated reading.' })] });
  const courses = { [original.id]: structuredClone(original) };
  const plan = prepareCourseRevision(courses, [{ originalCourseId: original.id, course: revised }], catalog);
  assert.equal(plan.summary[0].narration, 'none');
  applyRevisionToMap(courses, plan, { immediate: false });
  assert.equal(courses[original.id].lessons[0].text, 'Read the lesson.');
  assert.equal(courses[original.id].pendingRevision.lessons[0].text, 'Updated reading.');
  applyRevisionToMap(courses, plan, { immediate: true });
  assert.equal(courses[original.id].lessons[0].text, 'Updated reading.');
  assert.equal(courses[original.id].pendingRevision, undefined);
  assert.throws(() => prepareCourseRevision(courses, [{ originalCourseId: 'missing', course: revised }], catalog), /existing course/);
});

test('migration moves course bodies off the snapshot and can be resumed and rolled back', () => {
  const live = course();
  const older = course({ lessons: [lesson({ text: 'The purchased reading.' })] });
  const snapshot = {
    users: { ada: { id: 'ada', name: 'Ada Learner', email: 'buyer@example.com', password: 'secret-hash' } },
    sessions: { token: { user: 'ada', expires: 99 } },
    courses: { [live.id]: live },
    orders: {
      paid: {
        id: 'paid',
        user: 'ada',
        course: older,
        acceptance: { legalName: 'Ada Learner', authority: 'County probation' },
      },
      same: { id: 'same', user: 'ada', course: structuredClone(live) },
    },
    supportThreads: {},
  };
  const first = migrateSnapshot(snapshot, emptyCourseStore(), { external: false });
  assert.equal(first.already, false);
  assert.deepEqual(first.snapshot.sessions, snapshot.sessions);
  assert.deepEqual(first.snapshot.users, snapshot.users);
  assert.deepEqual(first.snapshot.courses, {});
  assert.equal(first.snapshot.orders.paid.course.lessons[0].text, undefined);
  assert.equal(first.snapshot.orders.paid.courseVersion > 0, true);
  assert.equal(first.snapshot.orders.same.course.lessons[0].text, undefined);
  const paidVersion = first.store.versions.find(version => version.version === first.snapshot.orders.paid.courseVersion && version.courseId === live.id);
  assert.equal(paidVersion.body.lessons[0].text, 'The purchased reading.');
  assert.equal(first.store.versions.some(version => version.status === 'live' && version.body.lessons[0].text === 'Read the lesson.'), true);
  assert.equal(first.stats.after.courseBytes < first.stats.before.courseBytes, true);
  assert.equal(first.stats.after.orderCourseBytes < first.stats.before.orderCourseBytes, true);
  assert.equal(JSON.stringify(first.log).includes('buyer@example.com'), false);
  assert.equal(JSON.stringify(first.log).includes('Ada Learner'), false);
  assert.equal(JSON.stringify(first.log).includes('secret-hash'), false);
  assert.equal(JSON.stringify(first.log).includes('The purchased reading.'), false);
  assert.equal(JSON.stringify(first.log).includes('orderId'), false);

  const again = migrateSnapshot(snapshot, first.store, { external: false });
  assert.equal(again.insertedVersions.length, 0);
  const done = migrateSnapshot(first.snapshot, first.store, { external: true });
  assert.equal(done.already, true);
  assert.equal(done.insertedVersions.length, 0);

  const restored = restoreSnapshot(first.snapshot, first.store);
  assert.equal(restored.courses[live.id].lessons[0].text, 'Read the lesson.');
  assert.equal(restored.orders.paid.course.lessons[0].text, 'The purchased reading.');
  assert.equal(restored.orders.paid.courseVersion, undefined);
  assert.deepEqual(restored.sessions, snapshot.sessions);
  assert.equal(orderCourseStub(live, 1).lessons[0].text, undefined);
  assert.equal(contentHash(live) === contentHash({ ...live, lessons: [lesson({ narration: { googleFemale: 'wavenet-abc.mp3' } })] }), true);
  assert.equal(jsonBytes(first.snapshot) < jsonBytes(snapshot), true);
});

function memoryPool(snapshot) {
  const state = {
    snapshot: structuredClone(snapshot),
    library: 'snapshot',
    versions: [],
    courses: [],
    pins: [],
    writes: [],
  };
  function rowsFor(text, values) {
    if (text.includes('information_schema.columns')) return { rows: [], rowCount: 0 };
    if (text.includes('to_regclass')) return { rows: [{ rel: null }], rowCount: 1 };
    if (text === migrationLockSql) return { rows: [{ acquired: true }] };
    if (/^SELECT pg_advisory_unlock/.test(text)) return { rows: [{ }] };
    if (/^(BEGIN|COMMIT|ROLLBACK|RESET|SET |CREATE |ALTER |DELETE FROM order_course_pins|DELETE FROM course_versions|DELETE FROM courses|UPDATE courses )/.test(text)) {
      if (text.startsWith('DELETE FROM order_course_pins')) state.pins = [];
      if (text.startsWith('DELETE FROM course_versions')) state.versions = state.versions.filter(version => version.status === 'pending');
      if (text.startsWith('DELETE FROM courses')) state.courses = state.courses.filter(course => course.pending_version != null || state.versions.some(version => version.course_id === course.id));
      return { rows: [], rowCount: 0 };
    }
    if (text.includes('FROM courtordered_state WHERE id = 1') && text.includes('pg_column_size')) {
      return { rows: [{
        snapshot: state.snapshot,
        course_library: state.library,
        snapshot_bytes: jsonBytes(state.snapshot),
        course_bytes: jsonBytes(state.snapshot.courses || {}),
      }] };
    }
    if (text.includes('AS course_ids')) {
      return { rows: [{
        course_ids: Object.keys(state.snapshot.courses || {}),
        order_ids: Object.keys(state.snapshot.orders || {}),
      }] };
    }
    if (text.includes('FROM course_versions')) {
      return { rows: state.versions.map(version => ({ ...version, body: structuredClone(version.body) })) };
    }
    if (text.includes('FROM courses') && text.startsWith('SELECT')) {
      return { rows: state.courses.map(course => ({ ...course, summary: structuredClone(course.summary) })) };
    }
    if (text.includes('FROM order_course_pins')) {
      return { rows: state.pins.map(pin => ({ ...pin })) };
    }
    if (text.includes('INSERT INTO course_versions')) {
      state.writes.push('version');
      const row = {
        course_id: values[0], version: values[1], status: values[2],
        body: JSON.parse(values[3]), content_hash: values[4],
      };
      const index = state.versions.findIndex(version => version.course_id === row.course_id && version.version === row.version);
      if (index >= 0) state.versions[index] = row;
      else state.versions.push(row);
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('INSERT INTO courses')) {
      state.writes.push('course');
      const row = {
        id: values[0], summary: JSON.parse(values[1]),
        live_version: values[2], pending_version: values[3],
      };
      const index = state.courses.findIndex(course => course.id === row.id);
      if (index >= 0) {
        state.courses[index] = {
          ...row,
          pending_version: state.courses[index].pending_version ?? row.pending_version,
        };
      } else state.courses.push(row);
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('INSERT INTO order_course_pins')) {
      state.writes.push('pin');
      if (!state.pins.some(pin => pin.order_id === values[0])) {
        state.pins.push({ order_id: values[0], course_id: values[1], version: values[2], content_hash: values[3] });
      }
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("course_library = 'external'")) {
      state.writes.push('cutover');
      state.snapshot = JSON.parse(values[0]);
      state.library = 'external';
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("course_library = 'snapshot'")) {
      state.writes.push('restore');
      state.snapshot = JSON.parse(values[0]);
      state.library = 'snapshot';
      return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE course_versions|^UPDATE courses/.test(text)) return { rows: [], rowCount: 1 };
    throw new Error('unexpected migration query: ' + text.replaceAll('snapshot', 'row').slice(0, 180));
  }
  const client = {
    async query(config, params) {
      const text = typeof config === 'string' ? config : config.text;
      const values = typeof config === 'string' ? (params || []) : (config.values || []);
      return rowsFor(text, values);
    },
    release() {},
  };
  return {
    state,
    pool: { async connect() { return client; } },
  };
}

test('the migration command is idempotent, dry-run writes nothing, and logs skip customer data', async () => {
  const live = course();
  const snapshot = {
    users: { ada: { email: 'buyer@example.com', name: 'Ada Learner' } },
    sessions: { token: { user: 'ada', expires: 5 } },
    courses: { [live.id]: live },
    orders: {
      paid: { id: 'paid', user: 'ada', course: course({ lessons: [lesson({ text: 'Purchased lesson text' })] }) },
    },
  };
  const lines = [];
  const log = line => lines.push(line);
  const check = memoryPool(snapshot);
  const checkCode = await runCourseMigration(check.pool, { dryRun: true, log });
  if (checkCode !== 0) console.log(lines.join('\n'));
  assert.equal(checkCode, 0);
  assert.deepEqual(check.state.writes, []);
  assert.equal(check.state.snapshot.courses[live.id].lessons[0].text, 'Read the lesson.');
  assert.equal(lines.some(line => line.includes('check-complete')), true);

  const run = memoryPool(snapshot);
  const runLog = [];
  assert.equal(await runCourseMigration(run.pool, {
    log: line => runLog.push(line),
    beforeLockedWrite: async () => {
      const order = run.state.snapshot.orders.paid;
      order.paid = true;
      order.elapsed = 40;
      order.refund = { status: 'requested' };
      run.state.snapshot.users.nea = { email: 'nea@example.com', name: 'Nea Learner' };
      run.state.snapshot.supportThreads = { thread: { id: 'thread', subject: 'Help' } };
    },
  }), 0);
  assert.equal(run.state.library, 'external');
  assert.equal(run.state.snapshot.orders.paid.paid, true);
  assert.equal(run.state.snapshot.orders.paid.elapsed, 40);
  assert.equal(run.state.snapshot.orders.paid.refund.status, 'requested');
  assert.equal(run.state.snapshot.users.nea.email, 'nea@example.com');
  assert.equal(run.state.snapshot.supportThreads.thread.subject, 'Help');
  assert.equal(run.state.snapshot.orders.paid.course.lessons[0].text, undefined);
  assert.deepEqual(run.state.snapshot.courses, {});
  assert.equal(run.state.snapshot.orders.paid.course.lessons[0].text, undefined);
  assert.equal(run.state.snapshot.sessions.token.user, 'ada');
  assert.equal(run.state.versions.some(version => version.body.lessons[0].text === 'Purchased lesson text'), true);
  assert.equal(runLog.join('\n').includes('buyer@example.com'), false);
  assert.equal(runLog.join('\n').includes('Purchased lesson text'), false);
  const beforeVersions = run.state.versions.length;
  assert.equal(await runCourseMigration(run.pool, { log: () => {} }), 0);
  assert.equal(run.state.versions.length, beforeVersions);
  assert.equal(await runCourseMigration(run.pool, { rollback: true, dryRun: true, log: () => {} }), 0);
  assert.equal(run.state.library, 'external');
  assert.equal(await runCourseMigration(run.pool, {
    rollback: true,
    log: () => {},
    beforeLockedWrite: async () => {
      run.state.snapshot.orders.paid.index = 3;
      run.state.snapshot.users.late = { email: 'late@example.com' };
    },
  }), 0);
  assert.equal(run.state.library, 'snapshot');
  assert.equal(run.state.snapshot.courses[live.id].lessons[0].text, 'Read the lesson.');
  assert.equal(run.state.snapshot.orders.paid.course.lessons[0].text, 'Purchased lesson text');
  assert.equal(run.state.snapshot.orders.paid.paid, true);
  assert.equal(run.state.snapshot.orders.paid.index, 3);
  assert.equal(run.state.snapshot.users.nea.email, 'nea@example.com');
  assert.equal(run.state.snapshot.users.late.email, 'late@example.com');
  assert.equal(run.state.snapshot.supportThreads.thread.subject, 'Help');
  assert.equal(runLog.join('\n').includes('orderId'), false);
  assert.equal(run.state.versions.length > 0, true);
  assert.equal(dropsLiveLessons({ lessons: [] }, live), true);
  assert.equal(dropsLiveLessons(live, live), false);
  assert.equal(storedCourse({ ...live, lessonCount: 4, revisionPending: true, lessonsLoaded: false }).lessonCount, undefined);
  const approved = mergeApprovedCourse({ ...live, priceCents: 250, salesPaused: true, reviewed: true }, { ...live, priceCents: 100, salesPaused: false, lessons: [{ text: 'new' }] });
  assert.equal(approved.priceCents, 250);
  assert.equal(approved.salesPaused, true);
  assert.equal(approved.lessons[0].text, 'new');
});

test('course reads stay summary-shaped and the legacy session path is untouched', () => {
  assert.match(adminHomeSql, /course_library = 'external'/);
  assert.match(adminHomeSql, /FROM courses AS stored/);
  assert.match(adminHomeSql, /snapshot -> 'courses'/);
  assert.doesNotMatch(adminHomeSql, /narrationScript/);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/course/course-sample-hour' }), true);
  assert.equal(adminReadWithoutSnapshot({ method: 'GET', path: '/admin/course' }), false);
  assert.equal(adminReadWithoutSnapshot({ method: 'POST', path: '/admin/course/course-sample-hour' }), false);
  const migrate = fs.readFileSync(path.join(root, 'course-migrate.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  assert.equal(migrationLockKey, 721516);
  assert.match(migrationLockSql, /pg_try_advisory_lock/);
  assert.equal(migrate.includes('pg_advisory_lock('), false);
  assert.match(storage, /snapshot #>> ARRAY\['sessions'/);
  assert.match(storage, /BIG_ROW_READ_LIMIT|bigRowReadLimit/);
  assert.match(fs.readFileSync(path.join(root, 'server.mjs'), 'utf8'), /ENABLE_ZELLE_CHECKOUT==='true'/);
  const sizes = snapshotSizeStats({ courses: { a: course() }, orders: {}, users: {}, sessions: {} });
  assert.equal(sizes.courseBytes > sizes.otherBytes, true);
});

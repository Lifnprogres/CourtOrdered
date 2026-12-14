import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import pg from 'pg';
import { adminHomeFromState, adminHomeSql, adminHomeStateFromRow } from '../admin-read.mjs';
import { contentHash, courseSummary, ensureCourseSchema } from '../course-library.mjs';
import { migrationInsertVersionSql, runCourseMigration } from '../course-migrate.mjs';
import { adminCourseFromApi } from '../src/design/adapters.js';

const root = path.resolve(import.meta.dirname, '..');

function lesson(text) {
  return {
    title: 'Pause and plan', text, narrationScript: text, question: 'Ready?',
    options: ['No', 'Yes'], correct: 1, minutes: 60,
  };
}

function course(text = 'Live lesson') {
  return {
    id: 'course-sample-hour', title: 'Sample Skills Hour', titleEs: 'Hora de ejemplo',
    category: 'Anger Management', hours: 1, published: true, reviewed: true,
    salesPaused: false, priceCents: 100, demo: false, lessons: [lesson(text)],
  };
}

async function database() {
  const db = new PGlite();
  const pool = new pg.Pool(createPgConfig(db));
  await pool.query(`CREATE TABLE courtordered_state (
    id integer PRIMARY KEY CHECK (id = 1),
    snapshot jsonb NOT NULL
  )`);
  return { db, pool };
}

test('PGlite enforces the course version foreign key and migration inserts the course first', async () => {
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  for (const [name, next] of [
    ['commitCourseRevisions', 'approveCourseRevision'],
    ['saveCourseRecord', 'importCourseDrafts'],
  ]) {
    const body = storage.slice(storage.indexOf('async function ' + name), storage.indexOf('async function ' + next));
    assert.ok(body.indexOf('INSERT INTO courses') < body.indexOf('INSERT INTO course_versions'), name);
  }

  const { pool } = await database();
  try {
    const client = await pool.connect();
    await ensureCourseSchema(text => client.query(text));
    const orphan = await client.query(migrationInsertVersionSql, [
      'missing-course', 1, 'live', '{}', 'hash', '[]',
    ]).then(() => null, error => error);
    assert.equal(orphan?.code, '23503');
    client.release();

    const live = course();
    const bought = course('Purchased lesson text');
    await pool.query('INSERT INTO courtordered_state (id, snapshot) VALUES (1, $1::jsonb)', [JSON.stringify({
      users: { ada: { id: 'ada', email: 'buyer@example.com', name: 'Ada Learner' } },
      sessions: { token: { user: 'ada', expires: 5 } },
      courses: { [live.id]: live },
      orders: { paid: { id: 'paid', user: 'ada', paid: false, elapsed: 0, course: bought } },
      supportThreads: {},
    })]);

    const lines = [];
    const code = await runCourseMigration(pool, {
      log: line => lines.push(line),
      beforeLockedWrite: async (writer) => {
        const current = await writer.query('SELECT snapshot FROM courtordered_state WHERE id = 1');
        const snapshot = current.rows[0].snapshot;
        snapshot.orders.paid.paid = true;
        snapshot.orders.paid.elapsed = 40;
        snapshot.orders.paid.refund = { status: 'requested' };
        snapshot.users.nea = { email: 'nea@example.com' };
        snapshot.supportThreads = { thread: { id: 'thread', subject: 'Help' } };
        await writer.query('UPDATE courtordered_state SET snapshot = $1::jsonb WHERE id = 1', [JSON.stringify(snapshot)]);
      },
    });
    assert.equal(code, 0, lines.join('\n'));
    assert.equal(lines.join('\n').includes('buyer@example.com'), false);
    assert.equal(lines.join('\n').includes('paid'), false);

    const state = await pool.query('SELECT course_library, snapshot FROM courtordered_state WHERE id = 1');
    const snapshot = state.rows[0].snapshot;
    assert.equal(state.rows[0].course_library, 'external');
    assert.equal(snapshot.orders.paid.paid, true);
    assert.equal(snapshot.orders.paid.elapsed, 40);
    assert.equal(snapshot.orders.paid.refund.status, 'requested');
    assert.equal(snapshot.users.nea.email, 'nea@example.com');
    assert.equal(snapshot.supportThreads.thread.subject, 'Help');
    assert.equal(snapshot.orders.paid.course.lessons[0].text, undefined);
    assert.deepEqual(snapshot.courses, {});
    const versions = await pool.query('SELECT count(*)::int AS n FROM course_versions');
    assert.equal(versions.rows[0].n >= 1, true);

    const rolled = await runCourseMigration(pool, {
      rollback: true,
      log: () => {},
      beforeLockedWrite: async (writer) => {
        await writer.query(`UPDATE courtordered_state SET snapshot = jsonb_set(snapshot, '{orders,paid,index}', '3'::jsonb) WHERE id = 1`);
      },
    });
    assert.equal(rolled, 0);
    const restored = (await pool.query('SELECT course_library, snapshot FROM courtordered_state WHERE id = 1')).rows[0];
    assert.equal(restored.course_library, 'snapshot');
    assert.equal(restored.snapshot.orders.paid.paid, true);
    assert.equal(restored.snapshot.orders.paid.index, 3);
    assert.equal(restored.snapshot.orders.paid.course.lessons[0].text, 'Purchased lesson text');
    assert.equal(restored.snapshot.users.nea.email, 'nea@example.com');
    assert.equal(restored.snapshot.courses[live.id].lessons[0].text, 'Live lesson');
  } finally {
    await pool.end();
  }
});

test('check mode does not create course tables or the course_library column', async () => {
  const { pool } = await database();
  try {
    const live = course();
    await pool.query('INSERT INTO courtordered_state (id, snapshot) VALUES (1, $1::jsonb)', [JSON.stringify({
      users: {}, sessions: {}, courses: { [live.id]: live }, orders: {},
    })]);
    const before = await pool.query(`SELECT snapshot::text AS snapshot FROM courtordered_state WHERE id = 1`);
    const code = await runCourseMigration(pool, { dryRun: true, log: () => {} });
    assert.equal(code, 0);
    const column = await pool.query(`SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'courtordered_state' AND column_name = 'course_library'`);
    assert.equal(column.rowCount, 0);
    const relations = await pool.query(`SELECT to_regclass('public.courses') AS courses,
      to_regclass('public.course_versions') AS versions,
      to_regclass('public.order_course_pins') AS pins`);
    assert.equal(relations.rows[0].courses, null);
    assert.equal(relations.rows[0].versions, null);
    assert.equal(relations.rows[0].pins, null);
    const after = await pool.query(`SELECT snapshot::text AS snapshot FROM courtordered_state WHERE id = 1`);
    assert.equal(after.rows[0].snapshot, before.rows[0].snapshot);
  } finally {
    await pool.end();
  }
});

function spanishLesson() {
  return {
    title: 'Pause and plan', text: 'Read the lesson.', narrationScript: 'Listen.',
    question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60,
    es: { title: 'Pausa y plan', text: 'Lee la leccion.', narrationScript: 'Escucha.', question: 'Listo?', options: ['No', 'Si'] },
  };
}

function englishLesson() {
  return {
    title: 'Pause and plan', text: 'Read the lesson.', narrationScript: 'Listen.',
    question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60,
  };
}

function draft(id, lessons) {
  return {
    id, title: 'Sample Skills Hour', titleEs: 'Hora de ejemplo',
    category: 'Anger Management', hours: 1, published: false, reviewed: false,
    salesPaused: false, priceCents: 100, demo: false, lessons,
  };
}

function publishControl(course) {
  const view = adminCourseFromApi(course);
  if (!view.published && view.titleEs && view.hasSpanishLessons) return 'Approve and publish';
  return view.published ? 'Unpublish' : 'Publish';
}

test('external admin summaries report Spanish lessons for bilingual drafts', async () => {
  const { pool } = await database();
  try {
    const bilingual = draft('course-bilingual-draft', [spanishLesson()]);
    const english = draft('course-english-draft', [englishLesson()]);
    await pool.query('INSERT INTO courtordered_state (id, snapshot) VALUES (1, $1::jsonb)', [JSON.stringify({
      users: {}, sessions: {},
      courses: { [bilingual.id]: bilingual, [english.id]: english },
      orders: {},
    })]);
    const code = await runCourseMigration(pool, { log: () => {} });
    assert.equal(code, 0);
    const stored = await pool.query('SELECT id, summary FROM courses ORDER BY id');
    const storedById = Object.fromEntries(stored.rows.map(row => [row.id, row.summary]));
    assert.equal(storedById[bilingual.id].hasSpanishLessons, true);
    assert.equal(storedById[english.id].hasSpanishLessons, false);

    const homeCourses = async () => {
      const row = await pool.query(adminHomeSql);
      return adminHomeFromState(adminHomeStateFromRow(row.rows[0])).courses;
    };
    let courses = await homeCourses();
    const byId = list => Object.fromEntries(list.map(course => [course.id, course]));
    assert.equal(byId(courses)[bilingual.id].hasSpanishLessons, true);
    assert.equal(byId(courses)[english.id].hasSpanishLessons, false);
    assert.equal(publishControl(byId(courses)[bilingual.id]), 'Approve and publish');
    assert.equal(publishControl(byId(courses)[english.id]), 'Publish');

    await pool.query(`UPDATE courses SET summary = summary - 'hasSpanishLessons' WHERE id = $1`, [bilingual.id]);
    courses = await homeCourses();
    assert.equal(byId(courses)[bilingual.id].hasSpanishLessons, true);
    assert.equal(publishControl(byId(courses)[bilingual.id]), 'Approve and publish');

    const imported = draft('course-imported-draft', [spanishLesson()]);
    const summary = courseSummary(imported);
    const hash = contentHash(imported);
    await pool.query(
      'INSERT INTO courses (id, summary, live_version, pending_version) VALUES ($1, $2::jsonb, 1, NULL)',
      [imported.id, JSON.stringify(summary)],
    );
    await pool.query(
      `INSERT INTO course_versions (course_id, version, status, body, content_hash, narration_flags)
       VALUES ($1, 1, 'live', $2::jsonb, $3, '[]'::jsonb)`,
      [imported.id, JSON.stringify(imported), hash],
    );
    courses = await homeCourses();
    assert.equal(byId(courses)[imported.id].hasSpanishLessons, true);
    assert.equal(publishControl(byId(courses)[imported.id]), 'Approve and publish');
    assert.equal(summary.hasSpanishLessons, true);
  } finally {
    await pool.end();
  }
});

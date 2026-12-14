import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import pg from 'pg';
import { ensureCourseSchema } from '../course-library.mjs';
import { migrationInsertVersionSql, runCourseMigration } from '../course-migrate.mjs';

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

import { emptyCourseStore, ensureCourseSchema, hasSpanishLessonsSql, migrateSnapshot, restoreSnapshot, snapshotSizeStats } from './course-library.mjs';

// Separate from the WaveNet advisory lock (721514). Try-lock only, so a second
// operator run exits instead of waiting behind the first.
export const migrationLockKey = 721516;
export const migrationLockSql = 'SELECT pg_try_advisory_lock($1) AS acquired';
export const migrationUnlockSql = 'SELECT pg_advisory_unlock($1)';
export const migrationLoadSql = `SELECT snapshot, course_library,
  pg_column_size(snapshot)::bigint AS snapshot_bytes,
  pg_column_size(COALESCE(snapshot -> 'courses', '{}'::jsonb))::bigint AS course_bytes
  FROM courtordered_state WHERE id = 1`;
export const migrationLoadPlainSql = `SELECT snapshot, NULL::text AS course_library,
  pg_column_size(snapshot)::bigint AS snapshot_bytes,
  pg_column_size(COALESCE(snapshot -> 'courses', '{}'::jsonb))::bigint AS course_bytes
  FROM courtordered_state WHERE id = 1`;
export const migrationLockSnapshotSql = `SELECT snapshot, course_library,
  pg_column_size(snapshot)::bigint AS snapshot_bytes
  FROM courtordered_state WHERE id = 1 FOR UPDATE`;
export const migrationCutoverSql = `UPDATE courtordered_state
  SET snapshot = $1::jsonb, course_library = 'external'
  WHERE id = 1`;
export const migrationRestoreSql = `UPDATE courtordered_state
  SET snapshot = $1::jsonb, course_library = 'snapshot'
  WHERE id = 1`;
export const migrationVersionsSql = `SELECT course_id, version, status, body, content_hash
  FROM course_versions ORDER BY course_id, version`;
export const migrationCoursesSql = `SELECT id, summary, live_version, pending_version FROM courses`;
export const migrationPinsSql = `SELECT order_id, course_id, version, content_hash FROM order_course_pins`;
export const migrationInsertVersionSql = `INSERT INTO course_versions
  (course_id, version, status, body, content_hash, narration_flags)
  VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb)
  ON CONFLICT (course_id, version) DO UPDATE SET
    status = EXCLUDED.status,
    body = EXCLUDED.body,
    content_hash = EXCLUDED.content_hash`;
export const migrationUpsertCourseSql = `INSERT INTO courses (id, summary, live_version, pending_version)
  VALUES ($1, $2::jsonb, $3, $4)
  ON CONFLICT (id) DO UPDATE SET
    summary = EXCLUDED.summary,
    live_version = EXCLUDED.live_version,
    pending_version = COALESCE(courses.pending_version, EXCLUDED.pending_version),
    updated_at = now()`;
export const migrationInsertPinSql = `INSERT INTO order_course_pins (order_id, course_id, version, content_hash)
  VALUES ($1, $2, $3, $4)
  ON CONFLICT (order_id) DO NOTHING`;
export const migrationFillSpanishSql = `UPDATE courses AS stored
  SET summary = stored.summary || jsonb_build_object(
    'hasSpanishLessons', ${hasSpanishLessonsSql(`version.body -> 'lessons'`)}
  )
  FROM course_versions AS version
  WHERE version.course_id = stored.id
    AND version.version = stored.live_version
    AND NOT (stored.summary ? 'hasSpanishLessons')`;
export const migrationRollbackStagingSql = [
  'DELETE FROM order_course_pins',
  `DELETE FROM course_versions WHERE status <> 'pending'`,
  `UPDATE courses SET live_version = NULL
    WHERE live_version IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM course_versions
      WHERE course_id = courses.id AND version = courses.live_version
    )`,
  `DELETE FROM courses
    WHERE pending_version IS NULL AND NOT EXISTS (
      SELECT 1 FROM course_versions WHERE course_id = courses.id
    )`,
];

const heavyTimeoutMs = 600_000;

export const migrationHelp = `Course library migration

Moves each course, and each order's copied course, out of the courtordered_state
jsonb row. Orders keep a course id and an immutable version. The snapshot session
fallback is not modified.

Take a database backup before a live run. This command does not deploy, change
env vars, or touch DNS.

  node server.mjs db:migrate-courses --check
  node server.mjs db:migrate-courses --dry-run
  node server.mjs db:migrate-courses
  node server.mjs db:migrate-courses --rollback
  node server.mjs db:migrate-courses --rollback --check

--check and --dry-run only read. They do not add columns, create tables, or change rows.
A run is idempotent: versions already stored for the same content hash are
skipped, and a finished cutover logs already-migrated.
Logs include course ids, versions, and counts. They do not include order ids.
The cutover locks the snapshot row and slims that fresh read, so payments,
progress, refunds, accounts, and support written during the copy are kept.
Catalog, admin home, course-body reads, and narration re-check course_library
on each use. A web restart is not required. Start a wavenet process after the
cutover. Narration updates every matching version of a course, including
archived and pinned versions.

Rollback: restoring the backup is the primary path. --rollback after a cutover
locks the row, copies live courses and pinned lessons into that fresh snapshot,
and sets course_library to snapshot. Version tables are kept. --rollback before
a cutover deletes only the new course tables and leaves the snapshot as it is.
`;

function safeMessage(error) {
  const message = String(error?.message || 'migration failed');
  if (/password|email|@|snapshot|legalName|acceptance/i.test(message)) return 'migration failed';
  return message.slice(0, 180);
}

function logLine(log, event) {
  const line = { ...event };
  delete line.email;
  delete line.name;
  delete line.acceptance;
  delete line.body;
  delete line.lessons;
  delete line.orderId;
  log(JSON.stringify(line));
}

function storeFromRows(versions, courses, pins) {
  const store = emptyCourseStore();
  for (const row of versions || []) {
    store.versions.push({
      courseId: row.course_id,
      version: Number(row.version),
      status: row.status,
      body: row.body,
      contentHash: row.content_hash,
      narrationFlags: [],
    });
  }
  for (const row of courses || []) {
    store.courses.set(row.id, {
      id: row.id,
      summary: row.summary || {},
      liveVersion: row.live_version == null ? null : Number(row.live_version),
      pendingVersion: row.pending_version == null ? null : Number(row.pending_version),
    });
  }
  for (const row of pins || []) {
    store.pins.set(row.order_id, {
      orderId: row.order_id,
      courseId: row.course_id,
      version: Number(row.version),
      contentHash: row.content_hash,
    });
  }
  return store;
}

async function query(client, text, values) {
  return client.query({ text, values, query_timeout: heavyTimeoutMs });
}

async function relationExists(client, name) {
  const found = await query(client, 'SELECT to_regclass($1) AS rel', [name]);
  return Boolean(found.rows[0]?.rel);
}

async function libraryColumnExists(client) {
  const found = await query(client, `SELECT 1 AS ok FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'courtordered_state' AND column_name = 'course_library'`);
  return (found.rowCount || 0) > 0 || (found.rows || []).length > 0;
}

async function loadState(client, { tolerateMissing = false } = {}) {
  const hasColumn = tolerateMissing ? await libraryColumnExists(client) : true;
  const loaded = await query(client, hasColumn ? migrationLoadSql : migrationLoadPlainSql);
  const row = loaded.rows[0];
  if (!row) throw new Error('Initialize or import PostgreSQL before migrating courses');
  const versions = !tolerateMissing || await relationExists(client, 'public.course_versions')
    ? await query(client, migrationVersionsSql) : { rows: [] };
  const courses = !tolerateMissing || await relationExists(client, 'public.courses')
    ? await query(client, migrationCoursesSql) : { rows: [] };
  const pins = !tolerateMissing || await relationExists(client, 'public.order_course_pins')
    ? await query(client, migrationPinsSql) : { rows: [] };
  return {
    snapshot: row.snapshot,
    external: row.course_library === 'external',
    databaseBytes: {
      snapshotBytes: Number(row.snapshot_bytes) || 0,
      courseBytes: Number(row.course_bytes) || 0,
    },
    store: storeFromRows(versions.rows, courses.rows, pins.rows),
  };
}

async function writePlan(client, plan, log) {
  for (const row of plan.courseRows) {
    await query(client, migrationUpsertCourseSql, [
      row.id,
      JSON.stringify(row.summary || {}),
      row.liveVersion,
      row.pendingVersion,
    ]);
    logLine(log, { event: 'write-course', id: row.id, liveVersion: row.liveVersion, pendingVersion: row.pendingVersion });
  }
  let versions = 0;
  for (const version of plan.store.versions) {
    if (!version.dirty) continue;
    await query(client, migrationInsertVersionSql, [
      version.courseId,
      version.version,
      version.status,
      JSON.stringify(version.body),
      version.contentHash,
      JSON.stringify(version.narrationFlags || []),
    ]);
    versions += 1;
  }
  logLine(log, { event: 'write-versions', count: versions });
  let pins = 0;
  for (const pin of plan.insertedPins) {
    await query(client, migrationInsertPinSql, [pin.orderId, pin.courseId, pin.version, pin.contentHash]);
    pins += 1;
  }
  logLine(log, { event: 'write-pins', count: pins });
}

async function reloadStore(client) {
  const versions = await query(client, migrationVersionsSql);
  const courses = await query(client, migrationCoursesSql);
  const pins = await query(client, migrationPinsSql);
  return storeFromRows(versions.rows, courses.rows, pins.rows);
}

export async function runCourseMigration(pool, {
  dryRun = false, rollback = false, help = false, log = console.log, beforeLockedWrite,
} = {}) {
  if (help) {
    log(migrationHelp);
    return 0;
  }
  if (!pool) throw new Error('DATABASE_URL is required');
  if (dryRun && rollback) logLine(log, { event: 'rollback-check' });
  const client = await pool.connect();
  let locked = false;
  let readOnlyOpen = false;
  try {
    if (dryRun) {
      await query(client, 'BEGIN READ ONLY');
      await query(client, "SET LOCAL statement_timeout = '10min'");
      readOnlyOpen = true;
    } else {
      const lock = await query(client, migrationLockSql, [migrationLockKey]);
      locked = lock.rows[0]?.acquired === true;
      if (!locked) {
        logLine(log, { event: 'locked', message: 'Another course migration holds the advisory lock' });
        return 1;
      }
      await ensureCourseSchema(text => query(client, text));
      await query(client, "SET statement_timeout = '10min'");
    }
    const state = await loadState(client, { tolerateMissing: dryRun });
    logLine(log, {
      event: 'size',
      phase: 'before',
      snapshotBytes: state.databaseBytes.snapshotBytes,
      courseBytes: state.databaseBytes.courseBytes,
      jsonSnapshotBytes: snapshotSizeStats(state.snapshot).snapshotBytes,
      courses: Object.keys(state.snapshot?.courses || {}).length,
      orders: Object.keys(state.snapshot?.orders || {}).length,
      external: state.external,
    });

    if (rollback) {
      if (!state.external) {
        logLine(log, {
          event: 'rollback-staging',
          versions: state.store.versions.length,
          courses: state.store.courses.size,
          pins: state.store.pins.size,
          dryRun,
        });
        if (!dryRun) {
          for (const statement of migrationRollbackStagingSql) await query(client, statement);
        }
        if (readOnlyOpen) {
          await query(client, 'COMMIT');
          readOnlyOpen = false;
        }
        logLine(log, { event: dryRun ? 'rollback-check-complete' : 'rollback-staging-cleared' });
        return 0;
      }
      const restored = restoreSnapshot(state.snapshot, state.store);
      const after = snapshotSizeStats(restored);
      logLine(log, {
        event: 'rollback-restore',
        dryRun,
        courses: Object.keys(restored.courses || {}).length,
        orders: Object.keys(restored.orders || {}).length,
        jsonSnapshotBytes: after.snapshotBytes,
      });
      if (!dryRun) {
        if (typeof beforeLockedWrite === 'function') await beforeLockedWrite(client);
        await query(client, 'BEGIN');
        await query(client, "SET LOCAL statement_timeout = '10min'");
        await query(client, "SET LOCAL lock_timeout = '120s'");
        const held = await query(client, migrationLockSnapshotSql);
        const fresh = held.rows[0]?.snapshot;
        if (!fresh) throw new Error('Initialize or import PostgreSQL before migrating courses');
        const restoredFresh = restoreSnapshot(fresh, await reloadStore(client));
        await query(client, migrationRestoreSql, [JSON.stringify(restoredFresh)]);
        await query(client, 'COMMIT');
      }
      if (readOnlyOpen) {
        await query(client, 'COMMIT');
        readOnlyOpen = false;
      }
      logLine(log, { event: dryRun ? 'rollback-check-complete' : 'rollback-complete' });
      return 0;
    }

    const plan = migrateSnapshot(state.snapshot, state.store, { external: state.external });
    for (const entry of plan.log) logLine(log, entry);
    logLine(log, {
      event: 'estimate',
      dryRun,
      already: plan.already === true,
      before: plan.stats.before,
      after: plan.stats.after,
      versions: plan.insertedVersions.length,
      pins: plan.insertedPins.length,
    });
    if (dryRun || plan.already) {
      if (!dryRun && plan.already) await query(client, migrationFillSpanishSql);
      if (readOnlyOpen) {
        await query(client, 'COMMIT');
        readOnlyOpen = false;
      }
      logLine(log, { event: dryRun ? 'check-complete' : 'already-complete', writes: 0 });
      return 0;
    }

    await query(client, 'BEGIN');
    await writePlan(client, plan, log);
    await query(client, 'COMMIT');

    if (typeof beforeLockedWrite === 'function') await beforeLockedWrite(client);
    await query(client, 'BEGIN');
    await query(client, "SET LOCAL statement_timeout = '10min'");
    await query(client, "SET LOCAL lock_timeout = '120s'");
    const held = await query(client, migrationLockSnapshotSql);
    const fresh = held.rows[0]?.snapshot;
    if (!fresh) throw new Error('Initialize or import PostgreSQL before migrating courses');
    const freshPlan = migrateSnapshot(fresh, await reloadStore(client), {
      external: held.rows[0]?.course_library === 'external',
    });
    if (!freshPlan.already) {
      await writePlan(client, freshPlan, log);
      await query(client, migrationCutoverSql, [JSON.stringify(freshPlan.snapshot)]);
    }
    await query(client, 'COMMIT');
    const after = await query(client, migrationLoadSql);
    logLine(log, {
      event: 'size',
      phase: 'after',
      snapshotBytes: Number(after.rows[0]?.snapshot_bytes) || 0,
      courseBytes: Number(after.rows[0]?.course_bytes) || 0,
      external: after.rows[0]?.course_library === 'external',
    });
    logLine(log, { event: 'complete' });
    return 0;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    logLine(log, { event: 'failed', code: error?.code || 'error', message: safeMessage(error) });
    return 1;
  } finally {
    if (locked) await client.query(migrationUnlockSql, [migrationLockKey]).catch(() => {});
    await client.query('RESET statement_timeout').catch(() => {});
    client.release();
  }
}

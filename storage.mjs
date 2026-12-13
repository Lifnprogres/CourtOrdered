import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { apiErrorLogFields } from './api-error.mjs';

const table = 'courtordered_state';
const catalogFields = [
  'id', 'title', 'titleEs', 'hours', 'category', 'demo', 'description',
  'published', 'reviewed', 'salesPaused', 'priceCents', 'icon', 'color',
];
const identityQueryTimeoutMs = 2500;
const snapshotReadTimeoutMs = 8000;

export const identityReadSql = `SELECT profile.name, profile.email, profile.admin, profile.google_linked
  FROM ${table}
  CROSS JOIN LATERAL (
    SELECT snapshot #>> ARRAY['sessions', $1::text, 'user'] AS user_id,
           (snapshot #>> ARRAY['sessions', $1::text, 'expires'])::numeric AS expires
  ) AS session
  CROSS JOIN LATERAL (
    SELECT snapshot #>> ARRAY['users', session.user_id, 'name'] AS name,
           snapshot #>> ARRAY['users', session.user_id, 'email'] AS email,
           snapshot #> ARRAY['users', session.user_id, 'admin'] AS admin,
           COALESCE(snapshot #>> ARRAY['users', session.user_id, 'googleSubject'], '') <> '' AS google_linked
  ) AS profile
  WHERE id = 1
    AND session.user_id IS NOT NULL
    AND session.expires > $2::numeric`;

export function catalogReadQuery() {
  return {
    text: `SELECT course.key, (
      SELECT jsonb_object_agg(field, course.value -> field)
      FROM unnest($1::text[]) AS field
      WHERE course.value ? field
    ) AS value
    FROM ${table}
    CROSS JOIN LATERAL jsonb_each(snapshot -> 'courses') AS course
    WHERE id = 1 AND course.value -> 'published' = 'true'::jsonb`,
    values: [catalogFields],
    query_timeout: 7000,
  };
}

export function publicIdentity(snapshot, token, now = Date.now()) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = snapshot?.sessions?.[token];
  if (!session || !(Number(session.expires) > now)) return null;
  const user = snapshot?.users?.[session.user];
  if (!user || typeof user !== 'object') return null;
  return {
    name: user.name,
    email: user.email,
    admin: user.admin === true,
    googleLinked: typeof user.googleSubject === 'string' && user.googleSubject.length > 0,
  };
}

function accountFromRow(row) {
  if (!row) return null;
  return {
    name: row.name,
    email: row.email,
    admin: row.admin === true,
    googleLinked: row.google_linked === true,
  };
}

// Public GETs that never read the shared state row. req.path is relative to the /api mount.
export function readsWithoutState(req) {
  if (!req || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
  const path = req.path || '';
  return path === '/auth/providers' || path === '/narration/voices' || path.startsWith('/trial/');
}
const evidenceTableSql = `CREATE TABLE IF NOT EXISTS refund_evidence (
  id text PRIMARY KEY CHECK (id ~ '^[0-9a-f-]{36}$'),
  mime text NOT NULL,
  name text NOT NULL,
  ext text NOT NULL,
  bytes bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
)`;

export function evidenceIdOk(id) {
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);
}

function fileEvidenceApi(directory) {
  const root = path.resolve(directory);
  const located = id => {
    if (!evidenceIdOk(id)) return null;
    const base = path.resolve(root, id);
    if (base !== path.join(root, id)) return null;
    return base;
  };
  return {
    async putEvidence(record) {
      const base = located(record.id);
      if (!base) throw new Error('Invalid evidence id');
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      fs.writeFileSync(base + '.bin.tmp', record.bytes, { mode: 0o600 });
      fs.renameSync(base + '.bin.tmp', base + '.bin');
      fs.writeFileSync(base + '.json', JSON.stringify({
        name: record.name, mime: record.mime, ext: record.ext, bytes: record.bytes.length,
      }), { mode: 0o600 });
    },
    async getEvidence(id) {
      const base = located(id);
      if (!base || !fs.existsSync(base + '.bin') || !fs.existsSync(base + '.json')) return null;
      const meta = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
      return { ...meta, bytes: fs.readFileSync(base + '.bin') };
    },
    async deleteEvidence(id) {
      const base = located(id);
      if (!base) return;
      fs.rmSync(base + '.bin', { force: true });
      fs.rmSync(base + '.json', { force: true });
    },
  };
}

function postgresEvidenceApi(pool, readPool = pool) {
  const reads = readPool || pool;
  return {
    async putEvidence(record) {
      if (!evidenceIdOk(record.id)) throw new Error('Invalid evidence id');
      await pool.query(
        'INSERT INTO refund_evidence (id, mime, name, ext, bytes) VALUES ($1, $2, $3, $4, $5)',
        [record.id, record.mime, record.name, record.ext, record.bytes],
      );
    },
    async getEvidence(id) {
      if (!evidenceIdOk(id)) return null;
      const result = await reads.query('SELECT mime, name, ext, bytes FROM refund_evidence WHERE id = $1', [id]);
      if (!result.rowCount) return null;
      return result.rows[0];
    },
    async deleteEvidence(id) {
      if (!evidenceIdOk(id)) return;
      await pool.query('DELETE FROM refund_evidence WHERE id = $1', [id]);
    },
  };
}

function validate(snapshot) {
  for (const key of ['users', 'sessions', 'courses', 'orders', 'supportThreads', 'emailOutbox', 'passwordResets']) {
    if (['supportThreads', 'emailOutbox', 'passwordResets'].includes(key) && snapshot?.[key] === undefined) continue;
    const value = snapshot?.[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid snapshot section: ' + key);
    }
  }
  return snapshot;
}

export async function createStorage(file, initial, command, options = {}) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    if (process.env.REQUIRE_POSTGRES === 'true' || command?.startsWith('db:')) {
      throw new Error('DATABASE_URL is required');
    }
    const db = fs.existsSync(file) ? validate(JSON.parse(fs.readFileSync(file, 'utf8'))) : initial;
    const save = () => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    };
    const evidence = fileEvidenceApi(path.join(path.dirname(path.resolve(file)), 'refund-evidence'));
    return { db, save, readCatalog: async () => db.courses,
      readCourses: async ids => ids.map(id => db.courses[id]).filter(Boolean),
      readIdentity: async token => publicIdentity(db, token),
      readUnlocked: async fn => fn(db),
      change: async fn => { fn(db); save(); },
      readPool: null,
      ...evidence };
  }

  const { Pool } = options.Pool ? { Pool: options.Pool } : await import('pg');
  const connection = new URL(url);
  // pg connection-string SSL options otherwise override certificate validation.
  for (const option of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    connection.searchParams.delete(option);
  }
  const ca = process.env.DATABASE_CA_CERT?.replaceAll('\\n', '\n');
  function makePool(applicationName, max) {
    const created = new Pool({
      connectionString: connection.href,
      max,
      connectionTimeoutMillis: 5000,
      ssl: { rejectUnauthorized: true, ca },
      application_name: applicationName,
    });
    created.on('error', () => console.error('Idle PostgreSQL connection failed'));
    return created;
  }
  // Writers hold a connection for the whole mutation. Readers use a different pool
  // so a FOR UPDATE transaction cannot consume every connection a GET needs.
  const pool = makePool('courtordered', 4);

  // Require a deliberate import or initialization. A fresh deploy cannot silently start empty.
  if (command === 'db:import' || command === 'db:init') {
    try {
      const snapshot = command === 'db:import'
        ? validate(JSON.parse(fs.readFileSync(0, 'utf8'))) : initial;
      await pool.query(`CREATE TABLE IF NOT EXISTS ${table}
        (id integer PRIMARY KEY CHECK (id = 1), snapshot jsonb NOT NULL)`);
      await pool.query(evidenceTableSql);
      const result = await pool.query(
        `INSERT INTO ${table} (id, snapshot) VALUES (1, $1) ON CONFLICT DO NOTHING`, [snapshot],
      );
      if (!result.rowCount) throw new Error('PostgreSQL state already exists; nothing overwritten');
      console.log('Initialized PostgreSQL with record counts', Object.fromEntries(
        Object.entries(snapshot).filter(([, value]) => value && typeof value === 'object')
          .map(([key, value]) => [key, Object.keys(value).length]),
      ));
    } finally {
      await pool.end();
    }
    return null;
  }

  const readPool = makePool('courtordered-read', 6);

  async function read(client, lock = false) {
    const text = `SELECT snapshot FROM ${table} WHERE id = 1${lock ? ' FOR UPDATE' : ''}`;
    const result = lock
      ? await client.query(text)
      : await client.query({ text, query_timeout: snapshotReadTimeoutMs });
    if (!result.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
    return validate(result.rows[0].snapshot);
  }

  async function assertReady() {
    const result = await readPool.query(`SELECT jsonb_typeof(snapshot -> 'users') AS users,
      jsonb_typeof(snapshot -> 'sessions') AS sessions,
      jsonb_typeof(snapshot -> 'courses') AS courses,
      jsonb_typeof(snapshot -> 'orders') AS orders
      FROM ${table} WHERE id = 1`);
    if (!result.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
    for (const key of ['users', 'sessions', 'courses', 'orders']) {
      if (result.rows[0][key] !== 'object') throw new Error('Invalid snapshot section: ' + key);
    }
  }

  if (command === 'wavenet') {
    const { rowCount } = await readPool.query(`SELECT 1 FROM ${table} WHERE id = 1`);
    if (!rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
  } else {
    await pool.query(evidenceTableSql);
    await assertReady();
  }

  async function readIdentity(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    const result = await readPool.query({
      text: identityReadSql,
      values: [token, Date.now()],
      query_timeout: identityQueryTimeoutMs,
    });
    return accountFromRow(result.rows[0]);
  }
  const scope = new AsyncLocalStorage();
  const db = new Proxy({}, {
    get: (_, key) => {
      const snapshot = scope.getStore().snapshot;
      if (key === 'supportThreads' || key === 'emailOutbox' || key === 'passwordResets') return snapshot[key] ??= {};
      return snapshot[key];
    },
  });
  const save = () => { scope.getStore().dirty = true; };
  async function withSnapshot(write, work) {
    if (!write) return scope.run({ snapshot: await read(readPool) }, work);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '5s'");
      const context = { snapshot: await read(client, true), dirty: false };
      await scope.run(context, work);
      if (context.dirty) {
        await client.query(`UPDATE ${table} SET snapshot = $1 WHERE id = 1`, [context.snapshot]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  function middleware(req, res, next) {
    if (readsWithoutState(req)) return next();
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (!write) {
      void withSnapshot(false, next).catch(next);
      return;
    }

    // Existing mutation routes use JSON responses. Send success only after durable commit.
    const end = res.end;
    let response;
    void withSnapshot(true, () => new Promise(resolve => {
      const finish = () => {
        res.off('close', finish);
        res.end = end;
        resolve();
      };
      res.once('close', finish);
      if (res.destroyed) return finish();
      res.end = function (...args) {
        response = args;
        if (res.statusCode >= 500) scope.getStore().dirty = false;
        finish();
        return res;
      };
      next();
    })).then(() => {
      if (response && !res.destroyed) end.apply(res, response);
    }).catch(error => {
      console.error('PostgreSQL state operation failed', apiErrorLogFields(error, req));
      if (res.headersSent || res.destroyed) return res.destroy();
      for (const name of res.getHeaderNames()) {
        if (['set-cookie', 'location', 'content-length', 'content-type', 'etag'].includes(name)) res.removeHeader(name);
      }
      res.status(503).json({ error: 'Storage temporarily unavailable' });
    });
  }
  return {
    db, save, middleware, pool, readPool,
    async readCatalog() {
      const result = await readPool.query(catalogReadQuery());
      return Object.fromEntries(result.rows.map(({ key, value }) => [key, value]));
    },
    readIdentity,
    async readCourses(ids) {
      if (!ids.length) return [];
      const { rows } = await readPool.query({
        text: `SELECT course.value FROM ${table}
          CROSS JOIN LATERAL jsonb_each(snapshot -> 'courses') AS course
          WHERE id = 1 AND course.key = ANY($1::text[])`,
        values: [ids],
        query_timeout: 12000,
      });
      return rows.map(row => row.value);
    },
    async attachGoogleNarration(course, files) {
      const tracks = course.lessons.map((lesson, index) => ({
        script: lesson.narrationScript ?? null, lesson_text: lesson.text ?? null, file: files[index],
      }));
      const lessons = course.lessons.map((lesson, index) => ({
        ...lesson, narration: { ...lesson.narration, googleFemale: files[index] },
      }));
      const { rowCount } = await pool.query({
        text: `UPDATE ${table} AS state
          SET snapshot = jsonb_set(
            jsonb_set(state.snapshot, ARRAY['courses', $1::text, 'lessons'], $3::jsonb, false),
            '{orders}', state.snapshot -> 'orders' || COALESCE((
              SELECT jsonb_object_agg(purchase.key, jsonb_set(purchase.value, '{course,lessons}', revised.lessons, false))
              FROM jsonb_each(state.snapshot -> 'orders') AS purchase
              CROSS JOIN LATERAL (
                SELECT jsonb_agg(CASE WHEN track.file IS NULL THEN lesson.value ELSE jsonb_set(
                  lesson.value, '{narration}', CASE WHEN jsonb_typeof(lesson.value -> 'narration') = 'object'
                    THEN lesson.value -> 'narration' ELSE '{}'::jsonb END
                  || jsonb_build_object('googleFemale', track.file)
                ) END ORDER BY lesson.position) AS lessons
                FROM jsonb_array_elements(purchase.value #> '{course,lessons}') WITH ORDINALITY AS lesson(value, position)
                LEFT JOIN LATERAL (
                  SELECT file FROM jsonb_to_recordset($4::jsonb) AS track(script text, lesson_text text, file text)
                  WHERE track.script IS NOT DISTINCT FROM lesson.value ->> 'narrationScript'
                    AND track.lesson_text IS NOT DISTINCT FROM lesson.value ->> 'text'
                  LIMIT 1
                ) AS track ON true
                HAVING bool_or(track.file IS NOT NULL)
              ) AS revised
              WHERE purchase.value #>> '{course,id}' = $1
                AND revised.lessons IS DISTINCT FROM purchase.value #> '{course,lessons}'
            ), '{}'::jsonb), false)
          WHERE id = 1
            AND state.snapshot #> ARRAY['courses', $1, 'lessons'] = $2::jsonb
            AND state.snapshot #> ARRAY['courses', $1, 'published'] = 'true'::jsonb
            AND state.snapshot #> ARRAY['courses', $1, 'reviewed'] = 'true'::jsonb
            AND state.snapshot #> ARRAY['courses', $1, 'salesPaused'] IS DISTINCT FROM 'true'::jsonb`,
        values: [course.id, JSON.stringify(course.lessons), JSON.stringify(lessons), JSON.stringify(tracks)],
        query_timeout: 20000,
      });
      return rowCount === 1;
    },
    readUnlocked: fn => withSnapshot(false, () => fn(scope.getStore().snapshot)),
    change: fn => withSnapshot(true, () => { if (fn(scope.getStore().snapshot) !== false) save(); }),
    close: () => Promise.all([pool.end(), readPool.end()]),
    ...postgresEvidenceApi(pool, readPool),
  };
}

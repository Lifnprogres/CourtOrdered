import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';

const table = 'courtordered_state';

function validate(snapshot) {
  for (const key of ['users', 'sessions', 'courses', 'orders', 'supportThreads', 'emailOutbox']) {
    if (['supportThreads', 'emailOutbox'].includes(key) && snapshot?.[key] === undefined) continue;
    const value = snapshot?.[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid snapshot section: ' + key);
    }
  }
  return snapshot;
}

export async function createStorage(file, initial, command) {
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
    return { db, save, readCatalog: async () => db.courses,
      readCourses: async ids => ids.map(id => db.courses[id]).filter(Boolean),
      change: async fn => { fn(db); save(); } };
  }

  const { Pool } = await import('pg');
  const connection = new URL(url);
  // pg connection-string SSL options otherwise override certificate validation.
  for (const option of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    connection.searchParams.delete(option);
  }
  const pool = new Pool({
    connectionString: connection.href,
    connectionTimeoutMillis: 5000,
    ssl: { rejectUnauthorized: true, ca: process.env.DATABASE_CA_CERT?.replaceAll('\\n', '\n') },
    application_name: 'courtordered',
  });
  pool.on('error', () => console.error('Idle PostgreSQL connection failed'));

  // Require a deliberate import or initialization. A fresh deploy cannot silently start empty.
  if (command === 'db:import' || command === 'db:init') {
    try {
      const snapshot = command === 'db:import'
        ? validate(JSON.parse(fs.readFileSync(0, 'utf8'))) : initial;
      await pool.query(`CREATE TABLE IF NOT EXISTS ${table}
        (id integer PRIMARY KEY CHECK (id = 1), snapshot jsonb NOT NULL)`);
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

  async function read(client, lock = false) {
    const result = await client.query(`SELECT snapshot FROM ${table} WHERE id = 1${lock ? ' FOR UPDATE' : ''}`);
    if (!result.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
    return validate(result.rows[0].snapshot);
  }

  await read(pool);
  const scope = new AsyncLocalStorage();
  const db = new Proxy({}, {
    get: (_, key) => {
      const snapshot = scope.getStore().snapshot;
      if (key === 'supportThreads' || key === 'emailOutbox') return snapshot[key] ??= {};
      return snapshot[key];
    },
  });
  const save = () => { scope.getStore().dirty = true; };
  async function withSnapshot(write, work) {
    if (!write) return scope.run({ snapshot: await read(pool) }, work);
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
    }).catch(() => {
      console.error('PostgreSQL state operation failed');
      if (res.headersSent || res.destroyed) return res.destroy();
      for (const name of res.getHeaderNames()) {
        if (['set-cookie', 'location', 'content-length', 'content-type', 'etag'].includes(name)) res.removeHeader(name);
      }
      res.status(503).json({ error: 'Storage temporarily unavailable' });
    });
  }
  return {
    db, save, middleware, pool,
    async readCatalog() {
      const result = await pool.query({
        text: `SELECT course.key, (
          SELECT jsonb_object_agg(field, course.value -> field)
          FROM unnest($1::text[]) AS field
          WHERE course.value ? field
        ) AS value
        FROM ${table}
        CROSS JOIN LATERAL jsonb_each(snapshot -> 'courses') AS course
        WHERE id = 1 AND course.value -> 'published' = 'true'::jsonb`,
        values: [[
          'id', 'title', 'titleEs', 'hours', 'category', 'demo', 'description',
          'published', 'reviewed', 'salesPaused', 'priceCents', 'icon', 'color',
        ]],
        query_timeout: 7000,
      });
      return Object.fromEntries(result.rows.map(({ key, value }) => [key, value]));
    },
    async readCourses(ids) {
      if (!ids.length) return [];
      const { rows } = await pool.query({
        text: `SELECT course.value FROM ${table}
          CROSS JOIN LATERAL jsonb_each(snapshot -> 'courses') AS course
          WHERE id = 1 AND course.key = ANY($1::text[])`,
        values: [ids],
        query_timeout: 12000,
      });
      return rows.map(row => row.value);
    },
    change: fn => withSnapshot(true, () => { if (fn(scope.getStore().snapshot) !== false) save(); }),
    close: () => pool.end(),
  };
}

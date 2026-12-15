import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  adminEvidenceOwned as evidenceOwnedInOrders,
  adminEvidenceSql,
  adminFeedbackFromState,
  adminFeedbackSql,
  adminFeedbackStateFromRow,
  adminCourseFromRow,
  adminCourseSql,
  courseForSave,
  adminHomeFromState,
  adminHomeSql,
  adminHomeStateFromRow,
  adminRefundSql,
  adminReportFromState,
  adminReportSql,
  adminReportStateFromRow,
  adminSupportFromState,
  adminSupportSql,
  adminSupportStateFromRow,
  refundEvidenceSource,
  validAdminCourseId,
} from './admin-read.mjs';
import { apiErrorLogFields } from './api-error.mjs';
import { readRulesFile, removeRule, rulesFileFor, upsertRuleList, writeRulesFile } from './course-state-rules.mjs';
import { bigRowReadLimit, createBigRowGate } from './big-row-read.mjs';
import { courseStateRuleCourseError, courseStateRuleWriteError, normalizeCounty, normalizeStateCode, normalizeStoredRule } from './src/course-state-gate.mjs';
import { googleRequestSkipsState } from './google-auth.mjs';
import {
  bigRowWaitSnapshot,
  countErrorCode,
  identityFailureFields,
  logIdentityReadCounts as emitIdentityReadCounts,
  logProfileBackfill,
  logSnapshotWrite,
  slowRequestMs,
  noteBigRowWait,
  noteSnapshotFallback,
  registerPoolStats,
  rememberAccountId,
  rememberIdentityStep,
  stampIdentityError,
} from './identity-log.mjs';
import { applyOrderTick } from './order-progress.mjs';
import {
  contentHash,
  dropsLiveLessons,
  ensureCourseSchema,
  mergeApprovedCourse,
  narrationSummary,
  orderCourseStub,
  storedCourse,
  courseSummary,
  withNarrationFiles,
} from './course-library.mjs';

const table = 'courtordered_state';
const catalogFields = [
  'id', 'title', 'titleEs', 'hours', 'category', 'demo', 'description',
  'published', 'reviewed', 'salesPaused', 'priceCents', 'icon', 'color',
];
export const identityQueryTimeoutMs = 8000;
// Public, student, and checkout snapshot reads stay on this budget.
const snapshotReadTimeoutMs = 8000;
// Admin statement_timeout sits this far above the client budget so Postgres
// does not cancel the admin query before query_timeout. It is not applied to
// the read pool's startup statement_timeout.
export const adminReadHeadroomMs = 2000;

// Milliseconds. Optional env overrides are read only when set; nothing in the app
// spec or DigitalOcean database parameters has to change. Allowed range is
// 1000–600000. A missing, invalid, or out-of-range value falls back to that
// variable's default. It is not clamped into the range.
//   PG_READ_STATEMENT_TIMEOUT_MS                 default 10000
//   PG_WRITE_STATEMENT_TIMEOUT_MS                default 120000
//   PG_READ_IDLE_IN_TRANSACTION_TIMEOUT_MS       default 20000
//   PG_WRITE_IDLE_IN_TRANSACTION_TIMEOUT_MS      default 90000
//   PG_READ_COURSE_STATEMENT_TIMEOUT_MS          default 15000
//   PG_NARRATION_STATEMENT_TIMEOUT_MS            default 25000
//   PG_LEGACY_SESSION_STATEMENT_TIMEOUT_MS       default 10000
//   PG_IMPORT_STATEMENT_TIMEOUT_MS               default 180000
//   PG_ADMIN_READ_TIMEOUT_MS                     default 15000
//     Admin GETs only. The read pool stays at PG_READ_STATEMENT_TIMEOUT_MS.
//     Each admin read sets its own statement_timeout to this value plus 2s.
//     Out-of-range or invalid values fall back to 15000. They are not clamped.
const timeoutFloorMs = 1000;
const timeoutCeilingMs = 600_000;
const timeoutDefaults = {
  readStatementMs: ['PG_READ_STATEMENT_TIMEOUT_MS', 10_000],
  writeStatementMs: ['PG_WRITE_STATEMENT_TIMEOUT_MS', 120_000],
  readIdleInTransactionMs: ['PG_READ_IDLE_IN_TRANSACTION_TIMEOUT_MS', 20_000],
  writeIdleInTransactionMs: ['PG_WRITE_IDLE_IN_TRANSACTION_TIMEOUT_MS', 90_000],
  readCourseStatementMs: ['PG_READ_COURSE_STATEMENT_TIMEOUT_MS', 15_000],
  narrationStatementMs: ['PG_NARRATION_STATEMENT_TIMEOUT_MS', 25_000],
  legacySessionStatementMs: ['PG_LEGACY_SESSION_STATEMENT_TIMEOUT_MS', 10_000],
  importStatementMs: ['PG_IMPORT_STATEMENT_TIMEOUT_MS', 180_000],
  adminReadTimeoutMs: ['PG_ADMIN_READ_TIMEOUT_MS', 15_000],
};

export function adminStatementBudgetMs(clientBudgetMs) {
  if (!Number.isSafeInteger(clientBudgetMs) || clientBudgetMs < 1) throw new Error('Invalid statement timeout');
  const raised = clientBudgetMs + adminReadHeadroomMs;
  return raised <= timeoutCeilingMs ? raised : clientBudgetMs;
}

function readTimeoutMs(raw, fallback) {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < timeoutFloorMs || value > timeoutCeilingMs) return fallback;
  return value;
}

export function resolvePostgresTimeouts(env = process.env) {
  const resolved = {};
  for (const [key, [name, fallback]] of Object.entries(timeoutDefaults)) {
    resolved[key] = readTimeoutMs(env?.[name], fallback);
  }
  return resolved;
}

export function statementTimeoutLocalSql(ms) {
  if (!Number.isSafeInteger(ms) || ms < 1) throw new Error('Invalid statement timeout');
  if (ms % 1000 === 0) return `SET LOCAL statement_timeout = '${ms / 1000}s'`;
  return `SET LOCAL statement_timeout = '${ms}ms'`;
}

// PgBouncer rejects statement_timeout and idle_in_transaction_session_timeout
// in the startup packet ("unsupported startup parameter"). Direct Postgres accepts them.
export function startupParamsRejected(error) {
  return /unsupported startup parameter/i.test(String(error?.message ?? ''));
}

function stripTimeoutStartup(pool) {
  if (!pool?.options) return;
  delete pool.options.statement_timeout;
  delete pool.options.idle_in_transaction_session_timeout;
}

function retryRejectedTimeoutStartup(pool, poolName) {
  if (!pool || typeof pool.connect !== 'function' || pool.__coTimeoutFallback) return pool;
  const connect = pool.connect.bind(pool);
  let warned = false;
  function warnOnce() {
    if (warned) return;
    warned = true;
    console.warn('PostgreSQL timeout startup params rejected', { pool: poolName });
  }
  function attempt(retried) {
    return Promise.resolve()
      .then(() => connect())
      .catch(error => {
        if (retried || !startupParamsRejected(error)) throw error;
        stripTimeoutStartup(pool);
        warnOnce();
        return attempt(true);
      });
  }
  pool.connect = function connectWithTimeoutFallback(callback) {
    if (typeof callback !== 'function') return attempt(false);
    return connect((error, client, done) => {
      if (!error || !startupParamsRejected(error)) return callback(error, client, done);
      stripTimeoutStartup(pool);
      warnOnce();
      return connect(callback);
    });
  };
  pool.__coTimeoutFallback = true;
  return pool;
}

function showSetting(result) {
  const row = result?.rows?.[0];
  if (!row || typeof row !== 'object') return null;
  const value = Object.values(row)[0];
  return typeof value === 'string' ? value : null;
}

const effectiveTimeoutQueryMs = 3000;

function showTimeoutQuery(name) {
  return { text: 'SHOW ' + name, query_timeout: effectiveTimeoutQueryMs };
}

async function probeEffectiveTimeouts(targetPool, poolName) {
  try {
    const statement = await targetPool.query(showTimeoutQuery('statement_timeout'));
    const idle = await targetPool.query(showTimeoutQuery('idle_in_transaction_session_timeout'));
    console.log('PostgreSQL effective timeouts', {
      pool: poolName,
      statementTimeout: showSetting(statement),
      idleInTransactionTimeout: showSetting(idle),
    });
  } catch {
    // The message can include a connection string. Keep the pool name only.
    console.error('PostgreSQL effective timeouts failed', { pool: poolName });
  }
}

async function withLocalStatementTimeout(targetPool, ms, run, readOnly = false) {
  const client = await targetPool.connect();
  try {
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    await client.query(statementTimeoutLocalSql(ms));
    const result = await run(client);
    await client.query('COMMIT');
    client.release();
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
      client.release();
    } catch {
      client.release(error);
    }
    throw error;
  }
}

export const identityReadSql = `SELECT profile.name, profile.email, profile.admin, profile.google_linked,
  profile.court_order_state, profile.court_order_county
  FROM ${table}
  CROSS JOIN LATERAL (
    SELECT snapshot #>> ARRAY['sessions', $1::text, 'user'] AS user_id,
           (snapshot #>> ARRAY['sessions', $1::text, 'expires'])::numeric AS expires
  ) AS session
  CROSS JOIN LATERAL (
    SELECT snapshot #>> ARRAY['users', session.user_id, 'name'] AS name,
           snapshot #>> ARRAY['users', session.user_id, 'email'] AS email,
           snapshot #> ARRAY['users', session.user_id, 'admin'] AS admin,
           COALESCE(snapshot #>> ARRAY['users', session.user_id, 'googleSubject'], '') <> '' AS google_linked,
           snapshot #>> ARRAY['users', session.user_id, 'courtOrderState'] AS court_order_state,
           snapshot #>> ARRAY['users', session.user_id, 'courtOrderCounty'] AS court_order_county
  ) AS profile
  WHERE id = 1
    AND session.user_id IS NOT NULL
    AND session.expires > $2::numeric
    AND profile.email IS NOT NULL`;

export function catalogReadQuery() {
  return {
    text: `SELECT course.key, (
      SELECT jsonb_object_agg(field, course.value -> field)
      FROM unnest($1::text[]) AS field
      WHERE course.value ? field
    ) AS value
    FROM ${table} AS state
    CROSS JOIN LATERAL jsonb_each(
      CASE
        WHEN state.course_library = 'external' THEN COALESCE((
          SELECT jsonb_object_agg(stored.id, stored.summary)
          FROM courses AS stored
          WHERE stored.summary -> 'published' = 'true'::jsonb
        ), '{}'::jsonb)
        ELSE state.snapshot -> 'courses'
      END
    ) AS course
    WHERE state.id = 1 AND course.value -> 'published' = 'true'::jsonb`,
    values: [catalogFields],
    query_timeout: 7000,
  };
}

export function publicIdentity(snapshot, token, now = Date.now()) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = snapshot?.sessions?.[token];
  if (!session || !(Number(session.expires) > now)) return null;
  const user = snapshot?.users?.[session.user];
  if (!user || typeof user !== 'object' || !user.email) return null;
  const account = {
    name: user.name,
    email: user.email,
    admin: user.admin === true,
    googleLinked: typeof user.googleSubject === 'string' && user.googleSubject.length > 0,
  };
  return attachCourtOrder(account, user.courtOrderState, user.courtOrderCounty);
}

function attachCourtOrder(account, state, county) {
  const code = normalizeStateCode(state);
  if (!account || !code) return account;
  account.courtOrderState = code;
  const countyName = normalizeCounty(county);
  if (countyName) account.courtOrderCounty = countyName;
  return account;
}

function accountFromRow(row) {
  if (!row) return null;
  const account = {
    name: row.name,
    email: row.email,
    admin: row.admin === true,
    googleLinked: row.google_linked === true,
  };
  return attachCourtOrder(account, row.court_order_state, row.court_order_county);
}

// Public GETs that never read the shared state row. req.path is relative to the /api mount.
export function readsWithoutState(req) {
  if (!req || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
  const path = req.path || '';
  return path === '/auth/providers' || path === '/health' || path === '/narration/voices' || path.startsWith('/trial/');
}

// These six admin GETs used to load the whole snapshot through middleware.
// They no longer do. req.path is relative to the /api mount. Their admin flag
// comes from user_profiles.admin in accountFromUserId, the same lookup as
// GET /api/me. Admin POST routes still run inside withSnapshot and read admin
// from the snapshot user.
export function adminReadWithoutSnapshot(req) {
  if (!req || !['GET', 'HEAD'].includes(req.method)) return false;
  const path = req.path || '';
  if (path === '/admin' || path === '/admin/support' || path === '/admin/course-feedback' || path === '/admin/report' || path === '/admin/course-state-rules') return true;
  if (/^\/admin\/course\/[^/]+$/.test(path)) return true;
  if (/^\/admin\/refund\/[^/]+\/evidence$/.test(path)) return true;
  if (/^\/admin\/refund-evidence\/[^/]+$/.test(path)) return true;
  return false;
}

function fileAdminApi(db) {
  return {
    async readAdminHome() { return adminHomeFromState(db); },
    async readAdminCourse(id) {
      if (!validAdminCourseId(id)) return null;
      const course = db.courses?.[id];
      return course && typeof course === 'object' ? course : null;
    },
    async readAdminSupport() { return adminSupportFromState(db); },
    async readAdminReport(range) { return adminReportFromState(db, range); },
    async readAdminFeedback(courseId) { return adminFeedbackFromState(db, courseId); },
    async readAdminRefund(orderId) {
      const order = db.orders?.[orderId];
      if (!order) return { present: false, refund: null };
      return { present: true, refund: order.refund };
    },
    async readAdminEvidenceOwned(evidenceId) {
      return evidenceOwnedInOrders(db.orders, evidenceId);
    },
    refundEvidenceSource,
  };
}
const sessionsTableSql = `CREATE TABLE IF NOT EXISTS user_sessions (
  token text PRIMARY KEY,
  user_id text NOT NULL,
  expires_at bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
)`;
export const courseStateRulesTableSql = `CREATE TABLE IF NOT EXISTS course_state_rules (
  course_id text NOT NULL,
  state_code text NOT NULL,
  status text NOT NULL,
  reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (course_id, state_code),
  CONSTRAINT course_state_rules_status_chk CHECK (status IN ('allowed', 'blocked')),
  CONSTRAINT course_state_rules_state_chk CHECK (state_code ~ '^[A-Z]{2}$')
)`;
export const courtOrderProfileColumnsSql = [
  'ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS court_order_state text',
  'ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS court_order_county text',
];
export const courtOrderProfileUpdateSql = `UPDATE user_profiles
  SET court_order_state = $2,
      court_order_county = $3,
      updated_at = now()
  WHERE user_id = $1`;

export const courtOrderSchemaLockSql = "SET LOCAL lock_timeout = '5s'";

export async function ensureCourtOrderSchema(query) {
  await query(courseStateRulesTableSql);
  for (const sql of courtOrderProfileColumnsSql) await query(sql);
}

// One connection, so SET LOCAL applies to the ALTER. Orders are JSON fields on
// the snapshot, not a table this migration alters.
export async function applyCourtOrderSchema(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(courtOrderSchemaLockSql);
    await ensureCourtOrderSchema(sql => client.query(sql));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function ruleFromRow(row) {
  if (!row) return null;
  const updatedAt = row.updated_at instanceof Date ? row.updated_at.toISOString() : (row.updated_at ? String(row.updated_at) : null);
  return normalizeStoredRule({
    courseId: row.course_id,
    state: row.state_code,
    status: row.status,
    reason: row.reason,
    updatedAt,
    updatedBy: row.updated_by,
  });
}

const profilesTableSql = `CREATE TABLE IF NOT EXISTS user_profiles (
  user_id text PRIMARY KEY,
  name text,
  email text,
  password text,
  salt text,
  admin boolean NOT NULL DEFAULT false,
  google_subject text,
  updated_at timestamptz NOT NULL DEFAULT now()
)`;
const sessionIndexSql = [
  'CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx ON user_sessions (user_id)',
  'CREATE INDEX IF NOT EXISTS user_sessions_expires_at_idx ON user_sessions (expires_at)',
  'CREATE INDEX IF NOT EXISTS user_profiles_email_idx ON user_profiles (email)',
  'CREATE INDEX IF NOT EXISTS user_profiles_google_subject_idx ON user_profiles (google_subject)',
];
const profileUpsertSql = `INSERT INTO user_profiles
  (user_id, name, email, password, salt, admin, google_subject)
  VALUES ($1, $2, $3, $4, $5, $6, $7)
  ON CONFLICT (user_id) DO UPDATE SET
    name = EXCLUDED.name,
    email = EXCLUDED.email,
    password = EXCLUDED.password,
    salt = EXCLUDED.salt,
    admin = EXCLUDED.admin,
    google_subject = EXCLUDED.google_subject,
    updated_at = now()`;
const profileByEmailSql = `SELECT user_id, name, email, password, salt, admin, google_subject,
  court_order_state, court_order_county
  FROM user_profiles WHERE email = $1
  ORDER BY updated_at DESC
  LIMIT 1`;
const profileBackfillSql = `INSERT INTO user_profiles
  (user_id, name, email, password, salt, admin, google_subject)
  SELECT user_entry.key,
         user_entry.value->>'name',
         user_entry.value->>'email',
         user_entry.value->>'password',
         user_entry.value->>'salt',
         CASE WHEN user_entry.value->>'admin' = 'true' THEN true ELSE false END,
         NULLIF(user_entry.value->>'googleSubject', '')
  FROM ${table}
  CROSS JOIN LATERAL jsonb_each(snapshot -> 'users') AS user_entry
  WHERE id = 1
  ON CONFLICT (user_id) DO UPDATE SET
    name = EXCLUDED.name,
    email = EXCLUDED.email,
    password = EXCLUDED.password,
    salt = EXCLUDED.salt,
    admin = EXCLUDED.admin,
    google_subject = EXCLUDED.google_subject,
    updated_at = now()`;

function validToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

function userByEmail(users, email) {
  if (typeof email !== 'string' || !email) return null;
  return Object.values(users || {}).find(user => user?.email === email) || null;
}

function userByGoogleSubject(users, subject) {
  if (typeof subject !== 'string' || !subject) return null;
  return Object.values(users || {}).find(user => user?.googleSubject === subject) || null;
}

function legacySession(snapshot, token, now = Date.now()) {
  if (!validToken(token)) return null;
  const session = snapshot?.sessions?.[token];
  if (!session || !(Number(session.expires) > now)) return null;
  return { user: session.user, expires: Number(session.expires) };
}

function profileValues(user) {
  return [
    user.id,
    user.name ?? null,
    user.email ?? null,
    user.password || null,
    user.salt || null,
    user.admin === true,
    typeof user.googleSubject === 'string' && user.googleSubject ? user.googleSubject : null,
  ];
}

function userFromProfile(row) {
  if (!row?.user_id) return null;
  const user = { id: row.user_id, name: row.name, email: row.email, admin: row.admin === true };
  if (row.password) user.password = row.password;
  if (row.salt) user.salt = row.salt;
  if (row.google_subject) user.googleSubject = row.google_subject;
  const state = normalizeStateCode(row.court_order_state);
  if (state) {
    user.courtOrderState = state;
    const county = normalizeCounty(row.court_order_county);
    if (county) user.courtOrderCounty = county;
  }
  return user;
}

function userFromLookup(row) {
  if (!row?.id) return null;
  const user = { id: row.id, name: row.name, email: row.email, admin: row.admin === true };
  if (row.password) user.password = row.password;
  if (row.salt) user.salt = row.salt;
  if (row.google_subject) user.googleSubject = row.google_subject;
  const state = normalizeStateCode(row.court_order_state);
  if (state) {
    user.courtOrderState = state;
    const county = normalizeCounty(row.court_order_county);
    if (county) user.courtOrderCounty = county;
  }
  return user;
}

function lookupUserSql(where) {
  return `SELECT user_entry.key AS id,
    user_entry.value->>'name' AS name,
    user_entry.value->>'email' AS email,
    user_entry.value->>'password' AS password,
    user_entry.value->>'salt' AS salt,
    CASE WHEN user_entry.value->>'admin' = 'true' THEN true ELSE false END AS admin,
    NULLIF(user_entry.value->>'googleSubject', '') AS google_subject,
    NULLIF(user_entry.value->>'courtOrderState', '') AS court_order_state,
    NULLIF(user_entry.value->>'courtOrderCounty', '') AS court_order_county
    FROM ${table}
    CROSS JOIN LATERAL jsonb_each(snapshot -> 'users') AS user_entry
    WHERE id = 1 AND ${where}
    LIMIT 1`;
}

const emailOutboxTableSql = `CREATE TABLE IF NOT EXISTS email_outbox (
  id text PRIMARY KEY,
  sender text NOT NULL,
  recipient text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  body_html text,
  attempts integer NOT NULL DEFAULT 0,
  next_at bigint,
  first_attempt bigint,
  failed_at bigint,
  created_at timestamptz NOT NULL DEFAULT now()
)`;
const emailOutboxHtmlSql = 'ALTER TABLE email_outbox ALTER COLUMN body_html DROP NOT NULL';
const emailOutboxIndexSql = `CREATE INDEX IF NOT EXISTS email_outbox_due_idx
  ON email_outbox (next_at)
  WHERE failed_at IS NULL AND next_at IS NOT NULL`;
const emailOutboxDueSql = `SELECT id, attempts, first_attempt AS "firstAttempt"
  FROM email_outbox
  WHERE failed_at IS NULL AND next_at IS NOT NULL AND next_at <= $1
  ORDER BY next_at
  LIMIT 1`;
export const failedEmailCleanupIntervalMs = 60 * 60 * 1000;
export const failedEmailCleanupSql = `DELETE FROM email_outbox
  WHERE failed_at IS NOT NULL
    AND failed_at < (EXTRACT(EPOCH FROM now() - interval '30 days') * 1000)::bigint`;

function accountFromSession(userId, user) {
  if (!userId || !user?.email) return null;
  return { id: user.id || userId, name: user.name, email: user.email, admin: user.admin === true };
}

function progressDelta(before, after) {
  const patch = {};
  const remove = [];
  if (before.elapsed !== after.elapsed) patch.elapsed = after.elapsed;
  if (before.last !== after.last) patch.last = after.last;
  if (JSON.stringify(before.recordedTiming ?? null) !== JSON.stringify(after.recordedTiming ?? null)) {
    if (after.recordedTiming === undefined) remove.push('recordedTiming');
    else patch.recordedTiming = after.recordedTiming;
  }
  return { patch, remove };
}

function jsonbParam(value) {
  return value === undefined ? null : JSON.stringify(value);
}

function watchCheckedOutClient(client) {
  if (!client || typeof client.release !== 'function' || client.release.__coWatch) return client;
  const onError = error => {
    client.__coConnectionError = error;
    console.error('PostgreSQL client connection failed', apiErrorLogFields(error));
  };
  if (typeof client.on === 'function') client.on('error', onError);
  const release = client.release.bind(client);
  const wrapped = err => {
    if (typeof client.removeListener === 'function') client.removeListener('error', onError);
    return release(err);
  };
  wrapped.__coWatch = true;
  client.release = wrapped;
  return client;
}

function guardCheckedOutClients(pool) {
  if (!pool || pool.__coGuarded || typeof pool.connect !== 'function') return pool;
  const connect = pool.connect.bind(pool);
  pool.connect = function guardedConnect(callback) {
    if (typeof callback === 'function') {
      return connect((error, client) => {
        if (error) return callback(error);
        watchCheckedOutClient(client);
        return callback(null, client, client.release);
      });
    }
    return Promise.resolve(connect()).then(client => {
      watchCheckedOutClient(client);
      return client;
    });
  };
  pool.__coGuarded = true;
  return pool;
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
    const rulesFile = rulesFileFor(file);
    return { db, save, ...fileAdminApi(db),       readCatalog: async () => db.courses,
      readCourses: async ids => ids.map(id => db.courses[id]).filter(Boolean),
      coursesExternal: async () => false,
      readLiveCourse: async () => null,
      placeOrderCourse: async (_orderId, course) => ({ course: structuredClone(course) }),
      readAdminCourse: async id => (id && db.courses?.[id]) || null,
      bindOrderView: async order => order,
      commitCourseRevisions: async () => { throw new Error('Course versions require PostgreSQL'); },
      approveCourseRevision: async () => false,
      saveCourseRecord: async () => { throw new Error('Course versions require PostgreSQL'); },
      importCourseDrafts: async () => { throw new Error('Course versions require PostgreSQL'); },
      readIdentity: async token => publicIdentity(db, token),
      async readAccount(token) {
        const session = legacySession(db, token);
        return accountFromSession(session?.user, session ? db.users?.[session.user] : null);
      },
      async readOrdersForUser(userId) {
        return Object.values(db.orders || {}).filter(order => order?.user === userId);
      },
      async readOrderForUser(orderId, userId) {
        const order = db.orders?.[orderId];
        return order?.user === userId ? order : null;
      },
      async readSupportForUser(userId) {
        return Object.values(db.supportThreads || {}).filter(thread => thread?.owner === userId);
      },
      async tickOrder(orderId, userId, body, now = Date.now()) {
        const current = db.orders?.[orderId];
        if (!current || current.user !== userId) return null;
        const { order: next, changed } = applyOrderTick(current, body, now);
        if (!changed) return current;
        if (next.recordedTiming === undefined) delete current.recordedTiming;
        else current.recordedTiming = next.recordedTiming;
        current.elapsed = next.elapsed;
        current.last = next.last;
        save();
        return current;
      },
      async purgeFailedEmails() { return 0; },
      readUnlocked: async fn => fn(db),
      deferUntilCommit: () => false,
      respondAfterCommit: () => false,
      change: async fn => { if (await fn(db) !== false) save(); },
      readPool: null,
      async createSession(token, userId, expires) {
        if (!validToken(token) || !userId) throw new Error('Invalid session');
        db.sessions[token] = { user: userId, expires };
        save();
      },
      async getSession(token) {
        return legacySession(db, token);
      },
      async deleteSession(token) {
        if (!validToken(token) || !db.sessions?.[token]) return false;
        delete db.sessions[token];
        save();
        return true;
      },
      async deleteUserSessions(userId) {
        let removed = 0;
        for (const [token, session] of Object.entries(db.sessions || {})) {
          if (session?.user === userId) {
            delete db.sessions[token];
            removed += 1;
          }
        }
        if (removed) save();
        return removed;
      },
      async deleteLegacySession(token) {
        if (!validToken(token) || !db.sessions?.[token]) return false;
        delete db.sessions[token];
        save();
        return true;
      },
      async readUserByEmail(email) {
        return userByEmail(db.users, email);
      },
      async readUserByGoogleSubject(subject) {
        return userByGoogleSubject(db.users, subject);
      },
      async upsertProfile() {},
      async listCourseStateRules() {
        return readRulesFile(rulesFile);
      },
      async saveCourseStateRule(rule) {
        const problem = courseStateRuleWriteError(rule);
        if (problem) throw new Error(problem);
        const courseId = typeof rule?.courseId === 'string' ? rule.courseId.trim() : '';
        const courseProblem = courseStateRuleCourseError(db.courses?.[courseId]);
        if (courseProblem) throw new Error(courseProblem);
        const stored = normalizeStoredRule({ ...rule, updatedAt: new Date().toISOString() });
        if (!stored) throw new Error('Invalid course state rule');
        const rules = upsertRuleList(readRulesFile(rulesFile), stored);
        writeRulesFile(rulesFile, rules);
        return stored;
      },
      async deleteCourseStateRule(courseId, state) {
        const rules = removeRule(readRulesFile(rulesFile), courseId, normalizeStateCode(state));
        writeRulesFile(rulesFile, rules);
      },
      async saveCourtOrderProfile() {},
      async resolveUser(token) {
        const session = legacySession(db, token);
        const user = session ? db.users?.[session.user] : null;
        return user && typeof user === 'object' ? user : null;
      },
      ...evidence };
  }

  const { Pool } = options.Pool ? { Pool: options.Pool } : await import('pg');
  const timeouts = resolvePostgresTimeouts(options.env || process.env);
  const connection = new URL(url);
  // pg connection-string SSL options otherwise override certificate validation.
  for (const option of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
    connection.searchParams.delete(option);
  }
  const ca = process.env.DATABASE_CA_CERT?.replaceAll('\\n', '\n');
  function makePool(applicationName, max, statementMs, idleMs) {
    const created = new Pool({
      connectionString: connection.href,
      max,
      connectionTimeoutMillis: 5000,
      // Startup parameters, in milliseconds. Postgres cancels the statement or
      // the idle transaction itself. node-pg query_timeout only stops waiting.
      statement_timeout: statementMs,
      idle_in_transaction_session_timeout: idleMs,
      ssl: { rejectUnauthorized: true, ca },
      application_name: applicationName,
    });
    created.on('error', () => console.error('Idle PostgreSQL connection failed'));
    console.log('PostgreSQL pool timeouts', {
      pool: applicationName,
      statementTimeoutMs: statementMs,
      idleInTransactionMs: idleMs,
    });
    return retryRejectedTimeoutStartup(guardCheckedOutClients(created), applicationName);
  }
  // Writers hold a connection for the whole mutation. Readers use a different pool
  // so a FOR UPDATE transaction cannot consume every connection a GET needs.
  // A real snapshot save is about 8–20s, worst plausible case about 45s. The 120s
  // write ceiling stays above that. profileBackfillSql (client budget 20s) and
  // CREATE INDEX IF NOT EXISTS on the user tables share it. Statements with a
  // shorter client budget, or the one-shot import, set their own SET LOCAL.
  const pool = makePool('courtordered', 4, timeouts.writeStatementMs, timeouts.writeIdleInTransactionMs);

  // Require a deliberate import or initialization. A fresh deploy cannot silently start empty.
  if (command === 'db:import' || command === 'db:init') {
    try {
      const snapshot = command === 'db:import'
        ? validate(JSON.parse(fs.readFileSync(0, 'utf8'))) : initial;
      await pool.query(`CREATE TABLE IF NOT EXISTS ${table}
        (id integer PRIMARY KEY CHECK (id = 1), snapshot jsonb NOT NULL)`);
      await ensureCourseSchema(text => pool.query(text));
      await pool.query(evidenceTableSql);
      await pool.query(sessionsTableSql);
      await pool.query(profilesTableSql);
      await applyCourtOrderSchema(pool);
      await pool.query(emailOutboxTableSql);
      await pool.query(emailOutboxHtmlSql);
      for (const indexSql of sessionIndexSql) await pool.query(indexSql);
      await pool.query(emailOutboxIndexSql);
      const result = await withLocalStatementTimeout(pool, timeouts.importStatementMs, client => client.query(
        `INSERT INTO ${table} (id, snapshot) VALUES (1, $1) ON CONFLICT DO NOTHING`, [snapshot],
      ));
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

  const readPool = makePool(
    'courtordered-read', 6, timeouts.readStatementMs, timeouts.readIdleInTransactionMs,
  );
  registerPoolStats('write', pool);
  registerPoolStats('read', readPool);
  const bigRowGate = options.bigRowGate || createBigRowGate({ limit: bigRowReadLimit(process.env) });

  function waitBefore() {
    return bigRowWaitSnapshot().bigRowWaitMs;
  }

  async function timeStep(step, poolName, timeoutMs, fn, describe) {
    const started = performance.now();
    const before = waitBefore();
    const fallback = step === 'snapshot_session' || step === 'snapshot_user';
    try {
      const result = await fn();
      const found = describe ? describe(result) : undefined;
      const waitedMs = Math.max(0, waitBefore() - before);
      rememberIdentityStep({
        step,
        pool: poolName,
        elapsedMs: Math.max(0, Math.round(performance.now() - started)),
        timeoutMs,
        fallback,
        ...(typeof found === 'boolean' ? { found } : {}),
        ...(waitedMs > 0 ? { bigRowWait: true, bigRowWaitMs: waitedMs } : {}),
      });
      if (fallback && typeof found === 'boolean') noteSnapshotFallback(step, found);
      return result;
    } catch (error) {
      const waitedMs = Math.max(0, waitBefore() - before);
      stampIdentityError(error, {
        step,
        pool: poolName,
        elapsedMs: Math.max(0, Math.round(performance.now() - started)),
        timeoutMs,
        fallback,
        ...(waitedMs > 0 ? { bigRowWait: true, bigRowWaitMs: waitedMs } : {}),
      });
      throw error;
    }
  }

  function timeIdentityRead(step, run, describe) {
    return timeStep(step, 'read', identityQueryTimeoutMs, run, describe);
  }

  // Bumped after each successful commit that writes courtordered_state in this
  // process. Full-snapshot single-flight keys include it, so a GET that starts
  // after a commit cannot join a read that started before that commit.
  // Writes from outside this server process (`node server.mjs admin`,
  // `node server.mjs wavenet`, db:init/db:import, scripts/import-drafts.mjs)
  // do not bump this counter, so one in-flight read (8s or less) may return
  // pre-write data. That is acceptable for those operator writes.
  let snapshotGeneration = 0;
  function noteSnapshotWriteCommitted() {
    snapshotGeneration += 1;
  }
  function snapshotFlightKey() {
    return 'snapshot:' + snapshotGeneration;
  }

  async function withHeavyRead({ key, timeoutMs, singleFlight = false, query }) {
    try {
      const outcome = await bigRowGate.run({ key, timeoutMs, singleFlight, task: query });
      noteBigRowWait(outcome);
      return outcome.value;
    } catch (error) {
      if (error?.bigRowWait === true) noteBigRowWait({ waited: true, waitedMs: error.bigRowWaitMs || 0, shared: false });
      throw error;
    }
  }

  async function read(client, lock = false) {
    const text = `SELECT snapshot FROM ${table} WHERE id = 1${lock ? ' FOR UPDATE' : ''}`;
    // FOR UPDATE stays on the write transaction and does not take the in-process
    // read gate, so a snapshot write cannot deadlock against a queued read.
    if (lock) {
      const result = await client.query(text);
      if (!result.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
      return validate(result.rows[0].snapshot);
    }
    const snapshot = await timeStep('snapshot_load', 'read', snapshotReadTimeoutMs, () => withHeavyRead({
      key: snapshotFlightKey(),
      timeoutMs: snapshotReadTimeoutMs,
      singleFlight: true,
      query: async (timeoutMs) => {
        const result = await client.query({ text, query_timeout: timeoutMs });
        if (!result.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
        return validate(result.rows[0].snapshot);
      },
    }));
    // Joined callers share the nested objects from this one parse. Copy and
    // freeze only the top level so a GET cannot add or replace a section on
    // that shared object. Do not deep-freeze the row. Handlers must not mutate
    // nested values; those stay shared for the life of this result.
    const view = { ...snapshot };
    for (const key of ['supportThreads', 'emailOutbox', 'passwordResets']) {
      if (view[key] == null) view[key] = {};
    }
    return Object.freeze(view);
  }

  async function assertReady() {
    const result = await readPool.query(`SELECT jsonb_typeof(snapshot -> 'users') AS users,
      jsonb_typeof(snapshot -> 'sessions') AS sessions,
      jsonb_typeof(snapshot -> 'courses') AS courses,
      jsonb_typeof(snapshot -> 'orders') AS orders,
      course_library
      FROM ${table} WHERE id = 1`);
    if (!result.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
    for (const key of ['users', 'sessions', 'courses', 'orders']) {
      if (result.rows[0][key] !== 'object') throw new Error('Invalid snapshot section: ' + key);
    }
    courseLibrary = result.rows[0].course_library === 'external' ? 'external' : 'snapshot';
  }

  let profilesBackfilled = false;
  let profileBackfillSettled = false;
  let courseLibrary = 'snapshot';
  if (command === 'wavenet' || command === 'wavenet-status' || command === 'wavenet-migrate') {
    await ensureCourseSchema(text => pool.query(text));
    const found = await readPool.query(`SELECT course_library FROM ${table} WHERE id = 1`);
    if (!found.rowCount) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
    courseLibrary = found.rows[0].course_library === 'external' ? 'external' : 'snapshot';
  } else {
    await pool.query(evidenceTableSql);
    await pool.query(sessionsTableSql);
    await pool.query(profilesTableSql);
    await applyCourtOrderSchema(pool);
    await pool.query(emailOutboxTableSql);
    await pool.query(emailOutboxHtmlSql);
    for (const indexSql of sessionIndexSql) await pool.query(indexSql);
    await pool.query(emailOutboxIndexSql);
    await ensureCourseSchema(text => pool.query(text));
    await assertReady();
    const backfillStarted = performance.now();
    try {
      await pool.query({ text: profileBackfillSql, query_timeout: 20000 });
      logProfileBackfill({ elapsedMs: performance.now() - backfillStarted });
      profilesBackfilled = true;
    } catch (error) {
      logProfileBackfill({
        elapsedMs: performance.now() - backfillStarted,
        failed: true,
        code: countErrorCode(error),
      });
    }
    profileBackfillSettled = true;
  }

  function sessionWriter() {
    return scope.getStore()?.client || pool;
  }

  async function readTimed(target, text, values, timeout = identityQueryTimeoutMs) {
    return target.query({ text, values, query_timeout: timeout });
  }

  async function createSession(token, userId, expires) {
    if (!validToken(token) || typeof userId !== 'string' || !userId || !Number.isFinite(expires)) {
      throw new Error('Invalid session');
    }
    rememberAccountId(userId);
    await timeStep('create_session', 'write', identityQueryTimeoutMs, () =>
      readTimed(sessionWriter(), 'INSERT INTO user_sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [token, userId, expires]));
  }

  async function getSession(token) {
    if (!validToken(token)) return null;
    const result = await readTimed(readPool, 'SELECT user_id, expires_at FROM user_sessions WHERE token = $1', [token]);
    const row = result.rows[0];
    if (row) return Number(row.expires_at) > Date.now() ? { user: row.user_id, expires: Number(row.expires_at) } : null;
    const stored = scope.getStore()?.snapshot;
    if (stored) return legacySession(stored, token);
    const legacy = await timeIdentityRead('snapshot_session', () => withHeavyRead({
      timeoutMs: identityQueryTimeoutMs,
      query: timeoutMs => readTimed(readPool, `SELECT snapshot #>> ARRAY['sessions', $1::text, 'user'] AS user_id,
      (snapshot #>> ARRAY['sessions', $1::text, 'expires'])::numeric AS expires
      FROM ${table}
      WHERE id = 1
        AND snapshot #>> ARRAY['sessions', $1::text, 'user'] IS NOT NULL
        AND (snapshot #>> ARRAY['sessions', $1::text, 'expires'])::numeric > $2::numeric`, [token, Date.now()], timeoutMs),
    }), row => Boolean(row.rows[0]?.user_id));
    const found = legacy.rows[0];
    if (!found?.user_id) return null;
    return { user: found.user_id, expires: Number(found.expires) };
  }

  async function deleteSession(token) {
    if (!validToken(token)) return false;
    const result = await readTimed(sessionWriter(), 'DELETE FROM user_sessions WHERE token = $1', [token]);
    return result.rowCount > 0;
  }

  async function deleteUserSessions(userId) {
    if (typeof userId !== 'string' || !userId) return 0;
    const result = await readTimed(sessionWriter(), 'DELETE FROM user_sessions WHERE user_id = $1', [userId]);
    return result.rowCount || 0;
  }

  async function deleteLegacySession(token) {
    if (!validToken(token)) return false;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query(statementTimeoutLocalSql(timeouts.legacySessionStatementMs));
      const result = await client.query({
        text: `UPDATE ${table}
          SET snapshot = snapshot #- ARRAY['sessions', $1::text]
          WHERE id = 1 AND snapshot #> ARRAY['sessions', $1::text] IS NOT NULL`,
        values: [token],
        query_timeout: identityQueryTimeoutMs,
      });
      await client.query('COMMIT');
      if (result.rowCount > 0) noteSnapshotWriteCommitted();
      return result.rowCount > 0;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Legacy session cleanup failed', error?.code || 'unknown');
      return false;
    } finally {
      client.release();
    }
  }

  async function upsertProfile(user) {
    if (!user?.id) return;
    rememberAccountId(user.id);
    await timeStep('upsert_profile', 'write', identityQueryTimeoutMs, () =>
      readTimed(sessionWriter(), profileUpsertSql, profileValues(user)));
  }

  async function lookupUser(where, value) {
    if (value === undefined || value === null || value === '') return null;
    const result = await withHeavyRead({
      timeoutMs: identityQueryTimeoutMs,
      query: timeoutMs => readTimed(readPool, lookupUserSql(where), [value], timeoutMs),
    });
    return userFromLookup(result.rows[0]);
  }

  async function readUserByEmail(email) {
    if (typeof email !== 'string' || !email) return null;
    return timeStep('user_by_email', 'read', identityQueryTimeoutMs, async () => {
      const cached = await readTimed(readPool, profileByEmailSql, [email]);
      const profile = userFromProfile(cached.rows[0]);
      if (profile) return profile;
      if (profilesBackfilled) return null;
      return lookupUser(`user_entry.value->>'email' = $1`, email);
    });
  }

  async function readUserByGoogleSubject(subject) {
    if (typeof subject !== 'string' || !subject) return null;
    const cached = await readTimed(readPool,
      'SELECT user_id, name, email, password, salt, admin, google_subject FROM user_profiles WHERE google_subject = $1 LIMIT 1',
      [subject]);
    const profile = userFromProfile(cached.rows[0]);
    if (profile) return profile;
    return lookupUser(`user_entry.value->>'googleSubject' = $1`, subject);
  }

  async function readUserById(userId) {
    return lookupUser('user_entry.key = $1', userId);
  }

  function outboxHtml(value) {
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  const emailInsertSql = `INSERT INTO email_outbox
      (id, sender, recipient, subject, body_text, body_html, attempts, next_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`;

  function emailInsertValues(message) {
    return [
      message.id, message.from, message.to, message.subject, message.text, outboxHtml(message.html),
      message.attempts || 0, message.next,
    ];
  }

  async function enqueueEmail(message) {
    await readTimed(sessionWriter(), emailInsertSql, emailInsertValues(message));
  }

  async function enqueueDetachedEmail(message) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL statement_timeout = '3s'");
      await client.query("SET LOCAL lock_timeout = '2s'");
      await client.query({ text: emailInsertSql, values: emailInsertValues(message), query_timeout: 3000 });
      await client.query('COMMIT');
      client.release();
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      client.release(error);
      throw error;
    }
  }

  async function peekDueEmail(now) {
    const result = await readTimed(readPool, emailOutboxDueSql, [now]);
    return result.rows[0] || null;
  }

  async function claimEmail(id, attempts, nextAt, now, expectedAttempts) {
    const result = await readTimed(pool, `UPDATE email_outbox
      SET attempts = $2,
          first_attempt = COALESCE(first_attempt, $4),
          next_at = $3
      WHERE id = $1
        AND failed_at IS NULL
        AND next_at IS NOT NULL
        AND next_at <= $4
        AND attempts = $5
      RETURNING id, sender, recipient, subject, body_text, body_html`, [
      id, attempts, nextAt, now, expectedAttempts,
    ]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id, from: row.sender, to: row.recipient, subject: row.subject,
      text: row.body_text, html: row.body_html, attempts,
    };
  }

  async function failEmail(id, now) {
    await readTimed(pool, `UPDATE email_outbox
      SET failed_at = $2, next_at = NULL
      WHERE id = $1 AND failed_at IS NULL`, [id, now]);
  }

  async function completeEmail(id) {
    await readTimed(pool, 'DELETE FROM email_outbox WHERE id = $1', [id]);
  }

  async function migrateEmailOutbox() {
    const found = await readTimed(readPool, `SELECT
        jsonb_typeof(snapshot -> 'emailOutbox') = 'object'
        AND snapshot -> 'emailOutbox' <> '{}'::jsonb AS pending
      FROM ${table} WHERE id = 1`);
    if (found.rows[0]?.pending !== true) return 0;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '8s'");
      const inserted = await client.query(`INSERT INTO email_outbox
        (id, sender, recipient, subject, body_text, body_html, attempts, next_at, first_attempt)
        SELECT item.key,
               item.value->>'from',
               item.value->>'to',
               item.value->>'subject',
               COALESCE(item.value->>'text', ''),
               NULLIF(item.value->>'html', ''),
               COALESCE((item.value->>'attempts')::integer, 0),
               (item.value->>'next')::bigint,
               (item.value->>'firstAttempt')::bigint
        FROM ${table}
        CROSS JOIN LATERAL jsonb_each(snapshot -> 'emailOutbox') AS item
        WHERE id = 1
          AND jsonb_typeof(snapshot -> 'emailOutbox') = 'object'
          AND item.value ? 'next'
          AND (item.value->'failedAt') IS NULL
          AND COALESCE(item.value->>'from', '') <> ''
          AND COALESCE(item.value->>'to', '') <> ''
          AND COALESCE(item.value->>'subject', '') <> ''
        ON CONFLICT (id) DO NOTHING`);
      const removed = await client.query(`UPDATE ${table}
        SET snapshot = snapshot - 'emailOutbox'
        WHERE id = 1 AND jsonb_typeof(snapshot -> 'emailOutbox') = 'object'`);
      await client.query('COMMIT');
      if (removed.rowCount > 0) noteSnapshotWriteCommitted();
      return inserted.rowCount || 0;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function readIdentity(token) {
    if (!validToken(token)) return null;
    const sessionResult = await timeIdentityRead('user_sessions', () =>
      readTimed(readPool, 'SELECT user_id, expires_at FROM user_sessions WHERE token = $1', [token]));
    const sessionRow = sessionResult.rows[0];
    if (sessionRow) {
      rememberAccountId(sessionRow.user_id);
      if (!(Number(sessionRow.expires_at) > Date.now())) return null;
      const profileResult = await timeIdentityRead('user_profiles', () =>
        readTimed(readPool, `SELECT name, email, admin,
        (COALESCE(google_subject, '') <> '') AS google_linked,
        court_order_state, court_order_county
        FROM user_profiles WHERE user_id = $1 AND email IS NOT NULL`, [sessionRow.user_id]));
      const cached = accountFromRow(profileResult.rows[0]);
      if (cached?.email) return cached;
      const user = await timeIdentityRead('snapshot_user', () => readUserById(sessionRow.user_id), foundUser => Boolean(foundUser?.id));
      if (!user?.email) return null;
      await upsertProfile(user);
      return attachCourtOrder({
        name: user.name,
        email: user.email,
        admin: user.admin === true,
        googleLinked: typeof user.googleSubject === 'string' && user.googleSubject.length > 0,
      }, user.courtOrderState, user.courtOrderCounty);
    }
    const result = await timeIdentityRead('snapshot_session', () => withHeavyRead({
      timeoutMs: identityQueryTimeoutMs,
      query: timeoutMs => readTimed(readPool, identityReadSql, [token, Date.now()], timeoutMs),
    }), row => Boolean(row.rows[0]));
    return accountFromRow(result.rows[0]);
  }

  // Used when no snapshot is in scope, including the six admin GETs from
  // adminReadWithoutSnapshot. admin is user_profiles.admin, matching GET /api/me.
  // Admin POSTs still have a snapshot, and resolveUser reads that user instead.
  async function accountFromUserId(userId) {
    rememberAccountId(userId);
    const profileResult = await timeIdentityRead('user_profiles', () =>
      readTimed(readPool, `SELECT name, email, admin
      FROM user_profiles WHERE user_id = $1 AND email IS NOT NULL`, [userId]));
    const row = profileResult.rows[0];
    if (row?.email) return { id: userId, name: row.name, email: row.email, admin: row.admin === true };
    const user = await timeIdentityRead('snapshot_user', () => readUserById(userId), foundUser => Boolean(foundUser?.id));
    if (!user?.email) return null;
    await upsertProfile(user);
    return accountFromSession(user.id, user);
  }

  async function resolveUser(token) {
    const session = await getSession(token);
    if (!session) return null;
    rememberAccountId(session.user);
    const users = scope.getStore()?.snapshot?.users;
    if (users) {
      const user = users[session.user];
      return user && typeof user === 'object' ? user : null;
    }
    return accountFromUserId(session.user);
  }

  async function readAccount(token) {
    const session = await getSession(token);
    if (!session?.user) return null;
    return accountFromUserId(session.user);
  }

  async function readOrdersForUser(userId) {
    if (typeof userId !== 'string' || !userId) return [];
    rememberAccountId(userId);
    const result = await timeStep('orders_jsonb', 'read', identityQueryTimeoutMs, () => withHeavyRead({
      timeoutMs: identityQueryTimeoutMs,
      query: timeoutMs => readTimed(readPool, `SELECT purchase.value
      FROM ${table}
      CROSS JOIN LATERAL jsonb_each(COALESCE(snapshot -> 'orders', '{}'::jsonb)) AS purchase
      WHERE id = 1 AND purchase.value ->> 'user' = $1`, [userId], timeoutMs),
    }));
    return result.rows.map(row => row.value).filter(order => order && typeof order === 'object');
  }

  async function readOrderForUser(orderId, userId) {
    if (typeof orderId !== 'string' || !orderId || typeof userId !== 'string' || !userId) return null;
    const result = await readTimed(readPool, `SELECT snapshot #> ARRAY['orders', $1::text] AS value
      FROM ${table}
      WHERE id = 1 AND snapshot #>> ARRAY['orders', $1::text, 'user'] = $2`, [orderId, userId]);
    return presentOrder(result.rows[0]?.value ?? null);
  }

  async function readSupportForUser(userId) {
    if (typeof userId !== 'string' || !userId) return [];
    const result = await readTimed(readPool, `SELECT thread.value
      FROM ${table}
      CROSS JOIN LATERAL jsonb_each(COALESCE(snapshot -> 'supportThreads', '{}'::jsonb)) AS thread
      WHERE id = 1 AND thread.value ->> 'owner' = $1`, [userId]);
    return result.rows.map(row => row.value).filter(thread => thread && typeof thread === 'object');
  }

  const orderProgressSql = `UPDATE ${table}
    SET snapshot = jsonb_set(
      snapshot,
      ARRAY['orders', $1::text],
      ((snapshot #> ARRAY['orders', $1::text]) - COALESCE($4::text[], ARRAY[]::text[])) || $5::jsonb,
      false
    )
    WHERE id = 1
      AND snapshot #>> ARRAY['orders', $1::text, 'user'] = $2
      AND snapshot #> ARRAY['orders', $1::text, 'elapsed'] IS NOT DISTINCT FROM $3::jsonb
      AND snapshot #> ARRAY['orders', $1::text, 'last'] IS NOT DISTINCT FROM $6::jsonb
      AND snapshot #> ARRAY['orders', $1::text, 'recordedTiming'] IS NOT DISTINCT FROM $7::jsonb
      AND snapshot #> ARRAY['orders', $1::text, 'index'] IS NOT DISTINCT FROM $8::jsonb
      AND snapshot #> ARRAY['orders', $1::text, 'paid'] IS NOT DISTINCT FROM $9::jsonb
      AND snapshot #> ARRAY['orders', $1::text, 'cert'] IS NOT DISTINCT FROM $10::jsonb`;

  async function writeOrderProgress(orderId, userId, before, after) {
    const { patch, remove } = progressDelta(before, after);
    const client = await pool.connect();
    let failure;
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '4s'");
      await client.query("SET LOCAL statement_timeout = '8s'");
      const result = await client.query({
        text: orderProgressSql,
        values: [
          orderId,
          userId,
          jsonbParam(before.elapsed),
          remove.length ? remove : null,
          JSON.stringify(patch),
          jsonbParam(before.last),
          jsonbParam(before.recordedTiming),
          jsonbParam(before.index),
          jsonbParam(before.paid),
          jsonbParam(before.cert),
        ],
        query_timeout: 8000,
      });
      await client.query('COMMIT');
      if (result.rowCount > 0) noteSnapshotWriteCommitted();
      return result.rowCount > 0;
    } catch (error) {
      failure = error;
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release(failure ?? client.__coConnectionError);
    }
  }

  async function tickOrder(orderId, userId, body, now = Date.now()) {
    if (typeof orderId !== 'string' || !orderId || typeof userId !== 'string' || !userId) return null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = await readOrderForUser(orderId, userId);
      if (!current) return null;
      const { order: next, changed } = applyOrderTick(current, body, now);
      if (!changed) return current;
      if (await writeOrderProgress(orderId, userId, current, next)) return next;
    }
    return readOrderForUser(orderId, userId);
  }

  async function purgeFailedEmails() {
    const result = await readTimed(pool, failedEmailCleanupSql, []);
    return result.rowCount || 0;
  }

  let failedEmailTimer;
  function scheduleFailedEmailCleanup() {
    if (failedEmailTimer) return;
    failedEmailTimer = setInterval(() => {
      void purgeFailedEmails().catch(error => {
        console.error('Failed email cleanup failed', apiErrorLogFields(error));
      });
    }, failedEmailCleanupIntervalMs);
    failedEmailTimer.unref?.();
  }
  scheduleFailedEmailCleanup();

  const scope = new AsyncLocalStorage();
  const db = new Proxy({}, {
    get: (_, key) => {
      const snapshot = scope.getStore().snapshot;
      if (key === 'supportThreads' || key === 'emailOutbox' || key === 'passwordResets') return snapshot[key] ??= {};
      return snapshot[key];
    },
  });
  const save = () => { scope.getStore().dirty = true; };
  function deferUntilCommit(fn) {
    const store = scope.getStore();
    if (!store?.client || typeof fn !== 'function') return false;
    (store.afterCommit ??= []).push(fn);
    return true;
  }
  function respondAfterCommit(fn) {
    const store = scope.getStore();
    if (!store?.client || typeof fn !== 'function') return false;
    store.lateResponse = fn;
    return true;
  }

  async function withSnapshot(write, work) {
    if (!write) return scope.run({ snapshot: await read(readPool) }, work);
    const client = await pool.connect();
    let failure;
    let afterCommit = [];
    let lateResponse;
    try {
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout = '5s'");
      // Startup parameters may have been rejected by a pooler. Set the write
      // ceiling inside the transaction so a snapshot rewrite still cannot run on.
      await client.query(statementTimeoutLocalSql(timeouts.writeStatementMs));
      const context = { snapshot: await read(client, true), dirty: false, failed: false, client };
      await scope.run(context, work);
      if (context.failed) {
        await client.query('ROLLBACK');
        return;
      }
      if (context.dirty) {
        const started = performance.now();
        try {
          await client.query(`UPDATE ${table} SET snapshot = $1 WHERE id = 1`, [context.snapshot]);
          const elapsedMs = performance.now() - started;
          if (elapsedMs >= slowRequestMs) logSnapshotWrite({ elapsedMs });
        } catch (error) {
          logSnapshotWrite({
            elapsedMs: performance.now() - started,
            failed: true,
            code: countErrorCode(error),
          });
          throw error;
        }
      }
      await client.query('COMMIT');
      if (context.dirty) noteSnapshotWriteCommitted();
      afterCommit = context.afterCommit || [];
      lateResponse = context.lateResponse;
    } catch (error) {
      failure = error;
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release(failure ?? client.__coConnectionError);
    }
    // The row lock and the pooled connection are gone. Network calls belong here.
    for (const fn of afterCommit) {
      try { await fn(); }
      catch (error) { console.error('Post-commit task failed', apiErrorLogFields(error)); }
    }
    if (typeof lateResponse !== 'function') return;
    try {
      return await lateResponse();
    } catch (error) {
      console.error('Post-commit task failed', apiErrorLogFields(error));
    }
  }

  function middleware(req, res, next) {
    if (readsWithoutState(req) || googleRequestSkipsState(req) || adminReadWithoutSnapshot(req)) return next();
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
        if (res.statusCode >= 500) {
          const store = scope.getStore();
          if (store) {
            store.dirty = false;
            store.failed = true;
          }
        }
        finish();
        return res;
      };
      next();
    })).then(late => {
      if (late && !res.destroyed && !res.headersSent) {
        res.status(late.statusCode || 200).json(late.body ?? late);
        return;
      }
      if (response && !res.destroyed) end.apply(res, response);
    }).catch(error => {
      console.error('PostgreSQL state operation failed', { ...apiErrorLogFields(error, req), ...identityFailureFields(error) });
      if (res.headersSent || res.destroyed) return res.destroy();
      for (const name of res.getHeaderNames()) {
        if (['set-cookie', 'location', 'content-length', 'content-type', 'etag'].includes(name)) res.removeHeader(name);
      }
      // This 503 cannot send an error alert: alerts are inserted into email_outbox on this same database.
      res.status(503).json({ error: 'Storage temporarily unavailable' });
    });
  }
  async function adminRead(step, text, values = []) {
    const budget = timeouts.adminReadTimeoutMs;
    // The read pool's statement_timeout stays at readStatementMs (default 10s).
    // This transaction raises only its own statement_timeout, just above the
    // admin client budget, and still takes the big-row gate.
    const result = await timeStep(step, 'read', budget, () => withHeavyRead({
      timeoutMs: budget,
      query: timeoutMs => withLocalStatementTimeout(readPool, adminStatementBudgetMs(timeoutMs), client => client.query({
        text,
        values,
        query_timeout: timeoutMs,
      }), true),
    }));
    const row = result.rows[0];
    if (!row) throw new Error('Initialize or import PostgreSQL before starting CourtOrdered');
    return row;
  }

  async function coursesExternal() {
    const result = await readTimed(readPool, `SELECT course_library FROM ${table} WHERE id = 1`, [], 3000);
    courseLibrary = result.rows[0]?.course_library === 'external' ? 'external' : 'snapshot';
    return courseLibrary === 'external';
  }

  async function readLiveCourse(id) {
    if (typeof id !== 'string' || !id) return null;
    const result = await readTimed(readPool, `SELECT version.body, version.version, version.content_hash
      FROM course_versions AS version
      JOIN courses AS course ON course.id = version.course_id AND course.live_version = version.version
      WHERE course.id = $1`, [id], 12000);
    const row = result.rows[0];
    if (!row?.body || typeof row.body !== 'object') return null;
    return { ...row.body, version: Number(row.version), contentHash: row.content_hash };
  }

  async function presentOrder(order) {
    if (!order || !Number.isInteger(order.courseVersion)) return order;
    const lessons = order.course?.lessons;
    if (Array.isArray(lessons) && lessons.some(lesson => typeof lesson?.text === 'string' && lesson.text)) return order;
    const courseId = order.course?.id;
    if (typeof courseId !== 'string' || !courseId) return order;
    const result = await readTimed(readPool,
      'SELECT body FROM course_versions WHERE course_id = $1 AND version = $2',
      [courseId, order.courseVersion], 12000);
    const body = result.rows[0]?.body;
    if (!body || typeof body !== 'object') {
      console.error(JSON.stringify({ event: 'course-version-missing', courseId, version: order.courseVersion }));
      return order;
    }
    return { ...order, course: body };
  }

  async function bindOrderView(stored) {
    const view = await presentOrder(stored);
    if (view === stored) return stored;
    return new Proxy(view, {
      set(target, key, value) {
        target[key] = value;
        if (key !== 'course') stored[key] = value;
        return true;
      },
      deleteProperty(target, key) {
        delete target[key];
        if (key !== 'course') delete stored[key];
        return true;
      },
    });
  }

  async function placeOrderCourse(orderId, course) {
    if (courseLibrary !== 'external') return { course: structuredClone(course) };
    const version = Number(course?.version);
    const hash = course?.contentHash || contentHash(course);
    const client = scope.getStore()?.client;
    if (!client || !Number.isInteger(version)) throw new Error('Course version is unavailable');
    await client.query(
      `INSERT INTO order_course_pins (order_id, course_id, version, content_hash)
       VALUES ($1, $2, $3, $4) ON CONFLICT (order_id) DO NOTHING`,
      [orderId, course.id, version, hash],
    );
    return { course: orderCourseStub(course, version), version };
  }

  async function commitCourseRevisions(plan, { immediate }) {
    const client = scope.getStore()?.client;
    if (!client) throw new Error('Course revision requires a database transaction');
    for (const change of plan.changes) {
      const id = change.original.id;
      const revised = change.revised;
      const hash = contentHash(revised);
      const flags = change.narration || [];
      const attention = narrationSummary(flags) === 'rerecord';
      const max = await client.query(
        'SELECT COALESCE(MAX(version), 0)::int AS max FROM course_versions WHERE course_id = $1',
        [id],
      );
      const version = Number(max.rows[0]?.max || 0) + 1;
      const summary = {
        ...courseSummary(immediate ? revised : change.original),
        pendingVersion: immediate ? null : version,
        pendingLessonCount: revised.lessons?.length || 0,
        narrationAttention: attention,
      };
      await client.query(
        `INSERT INTO courses (id, summary, live_version, pending_version)
         VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (id) DO UPDATE SET
           summary = CASE
             WHEN $5::boolean THEN EXCLUDED.summary
             ELSE courses.summary || jsonb_build_object(
               'pendingVersion', EXCLUDED.pending_version,
               'pendingLessonCount', $7::int,
               'narrationAttention', $6::jsonb
             )
           END,
           live_version = CASE WHEN $5::boolean THEN EXCLUDED.live_version ELSE courses.live_version END,
           pending_version = CASE WHEN $5::boolean THEN NULL ELSE EXCLUDED.pending_version END,
           updated_at = now()`,
        [
          id, JSON.stringify(summary), immediate ? version : null, immediate ? null : version,
          immediate, JSON.stringify(attention), revised.lessons?.length || 0,
        ],
      );
      await client.query(
        `INSERT INTO course_versions (course_id, version, status, body, content_hash, narration_flags)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb)`,
        [id, version, immediate ? 'live' : 'pending', JSON.stringify(revised), hash, JSON.stringify(flags)],
      );
      if (immediate) {
        await client.query(
          `UPDATE course_versions SET status = 'archived'
           WHERE course_id = $1 AND status = 'live' AND version <> $2`,
          [id, version],
        );
      }
    }
  }

  async function approveCourseRevision(id) {
    const client = scope.getStore()?.client;
    if (!client || typeof id !== 'string' || !id) return null;
    const pending = await client.query(
      `SELECT version.version, version.body
       FROM courses AS course
       JOIN course_versions AS version
         ON version.course_id = course.id AND version.version = course.pending_version
       WHERE course.id = $1 AND version.status = 'pending'`,
      [id],
    );
    const row = pending.rows[0];
    if (!row?.body) return null;
    const live = await client.query(
      `SELECT body FROM course_versions WHERE course_id = $1 AND status = 'live' ORDER BY version DESC LIMIT 1`,
      [id],
    );
    const course = mergeApprovedCourse(live.rows[0]?.body, row.body);
    await client.query(`UPDATE course_versions SET status = 'archived' WHERE course_id = $1 AND status = 'live'`, [id]);
    await client.query(
      `UPDATE course_versions SET status = 'live', body = $3::jsonb WHERE course_id = $1 AND version = $2`,
      [id, row.version, JSON.stringify(course)],
    );
    const summary = { ...courseSummary(course), pendingVersion: null, pendingLessonCount: null, narrationAttention: false };
    await client.query(
      `UPDATE courses SET live_version = $2, pending_version = NULL, summary = $3::jsonb, updated_at = now() WHERE id = $1`,
      [id, row.version, JSON.stringify(summary)],
    );
    return { course };
  }

  async function saveCourseRecord(course) {
    const client = scope.getStore()?.client;
    if (!client || !course?.id) throw new Error('Course save requires a database transaction');
    const current = await client.query(
      `SELECT version.body, version.content_hash
       FROM courses AS course
       JOIN course_versions AS version ON version.course_id = course.id AND version.version = course.live_version
       WHERE course.id = $1`,
      [course.id],
    );
    const prepared = courseForSave(storedCourse(course), current.rows[0]?.body);
    if (!prepared || dropsLiveLessons(prepared, current.rows[0]?.body)) {
      const error = new Error('Refusing to drop live course lessons');
      error.status = 409;
      throw error;
    }
    const body = storedCourse(prepared);
    const hash = contentHash(body);
    const summary = { ...courseSummary(body), pendingVersion: null };
    if (current.rows[0]?.content_hash === hash) {
      await client.query('UPDATE courses SET summary = $2::jsonb, updated_at = now() WHERE id = $1', [course.id, JSON.stringify(summary)]);
      return;
    }
    const max = await client.query('SELECT COALESCE(MAX(version), 0)::int AS max FROM course_versions WHERE course_id = $1', [course.id]);
    const version = Number(max.rows[0]?.max || 0) + 1;
    await client.query(
      `INSERT INTO courses (id, summary, live_version, pending_version)
       VALUES ($1, $2::jsonb, $3, NULL)
       ON CONFLICT (id) DO UPDATE SET
         summary = EXCLUDED.summary,
         live_version = EXCLUDED.live_version,
         updated_at = now()`,
      [course.id, JSON.stringify(summary), version],
    );
    await client.query(`UPDATE course_versions SET status = 'archived' WHERE course_id = $1 AND status = 'live' AND version <> $2`, [course.id, version]);
    await client.query(
      `INSERT INTO course_versions (course_id, version, status, body, content_hash, narration_flags)
       VALUES ($1, $2, 'live', $3::jsonb, $4, '[]'::jsonb)`,
      [course.id, version, JSON.stringify(body), hash],
    );
  }

  async function importCourseDrafts(drafts) {
    const client = scope.getStore()?.client;
    if (!client) throw new Error('Course import requires a database transaction');
    const added = [];
    const unchanged = [];
    for (const draft of drafts) {
      const existing = await client.query('SELECT live_version FROM courses WHERE id = $1', [draft.id]);
      if (!existing.rowCount) {
        const hash = contentHash(draft);
        await client.query(
          'INSERT INTO courses (id, summary, live_version, pending_version) VALUES ($1, $2::jsonb, 1, NULL)',
          [draft.id, JSON.stringify(courseSummary(draft))],
        );
        await client.query(
          `INSERT INTO course_versions (course_id, version, status, body, content_hash, narration_flags)
           VALUES ($1, 1, 'live', $2::jsonb, $3, '[]'::jsonb)`,
          [draft.id, JSON.stringify(draft), hash],
        );
        added.push(draft.id);
        continue;
      }
      const live = await client.query(
        `SELECT version.content_hash FROM course_versions AS version
         JOIN courses AS course ON course.id = version.course_id AND course.live_version = version.version
         WHERE course.id = $1`,
        [draft.id],
      );
      if (live.rows[0]?.content_hash === contentHash(draft)) unchanged.push(draft.id);
      else throw new Error('Refusing to overwrite existing course ' + draft.id);
    }
    return { added, unchanged };
  }

  async function readAdminCourse(id) {
    if (!validAdminCourseId(id)) return null;
    if (courseLibrary === 'external' || await coursesExternal()) {
      const course = await readLiveCourse(id);
      if (!course || course.demo) return null;
      const pending = await readTimed(readPool,
        `SELECT pending_version, summary -> 'narrationAttention' AS attention FROM courses WHERE id = $1`,
        [id]);
      const row = pending.rows[0];
      return {
        ...course,
        pendingVersion: row?.pending_version == null ? null : Number(row.pending_version),
        narrationAttention: row?.attention === true,
      };
    }
    const course = adminCourseFromRow(await adminRead('admin_course', adminCourseSql, [id]));
    if (!course || course.demo) return null;
    return course;
  }

  // Matching lessons on every version of this course get the new file, including
  // archived versions and the versions orders are pinned to. A lesson whose
  // script or reading differs keeps its own recording.
  async function attachExternalNarration(course, files) {
    const tracks = (course.lessons || []).map((lesson, index) => ({
      script: lesson?.narrationScript ?? null,
      text: lesson?.text ?? null,
      file: files[index] || null,
    }));
    const { rowCount } = await withLocalStatementTimeout(pool, timeouts.narrationStatementMs, async client => {
      const found = await client.query(
        `SELECT course.live_version, version.body
         FROM courses AS course
         JOIN course_versions AS version ON version.course_id = course.id AND version.version = course.live_version
         WHERE course.id = $1
           AND course.summary -> 'published' = 'true'::jsonb
           AND course.summary -> 'reviewed' = 'true'::jsonb
           AND course.summary -> 'salesPaused' IS DISTINCT FROM 'true'::jsonb`,
        [course.id],
      );
      const live = found.rows[0];
      if (!live || JSON.stringify(live.body?.lessons || []) !== JSON.stringify(course.lessons || [])) return { rowCount: 0 };
      const versions = await client.query('SELECT version, body FROM course_versions WHERE course_id = $1', [course.id]);
      let wrote = 0;
      for (const row of versions.rows) {
        if (!Array.isArray(row.body?.lessons)) continue;
        let changed = false;
        const lessons = row.body.lessons.map(lesson => {
          const track = tracks.find(item => item.file && item.script === (lesson?.narrationScript ?? null) && item.text === (lesson?.text ?? null));
          if (!track) return lesson;
          changed = true;
          return { ...lesson, narration: { ...lesson.narration, googleFemale: track.file } };
        });
        if (!changed) continue;
        await client.query(
          `UPDATE course_versions SET body = jsonb_set(body, '{lessons}', $3::jsonb, false)
           WHERE course_id = $1 AND version = $2`,
          [course.id, row.version, JSON.stringify(lessons)],
        );
        wrote += 1;
      }
      return { rowCount: wrote > 0 ? 1 : 0 };
    });
    return rowCount === 1;
  }

  return {
    db, save, middleware, pool, readPool,
    coursesExternal,
    readLiveCourse,
    placeOrderCourse,
    bindOrderView,
    commitCourseRevisions,
    approveCourseRevision,
    saveCourseRecord,
    importCourseDrafts,
    readAdminCourse,
    async readAdminHome() {
      return adminHomeFromState(adminHomeStateFromRow(await adminRead('admin_home', adminHomeSql)));
    },
    async readAdminSupport() {
      return adminSupportFromState(adminSupportStateFromRow(await adminRead('admin_support', adminSupportSql)));
    },
    async readAdminReport(range) {
      return adminReportFromState(adminReportStateFromRow(await adminRead('admin_report', adminReportSql)), range);
    },
    async readAdminFeedback(courseId) {
      if (typeof courseId !== 'string') return null;
      const row = await adminRead('admin_feedback', adminFeedbackSql, [courseId]);
      return adminFeedbackFromState(adminFeedbackStateFromRow(row, courseId), courseId);
    },
    async readAdminRefund(orderId) {
      const row = await adminRead('admin_refund', adminRefundSql, [orderId]);
      return { present: row.present === true, refund: row.refund ?? null };
    },
    async readAdminEvidenceOwned(evidenceId) {
      const row = await adminRead('admin_evidence', adminEvidenceSql, [evidenceId]);
      return row.owned === true;
    },
    refundEvidenceSource,
    async readCatalog() {
      const result = await readPool.query(catalogReadQuery());
      return Object.fromEntries(result.rows.map(({ key, value }) => [key, value]));
    },
    readIdentity,
    readAccount,
    readOrdersForUser,
    readOrderForUser,
    readSupportForUser,
    tickOrder,
    purgeFailedEmails,
    logIdentityReadCounts: () => profileBackfillSettled ? emitIdentityReadCounts(readPool) : Promise.resolve(),
    logEffectiveTimeouts: () => Promise.all([
      probeEffectiveTimeouts(pool, 'courtordered'),
      probeEffectiveTimeouts(readPool, 'courtordered-read'),
    ]),
    createSession,
    getSession,
    deleteSession,
    deleteUserSessions,
    deleteLegacySession,
    readUserByEmail,
    readUserByGoogleSubject,
    enqueueEmail,
    enqueueDetachedEmail,
    peekDueEmail,
    claimEmail,
    failEmail,
    completeEmail,
    migrateEmailOutbox,
    upsertProfile,
    resolveUser,
    async readCourses(ids) {
      if (!ids.length) return [];
      await coursesExternal();
      // The read pool cancels at readStatementMs, just above the 8s identity
      // budget. This read's client budget is 12s, so the server limit has to
      // sit above that or a legitimate course load is cancelled first.
      const text = courseLibrary === 'external'
        ? `SELECT version.body AS value FROM course_versions AS version
          JOIN courses AS course ON course.id = version.course_id AND course.live_version = version.version
          WHERE course.id = ANY($1::text[])`
        : `SELECT course.value FROM ${table}
          CROSS JOIN LATERAL jsonb_each(snapshot -> 'courses') AS course
          WHERE id = 1 AND course.key = ANY($1::text[])`;
      const { rows } = await withLocalStatementTimeout(readPool, timeouts.readCourseStatementMs, client => client.query({
        text,
        values: [ids],
        query_timeout: 12000,
      }), true);
      return rows.map(row => row.value);
    },
    async attachGoogleNarration(course, files) {
      await coursesExternal();
      if (courseLibrary === 'external') return attachExternalNarration(course, files);
      const tracks = course.lessons.map((lesson, index) => ({
        script: lesson.narrationScript ?? null, lesson_text: lesson.text ?? null, file: files[index],
      }));
      const lessons = course.lessons.map((lesson, index) => ({
        ...lesson, narration: { ...lesson.narration, googleFemale: files[index] },
      }));
      const { rowCount } = await withLocalStatementTimeout(pool, timeouts.narrationStatementMs, client => client.query({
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
      }));
      // withLocalStatementTimeout commits before it returns.
      if (rowCount === 1) noteSnapshotWriteCommitted();
      return rowCount === 1;
    },
    readUnlocked: fn => withSnapshot(false, () => fn(scope.getStore().snapshot)),
    deferUntilCommit,
    respondAfterCommit,
    change: fn => withSnapshot(true, async () => { if (await fn(scope.getStore().snapshot) !== false) save(); }),
    async listCourseStateRules() {
      const result = await readPool.query(`SELECT course_id, state_code, status, reason, updated_at, updated_by
        FROM course_state_rules ORDER BY course_id, state_code`);
      return result.rows.map(ruleFromRow).filter(Boolean);
    },
    async saveCourseStateRule(rule) {
      const problem = courseStateRuleWriteError(rule);
      if (problem) throw new Error(problem);
      const courseId = typeof rule?.courseId === 'string' ? rule.courseId.trim() : '';
      const visible = scope.getStore()?.snapshot?.courses?.[courseId] || await readAdminCourse(courseId);
      const courseProblem = courseStateRuleCourseError(visible);
      if (courseProblem) throw new Error(courseProblem);
      const stored = normalizeStoredRule({ ...rule, updatedAt: new Date().toISOString() });
      if (!stored) throw new Error('Invalid course state rule');
      await pool.query(`INSERT INTO course_state_rules
        (course_id, state_code, status, reason, updated_by)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (course_id, state_code) DO UPDATE SET
          status = EXCLUDED.status,
          reason = EXCLUDED.reason,
          updated_by = EXCLUDED.updated_by,
          updated_at = now()`, [stored.courseId, stored.state, stored.status, stored.reason, stored.updatedBy]);
      return stored;
    },
    async deleteCourseStateRule(courseId, state) {
      const code = normalizeStateCode(state);
      if (!code || typeof courseId !== 'string') return;
      await pool.query('DELETE FROM course_state_rules WHERE course_id = $1 AND state_code = $2', [courseId, code]);
    },
    async saveCourtOrderProfile(userId, courtOrder) {
      if (typeof userId !== 'string' || !userId || !courtOrder?.state) return;
      await pool.query(courtOrderProfileUpdateSql, [userId, courtOrder.state, courtOrder.county || null]);
    },
    close: () => {
      if (failedEmailTimer) clearInterval(failedEmailTimer);
      return Promise.all([pool.end(), readPool.end()]);
    },
    ...postgresEvidenceApi(pool, readPool),
  };
}

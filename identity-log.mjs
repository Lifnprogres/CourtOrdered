import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

// Diagnostics for GET /api/me identity reads. Logging only: callers keep the same queries,
// timeouts, pools, and return values. Nothing here is allowed to contain identities.

export const slowRequestMs = 2000;
export const identityCountTimeout = '5s';
const fallbackWindowMs = 60_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const safeErrorCode = /^[0-9A-Z_]{1,40}$/;
const identitySteps = new Set([
  'user_sessions', 'snapshot_session', 'user_profiles', 'snapshot_user',
  'orders_jsonb', 'snapshot_load',
  'admin_home', 'admin_support', 'admin_report', 'admin_feedback', 'admin_refund', 'admin_evidence',
  'user_by_email', 'create_session', 'upsert_profile',
]);
const pools = new Set(['read', 'write']);
const timingStore = new AsyncLocalStorage();
const namedPools = new Map();
// Salt is the table name plus an env var name. The variable's value is never read.
const accountHashSalt = 'courtordered_state\0DATABASE_URL';

const driverCodes = new Map([
  ['timeout exceeded when trying to connect', 'POOL_CONNECT_TIMEOUT'],
  ['Connection terminated due to connection timeout', 'POOL_CONNECT_TIMEOUT'],
  ['Query read timeout', 'QUERY_READ_TIMEOUT'],
]);
const statementTimeoutMessage = 'canceling statement due to statement timeout';
const idleTransactionMessage = 'terminating connection due to idle-in-transaction timeout';

// 57014 is Postgres query_canceled. statement_timeout uses that SQLSTATE, and node-pg
// surfaces it as error.code. Name it the same way client read timeouts are named so
// API logs are not a raw SQLSTATE on a generic 500.
export function postgresTimeoutName(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const message = String(error?.message ?? '');
  if (code === '57014' || message === statementTimeoutMessage || message.startsWith(statementTimeoutMessage)) {
    return 'STATEMENT_TIMEOUT';
  }
  if (code === '25P03' || message === idleTransactionMessage || message.startsWith(idleTransactionMessage)) {
    return 'IDLE_IN_TRANSACTION_TIMEOUT';
  }
  return '';
}

function emptyFallback() {
  return { count: 0, foundCount: 0, missingCount: 0, lastLog: 0 };
}

const fallbackState = {
  snapshot_session: emptyFallback(),
  snapshot_user: emptyFallback(),
};

export function resetIdentityDiagnosticsForTests() {
  fallbackState.snapshot_session = emptyFallback();
  fallbackState.snapshot_user = emptyFallback();
  namedPools.clear();
}

export function hashAccountId(id) {
  if (typeof id !== 'string' || id.length < 1 || id.length > 80) return undefined;
  if (id.includes('@') || /[\s/\\]/.test(id)) return undefined;
  return crypto.createHash('sha256').update(accountHashSalt).update('\0').update(id).digest('hex').slice(0, 32);
}

export function registerPoolStats(name, pool) {
  if ((name !== 'read' && name !== 'write') || !pool) return;
  namedPools.set(name, pool);
}

export function poolStatsSnapshot(name) {
  const pool = namedPools.get(name);
  if (!pool) return undefined;
  const stats = {};
  for (const key of ['totalCount', 'idleCount', 'waitingCount']) {
    const value = pool[key];
    if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) return undefined;
    stats[key] = value;
  }
  return stats;
}

export function rememberAccountId(id) {
  const store = timingStore.getStore();
  if (!store || hashAccountId(id) === undefined) return;
  store.accountId = id;
}

export function noteBigRowWait(outcome) {
  const store = timingStore.getStore();
  if (!store || !outcome) return;
  const waitedMs = Number.isSafeInteger(outcome.waitedMs) && outcome.waitedMs > 0 ? outcome.waitedMs : 0;
  store.bigRowWaitMs = (store.bigRowWaitMs || 0) + waitedMs;
  if (outcome.waited === true || outcome.shared === true || waitedMs > 0) store.bigRowWait = true;
  if (outcome.shared === true) store.bigRowShared = true;
}

export function bigRowWaitSnapshot() {
  const store = timingStore.getStore();
  return {
    bigRowWait: store?.bigRowWait === true,
    bigRowWaitMs: Number.isSafeInteger(store?.bigRowWaitMs) ? store.bigRowWaitMs : 0,
    bigRowShared: store?.bigRowShared === true,
  };
}

function routeOf(req) {
  const raw = String(req?.originalUrl || req?.url || req?.path || '');
  const path = raw.split('?')[0].split('#')[0].replace(/[\u0000-\u001f\u007f]/g, '');
  return (path || 'unknown').slice(0, 180);
}

// Logged route names. Parametric paths keep the Express template (:id, :index, …).
// Anything that is not one of these is "unknown", so a raw id cannot reach the log.
export const routeLogTemplates = [
  '/api/order/:id/chirp/:voice/:segment',
  '/api/order/:id/audio/:voice',
  '/api/order/:id/case-number',
  '/api/order/:id/paypal-confirm',
  '/api/order/:id/feedback',
  '/api/order/:id/answer',
  '/api/order/:id/refund',
  '/api/order/:id/tick',
  '/api/order/:id',
  '/api/trial/chirp/:index/:voice/:segment',
  '/api/trial/audio/:index/googleFemale',
  '/api/trial/audio/:index/:voice',
  '/api/admin/refund/:id/evidence',
  '/api/admin/refund-evidence/:id',
  '/api/admin/support/:id/reply',
  '/api/admin/support/:id/resolve',
  '/api/support/:id/reply',
  '/api/verify/:id',
  '/api/admin/course/revise',
  '/api/admin/course/approve',
  '/api/admin/course/import',
  '/api/admin/course-feedback',
  '/api/admin/zelle-request-sent',
  '/api/admin/course',
  '/api/admin/confirm',
  '/api/admin/refund',
  '/api/admin/report',
  '/api/admin/support',
  '/api/admin',
  '/api/auth/google/callback',
  '/api/auth/google',
  '/api/auth/providers',
  '/api/password/forgot',
  '/api/password/reset',
  '/api/narration/voices',
  '/api/client-error',
  '/api/__test/error',
  '/api/catalog',
  '/api/health',
  '/api/orders',
  '/api/login',
  '/api/logout',
  '/api/register',
  '/api/support',
  '/api/webhook',
  '/api/buy',
  '/api/me',
];

const compiledRouteTemplates = routeLogTemplates.map(template => {
  const parts = template.split('/').filter(Boolean);
  return {
    template,
    parts,
    staticCount: parts.filter(part => !part.startsWith(':')).length,
  };
}).sort((a, b) => b.parts.length - a.parts.length || b.staticCount - a.staticCount);

function bareLogPath(value) {
  const raw = String(value ?? '');
  const path = raw.split('?')[0].split('#')[0].replace(/[\u0000-\u001f\u007f]/g, '');
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return '';
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

export function routeLogTemplate(value) {
  const path = bareLogPath(value);
  if (!path) return 'unknown';
  const parts = path.split('/').filter(Boolean);
  for (const route of compiledRouteTemplates) {
    if (route.parts.length !== parts.length) continue;
    let matched = true;
    for (let index = 0; index < parts.length; index += 1) {
      const expected = route.parts[index];
      if (expected.startsWith(':')) {
        if (!parts[index]) matched = false;
      } else if (expected !== parts[index]) {
        matched = false;
      }
      if (!matched) break;
    }
    if (matched) return route.template;
  }
  return 'unknown';
}

export function heavyDiagnosticsRoute(route) {
  return route === '/api/me'
    || route === '/api/login'
    || route === '/api/orders'
    || route.startsWith('/api/orders/')
    || route === '/api/admin'
    || route.startsWith('/api/admin/');
}

export function timedApiRoute(route) {
  return heavyDiagnosticsRoute(route)
    || route === '/api/auth'
    || route.startsWith('/api/auth/')
    || route.startsWith('/api/order');
}

export function sanitizeIdentityStep(step) {
  if (!step || !identitySteps.has(step.step) || !pools.has(step.pool)) return null;
  if (!Number.isSafeInteger(step.elapsedMs) || step.elapsedMs < 0) return null;
  if (!Number.isSafeInteger(step.timeoutMs) || step.timeoutMs < 0) return null;
  const clean = {
    step: step.step,
    pool: step.pool,
    elapsedMs: step.elapsedMs,
    timeoutMs: step.timeoutMs,
    fallback: step.fallback === true,
  };
  if (typeof step.found === 'boolean') clean.found = step.found;
  if (step.bigRowWait === true && Number.isSafeInteger(step.bigRowWaitMs) && step.bigRowWaitMs >= 0) {
    clean.bigRowWait = true;
    clean.bigRowWaitMs = step.bigRowWaitMs;
  }
  return clean;
}

export function rememberIdentityStep(step) {
  const clean = sanitizeIdentityStep(step);
  const store = timingStore.getStore();
  if (!clean || !store) return;
  store.steps.push(clean);
}

export function currentIdentitySteps() {
  const steps = timingStore.getStore()?.steps;
  return steps ? steps.map(step => ({ ...step })) : null;
}

export function runWithIdentityTiming(fn) {
  return timingStore.run({ steps: [] }, fn);
}

export function stampIdentityError(error, info) {
  const clean = sanitizeIdentityStep(info);
  if (!error || typeof error !== 'object' || !clean) return;
  delete clean.found;
  try {
    Object.defineProperty(error, 'identityRead', { value: clean, enumerable: false, configurable: true });
  } catch {
    error.identityRead = clean;
  }
}

export function identityFailureFields(error) {
  const clean = sanitizeIdentityStep(error?.identityRead);
  return clean || {};
}

// found true: identityReadSql returned a row (active snapshot session with an email).
// found false: the fallback ran and the snapshot had no usable session (stale or unknown cookie).
export function noteSnapshotFallback(step, found, now = Date.now()) {
  const state = fallbackState[step];
  if (!state || typeof found !== 'boolean') return;
  state.count += 1;
  if (found) state.foundCount += 1;
  else state.missingCount += 1;
  if (now - state.lastLog < fallbackWindowMs) return;
  state.lastLog = now;
  console.warn('Identity snapshot fallback', {
    step,
    count: state.count,
    pool: 'read',
    foundCount: state.foundCount,
    missingCount: state.missingCount,
  });
}

function requestRefId(res) {
  const current = res?.locals?.refId;
  if (typeof current === 'string' && uuidPattern.test(current)) return current;
  return crypto.randomUUID();
}

function slowestStep(steps) {
  return steps.reduce((best, step) => (!best || step.elapsedMs > best.elapsedMs ? step : best), null);
}

export function heavyFailureFields(route, error) {
  return heavyDiagnosticFields(route, timingStore.getStore() || {}, error);
}

export function heavyDiagnosticFields(route, timing = {}, error) {
  if (!heavyDiagnosticsRoute(route)) return {};
  const identity = sanitizeIdentityStep(error?.identityRead);
  const steps = (timing.steps || []).map(step => sanitizeIdentityStep(step)).filter(Boolean);
  const wait = {
    bigRowWait: identity?.bigRowWait === true || timing.bigRowWait === true,
    bigRowWaitMs: identity?.bigRowWaitMs ?? (Number.isSafeInteger(timing.bigRowWaitMs) ? timing.bigRowWaitMs : 0),
  };
  if (!Number.isSafeInteger(wait.bigRowWaitMs) || wait.bigRowWaitMs < 0) wait.bigRowWaitMs = 0;
  const chosen = identity || slowestStep(steps);
  const fields = { ...wait };
  if (timing.bigRowShared === true) fields.bigRowShared = true;
  if (chosen?.step && !identity) {
    fields.step = chosen.step;
    fields.timeoutMs = chosen.timeoutMs;
  }
  const poolName = identity?.pool || chosen?.pool;
  if (poolName) {
    const stats = poolStatsSnapshot(poolName);
    if (stats) fields.poolStats = stats;
  }
  const accountHash = hashAccountId(timing.accountId);
  if (accountHash) fields.accountHash = accountHash;
  return fields;
}

export function approxJsonBytes(value) {
  const seen = new WeakSet();
  let bytes = 0;
  const stack = [value];
  let nodes = 0;
  while (stack.length && nodes < 2_000_000) {
    const current = stack.pop();
    nodes += 1;
    if (current === null) {
      bytes += 4;
      continue;
    }
    if (current === undefined) continue;
    const type = typeof current;
    if (type === 'string') {
      bytes += Buffer.byteLength(current) + 2;
      continue;
    }
    if (type === 'number') {
      bytes += Number.isFinite(current) ? String(current).length : 4;
      continue;
    }
    if (type === 'boolean') {
      bytes += current ? 4 : 5;
      continue;
    }
    if (type !== 'object') continue;
    if (seen.has(current)) continue;
    seen.add(current);
    if (Buffer.isBuffer(current)) {
      bytes += current.length;
      continue;
    }
    if (Array.isArray(current)) {
      bytes += 2 + Math.max(0, current.length - 1);
      for (let index = current.length - 1; index >= 0; index -= 1) {
        stack.push(current[index] === undefined ? null : current[index]);
      }
      continue;
    }
    const keys = Object.keys(current).filter(key => current[key] !== undefined);
    bytes += 2 + Math.max(0, keys.length - 1);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      bytes += Buffer.byteLength(keys[index]) + 3;
      stack.push(current[keys[index]]);
    }
  }
  return Number.isSafeInteger(bytes) && bytes >= 0 && nodes < 2_000_000 ? bytes : undefined;
}

function cleanLogCode(code) {
  return typeof code === 'string' && safeErrorCode.test(code) ? code : undefined;
}

export function logSnapshotWrite({
  elapsedMs,
  payloadBytes,
  failed = false,
  code,
  log = console,
} = {}) {
  const fields = {
    step: 'snapshot_write',
    pool: 'write',
    elapsedMs: Math.max(0, Math.round(Number(elapsedMs) || 0)),
  };
  if (Number.isSafeInteger(payloadBytes) && payloadBytes >= 0) fields.payloadBytes = payloadBytes;
  const stats = poolStatsSnapshot('write');
  if (stats) fields.poolStats = stats;
  if (failed) {
    const cleanCode = cleanLogCode(code);
    if (cleanCode) fields.code = cleanCode;
    log.error('Snapshot write failed', fields);
    return;
  }
  if (fields.elapsedMs >= slowRequestMs) log.warn('Snapshot write slow', fields);
}

export function logProfileBackfill({
  elapsedMs,
  failed = false,
  code,
  log = console,
} = {}) {
  const fields = {
    step: 'profile_backfill',
    pool: 'write',
    elapsedMs: Math.max(0, Math.round(Number(elapsedMs) || 0)),
  };
  const stats = poolStatsSnapshot('write');
  if (stats) fields.poolStats = stats;
  if (failed) {
    const cleanCode = cleanLogCode(code);
    if (cleanCode) fields.code = cleanCode;
    log.error('Profile backfill failed', fields);
    return;
  }
  log.log('Profile backfill', fields);
}

export function createApiDurationObserver({
  now = () => performance.now(),
  threshold = slowRequestMs,
  log = (message, fields) => console.warn(message, fields),
} = {}) {
  return function observeApiDuration(req, res, next) {
    const rawRoute = routeOf(req);
    if (!timedApiRoute(rawRoute)) return next();
    const route = routeLogTemplate(rawRoute);
    const started = now();
    const timing = { steps: [] };
    res.on('finish', () => {
      const elapsedMs = Math.max(0, Math.round(now() - started));
      if (elapsedMs < threshold) return;
      const fields = {
        method: String(req.method || 'UNKNOWN').slice(0, 16),
        route,
        status: Number.isInteger(res.statusCode) ? res.statusCode : 0,
        elapsedMs,
        refId: requestRefId(res),
      };
      if (route === '/api/me') {
        fields.steps = timing.steps.map(step => ({ ...step }));
        fields.fallback = {
          snapshot_session: timing.steps.some(step => step.step === 'snapshot_session'),
          snapshot_user: timing.steps.some(step => step.step === 'snapshot_user'),
        };
      } else if (heavyDiagnosticsRoute(route) && timing.steps.length) {
        fields.steps = timing.steps.map(step => ({ ...step }));
      }
      if (heavyDiagnosticsRoute(route)) Object.assign(fields, heavyDiagnosticFields(route, timing));
      log('API request slow', fields);
    });
    return timingStore.run(timing, () => next());
  };
}

export const observeApiDuration = createApiDurationObserver();

// One read-only statement. Non-numeric snapshot expires values are skipped so a bad
// expires cannot abort the count. Counts only: session tokens and user ids are compared
// inside NOT EXISTS and are not selected.
export const identityCountSql = `SELECT
  (SELECT count(*)::bigint FROM user_sessions) AS user_sessions,
  (SELECT count(*)::bigint FROM user_sessions
    WHERE expires_at > (extract(epoch FROM now()) * 1000)) AS active_user_sessions,
  (SELECT count(*)::bigint FROM user_profiles) AS user_profiles,
  (SELECT count(*)::bigint
    FROM courtordered_state AS state
    CROSS JOIN LATERAL jsonb_object_keys(state.snapshot -> 'users') AS snapshot_user_id
    WHERE state.id = 1) AS snapshot_users,
  (SELECT count(*)::bigint
    FROM courtordered_state AS state
    CROSS JOIN LATERAL jsonb_each(state.snapshot -> 'sessions') AS session
    WHERE state.id = 1
      AND CASE
        WHEN coalesce(session.value ->> 'expires', '') ~ '^[0-9]+([.][0-9]+)?$'
         AND length(session.value ->> 'expires') <= 20
        THEN (session.value ->> 'expires')::numeric > (extract(epoch FROM now()) * 1000)
        ELSE false
      END
      AND NOT EXISTS (
        SELECT 1 FROM user_sessions AS known WHERE known.token = session.key
      )) AS legacy_snapshot_sessions,
  (SELECT count(*)::bigint
    FROM courtordered_state AS state
    CROSS JOIN LATERAL jsonb_object_keys(state.snapshot -> 'users') AS snapshot_user_id
    WHERE state.id = 1
      AND NOT EXISTS (
        SELECT 1 FROM user_profiles AS profile WHERE profile.user_id = snapshot_user_id
      )) AS users_missing_profile`;

const countFields = [
  ['legacy_snapshot_sessions', 'legacySnapshotSessions'],
  ['users_missing_profile', 'usersMissingProfile'],
  ['user_sessions', 'userSessions'],
  ['active_user_sessions', 'activeUserSessions'],
  ['user_profiles', 'userProfiles'],
  ['snapshot_users', 'snapshotUsers'],
];

function countInteger(value) {
  if (typeof value === 'bigint') {
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(value);
  }
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

export function identityCountsFromRow(row) {
  if (!row || typeof row !== 'object') return null;
  const counts = {};
  for (const [column, name] of countFields) {
    const value = countInteger(row[column]);
    if (value === null) return null;
    counts[name] = value;
  }
  return counts;
}

export function countErrorCode(error) {
  const named = postgresTimeoutName(error);
  if (named) return named;
  const code = error?.code;
  if (typeof code === 'string' && safeErrorCode.test(code)) return code;
  const message = String(error?.message ?? '');
  for (const [text, mapped] of driverCodes) {
    if (message === text || message.startsWith(text)) return mapped;
  }
  return 'unknown';
}

export async function logIdentityReadCounts(readPool) {
  if (!readPool || typeof readPool.connect !== 'function') return;
  let client;
  try {
    client = await readPool.connect();
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '${identityCountTimeout}'`);
    const result = await client.query({ text: identityCountSql, query_timeout: 6000 });
    const counts = identityCountsFromRow(result?.rows?.[0]);
    await client.query('COMMIT');
    if (!counts) {
      console.error('Identity read counts failed', { code: 'INVALID_COUNT' });
      return;
    }
    console.log('Identity read counts', counts);
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Identity read counts failed', { code: countErrorCode(error) });
  } finally {
    client?.release?.();
  }
}

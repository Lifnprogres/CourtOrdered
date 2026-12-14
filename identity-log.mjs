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
const identitySteps = new Set(['user_sessions', 'snapshot_session', 'user_profiles', 'snapshot_user']);
const pools = new Set(['read', 'write']);
const timingStore = new AsyncLocalStorage();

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

export function timedApiRoute(route) {
  return route === '/api/me'
    || route === '/api/login'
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
      if (rawRoute === '/api/me') {
        fields.steps = timing.steps.map(step => ({ ...step }));
        fields.fallback = {
          snapshot_session: timing.steps.some(step => step.step === 'snapshot_session'),
          snapshot_user: timing.steps.some(step => step.step === 'snapshot_user'),
        };
      }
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

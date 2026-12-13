import { sanitizeRoute } from './client-error.mjs';
import { maintenanceEnabled } from './src/runtime-flags.mjs';

const safeCode = /^[A-Za-z0-9_.:-]{1,40}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function errorAlertsEnabled(env = process.env) {
  if (maintenanceEnabled(env)) return false;
  if (env.NODE_ENV === 'test') return false;
  const flag = String(env.ERROR_ALERTS_ENABLED ?? '').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') return false;
  if (flag === 'true' || flag === '1') return true;
  return env.NODE_ENV === 'production';
}

export function alertRoute(value) {
  return sanitizeRoute(value) || '/';
}

export function alertCode(value) {
  const code = String(value ?? '').trim();
  return safeCode.test(code) ? code : 'Error';
}

export function buildErrorAlert({ source, code, route, refId, timestamp, suppressed = 0 }) {
  const lines = [
    'Source: ' + (source === 'client' ? 'client' : 'server'),
    'Code: ' + alertCode(code),
    'Route: ' + alertRoute(route),
    'Reference ID: ' + (uuidPattern.test(String(refId || '')) ? String(refId).toLowerCase() : 'unavailable'),
    'Time: ' + (Number.isNaN(Date.parse(timestamp)) ? new Date().toISOString() : new Date(timestamp).toISOString()),
  ];
  if (suppressed > 0) lines.push(suppressed + ' similar errors suppressed');
  return {
    subject: 'CourtOrdered.me error ' + alertCode(code),
    text: lines.join('\n'),
    html: lines.map(line => '<p>' + escapeHtml(line) + '</p>').join(''),
  };
}

let deliver = () => {};

export function setErrorAlerter(alerter) {
  deliver = alerter && typeof alerter.notify === 'function' ? report => alerter.notify(report) : () => {};
}

export function reportServerError(report) {
  try {
    deliver({ ...report, source: 'server' });
  } catch {
    /* Alerting must not change the HTTP response. */
  }
}

export function createErrorAlerter({
  send,
  now = () => Date.now(),
  enabled = () => true,
  windowMs = 15 * 60 * 1000,
  hourMs = 60 * 60 * 1000,
  globalCap = 20,
  maxKeys = 500,
} = {}) {
  const buckets = new Map();
  const sentAt = [];
  let loggedSkip = false;

  function sweep(time) {
    for (const [key, bucket] of buckets) {
      if (bucket.suppressed === 0 && time - bucket.lastSentAt >= windowMs) buckets.delete(key);
    }
    while (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value);
    while (sentAt.length && time - sentAt[0] >= hourMs) sentAt.shift();
  }

  function logSkip() {
    if (loggedSkip) return;
    loggedSkip = true;
    console.error('Error alert skipped');
  }

  function notify(report) {
    try {
      if (!enabled() || typeof send !== 'function') return;
      const time = now();
      sweep(time);
      const source = report?.source === 'client' ? 'client' : 'server';
      const code = alertCode(report?.code);
      const route = alertRoute(report?.route);
      const key = source + '\n' + code + '\n' + route;
      const bucket = buckets.get(key);
      if (bucket && time - bucket.lastSentAt < windowMs) {
        bucket.suppressed += 1;
        return;
      }
      if (sentAt.length >= globalCap) {
        const current = bucket || { lastSentAt: 0, suppressed: 0 };
        current.suppressed += 1;
        buckets.set(key, current);
        return;
      }
      const suppressed = bucket?.suppressed || 0;
      buckets.set(key, { lastSentAt: time, suppressed: 0 });
      sentAt.push(time);
      const message = buildErrorAlert({
        source,
        code,
        route,
        refId: report?.refId,
        timestamp: report?.timestamp,
        suppressed,
      });
      try {
        Promise.resolve(send(message)).catch(logSkip);
      } catch {
        logSkip();
      }
    } catch {
      logSkip();
    }
  }

  return { notify, size: () => buckets.size };
}

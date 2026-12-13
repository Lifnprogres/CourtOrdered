import { sanitizeRoute } from './client-error.mjs';
import { maintenanceEnabled } from './src/runtime-flags.mjs';

const safeCode = /^[A-Za-z0-9_.:-]{1,40}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clientCodes = new Set(['CLIENT_RENDER']);
export const alertRecipientWarning = 'Error alert recipients are not all valid';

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

export function clientAlertCode(value) {
  const code = String(value ?? '').trim();
  return clientCodes.has(code) ? code : 'CLIENT_OTHER';
}

export function parseAlertRecipients(value, onInvalid = () => {}) {
  const raw = value === undefined || value === null ? 'support@courtordered.me' : String(value);
  const valid = [];
  let invalid = 0;
  for (const part of raw.split(',')) {
    const address = part.trim();
    if (!address) continue;
    if (emailPattern.test(address) && address.length <= 254) valid.push(address);
    else invalid += 1;
  }
  const unique = [...new Set(valid)];
  const limited = unique.slice(0, 5);
  if (invalid > 0 || unique.length === 0 || unique.length > limited.length) onInvalid();
  return limited;
}

export function alertsConfigured(env = process.env) {
  if (!errorAlertsEnabled(env)) return false;
  if (env.ENABLE_EMAIL !== 'true') return false;
  if (!String(env.RESEND_API_KEY || '').trim()) return false;
  if (!String(env.EMAIL_FROM || '').trim()) return false;
  return parseAlertRecipients(env.ERROR_ALERT_TO).length > 0;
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
  clientCap = 3,
  maxKeys = 500,
} = {}) {
  const buckets = new Map();
  const carried = new Map();
  const serverSentAt = [];
  const clientSentAt = [];
  let loggedSkip = false;
  const maxSuppressed = 1000000;

  function remember(key, count) {
    const amount = Math.max(0, Math.min(maxSuppressed, Number(count) || 0));
    if (!amount) return;
    const total = Math.min(maxSuppressed, (carried.get(key) || 0) + amount);
    if (carried.has(key)) carried.delete(key);
    carried.set(key, total);
    while (carried.size > maxKeys) {
      const oldest = carried.keys().next().value;
      const dropped = carried.get(oldest) || 0;
      carried.delete(oldest);
      if (dropped > 0) console.error('Error alert suppressed count dropped', dropped);
    }
  }

  function sweep(time, keepKey) {
    for (const [key, bucket] of buckets) {
      if (key !== keepKey && time - bucket.lastSentAt >= windowMs) {
        if (bucket.suppressed > 0) remember(key, bucket.suppressed);
        buckets.delete(key);
      }
    }
    while (serverSentAt.length && time - serverSentAt[0] >= hourMs) serverSentAt.shift();
    while (clientSentAt.length && time - clientSentAt[0] >= hourMs) clientSentAt.shift();
  }

  function logSkip() {
    if (loggedSkip) return;
    loggedSkip = true;
    console.error('Error alert skipped');
  }

  function notify(report) {
    try {
      if (!enabled() || typeof send !== 'function') return { alerted: false };
      const time = now();
      const source = report?.source === 'client' ? 'client' : 'server';
      const code = source === 'client' ? clientAlertCode(report?.code) : alertCode(report?.code);
      const route = alertRoute(report?.route);
      const key = source === 'client' ? 'client\n' + code : 'server\n' + code + '\n' + route;
      sweep(time, key);
      const stamps = source === 'client' ? clientSentAt : serverSentAt;
      const cap = source === 'client' ? clientCap : globalCap;
      const bucket = buckets.get(key);
      if (bucket && time - bucket.lastSentAt < windowMs) {
        bucket.suppressed += 1;
        return { alerted: bucket.sent === true };
      }
      if (!bucket && buckets.size >= maxKeys) return { alerted: false };
      if (stamps.length >= cap) {
        const current = bucket || { lastSentAt: time, suppressed: 0, sent: false };
        current.suppressed += 1;
        current.lastSentAt = time;
        current.sent = false;
        buckets.set(key, current);
        return { alerted: false };
      }
      const suppressed = Math.min(maxSuppressed, (bucket?.suppressed || 0) + (carried.get(key) || 0));
      carried.delete(key);
      buckets.set(key, { lastSentAt: time, suppressed: 0, sent: true });
      stamps.push(time);
      const message = buildErrorAlert({
        source,
        code,
        route,
        refId: report?.refId,
        timestamp: report?.timestamp,
        suppressed,
      });
      try {
        const result = send(message);
        if (result === false) {
          stamps.pop();
          buckets.set(key, { lastSentAt: time, suppressed, sent: false });
          return { alerted: false };
        }
        Promise.resolve(result).catch(logSkip);
      } catch {
        stamps.pop();
        buckets.set(key, { lastSentAt: time, suppressed, sent: false });
        logSkip();
        return { alerted: false };
      }
      return { alerted: true };
    } catch {
      logSkip();
      return { alerted: false };
    }
  }

  return { notify, size: () => buckets.size };
}

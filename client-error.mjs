import { clientAddress } from './src/client-address.mjs';

const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const codePattern = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;

function tokenSegment(segment) {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return true;
  if (/^[0-9a-f]{24,}$/i.test(segment)) return true;
  if (/^[A-Za-z0-9_]{24,}$/.test(segment)) return true;
  return segment.length >= 24 && /[0-9]/.test(segment) && /^[A-Za-z0-9_-]+$/.test(segment);
}

export function sanitizeRoute(value) {
  if (typeof value !== 'string') return '';
  const withoutFragment = value.split('#')[0].split('?')[0];
  let route = withoutFragment.replace(/[\u0000-\u001f\u007f]/g, '');
  try {
    route = decodeURIComponent(route);
  } catch {
    return '';
  }
  route = route.split('#')[0].split('?')[0].replace(/[\u0000-\u001f\u007f]/g, '');
  if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) return '';
  if (route.includes('@') || /%40/i.test(route)) return '';
  route = route.split('/').map(segment => tokenSegment(segment) ? ':id' : segment).join('/');
  return route.slice(0, 180);
}

export function sanitizeClientReport(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const locale = typeof body.locale === 'string' ? body.locale.trim().toLowerCase() : '';
  const refId = typeof body.refId === 'string' ? body.refId.trim().toLowerCase() : '';
  const route = sanitizeRoute(body.route);
  if (!codePattern.test(code) || (locale !== 'en' && locale !== 'es') || !uuidPattern.test(refId) || !route) return null;
  return { code, route, locale, refId };
}

export function sanitizeUserAgent(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(emailPattern, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

export function createClientErrorLimiter({ limit = 10, windowMs = 10 * 60 * 1000, maxKeys = 2000, now = Date.now } = {}) {
  const buckets = new Map();

  function sweep(time) {
    for (const [key, bucket] of buckets) {
      if (time - bucket.start >= windowMs) buckets.delete(key);
    }
    while (buckets.size > maxKeys) buckets.delete(buckets.keys().next().value);
  }

  return {
    check(ip, time = now()) {
      const key = String(ip || 'unknown').slice(0, 80);
      if (buckets.size >= maxKeys || buckets.size > 0 && buckets.size % 25 === 0) sweep(time);
      let bucket = buckets.get(key);
      if (!bucket || time - bucket.start >= windowMs) {
        if (buckets.size >= maxKeys) sweep(time);
        if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);
        bucket = { start: time, count: 0 };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      if (bucket.count > limit) {
        return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.start + windowMs - time) / 1000)) };
      }
      return { ok: true };
    },
    size() {
      return buckets.size;
    },
  };
}

export function createClientErrorHandler({
  limiter = createClientErrorLimiter(),
  log = record => console.error(JSON.stringify(record)),
  address = clientAddress,
  now = () => new Date().toISOString(),
  onAccepted,
} = {}) {
  return function clientError(req, res) {
    const decision = limiter.check(address(req));
    res.set('Cache-Control', 'no-store');
    if (!decision.ok) {
      res.set('Retry-After', String(decision.retryAfter));
      return res.status(429).json({ error: 'Too many error reports' });
    }
    const report = sanitizeClientReport(req.body);
    if (!report) return res.status(400).json({ error: 'Invalid request body' });
    const timestamp = now();
    log({
      refId: report.refId,
      code: report.code,
      route: report.route,
      locale: report.locale,
      timestamp,
      userAgent: sanitizeUserAgent(req.headers?.['user-agent']),
    });
    let alerted = false;
    try {
      const result = onAccepted?.({ ...report, timestamp });
      alerted = result?.alerted === true;
    } catch {
      alerted = false;
    }
    return res.status(202).json({ ok: true, refId: report.refId, alerted });
  };
}

import crypto from 'node:crypto';
import { requestLogPath } from './api-error.mjs';
import { postgresTimeoutName } from './identity-log.mjs';
import { alertsConfigured, reportServerError } from './error-alert.mjs';
import { localeFromPath } from './src/site-routes.mjs';
import { renderStatusPage } from './src/status-pages.mjs';
import { testHooksEnabled } from './src/runtime-flags.mjs';

const safeCode = /^[A-Za-z0-9_.:-]{1,40}$/;
const safeName = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;

export function publicErrorName(error) {
  const name = error?.name;
  return typeof name === 'string' && safeName.test(name) ? name : 'Error';
}

export function publicErrorCode(error) {
  const named = postgresTimeoutName(error);
  if (named) return named;
  const code = error?.code;
  if (typeof code === 'string' && safeCode.test(code)) return code;
  return publicErrorName(error);
}

export function wantsJson(req) {
  const path = requestLogPath(req);
  if (path === '/api' || path.startsWith('/api/')) return true;
  const accept = String(req?.headers?.accept || '');
  return /\bapplication\/json\b/.test(accept) && !/\btext\/html\b/.test(accept);
}

export function httpErrorStatus(error) {
  const status = Number(error?.status ?? error?.statusCode);
  const named = postgresTimeoutName(error);
  if (named && (!Number.isInteger(status) || status === 500)) return 503;
  if (Number.isInteger(status) && status >= 500 && status <= 599) return status;
  return 500;
}

export function serverErrorRecord(error, req, refId = crypto.randomUUID()) {
  return {
    refId,
    status: httpErrorStatus(error),
    code: publicErrorCode(error),
    route: requestLogPath(req),
    method: String(req?.method || 'GET').slice(0, 16),
    timestamp: new Date().toISOString(),
    name: publicErrorName(error),
  };
}

export function handleServerError(error, req, res, next) {
  if (res.headersSent) return next(error);
  const given = Number(error?.status ?? error?.statusCode);
  res.set('Cache-Control', 'no-store');
  if (Number.isInteger(given) && given >= 400 && given < 500) {
    if (wantsJson(req)) return res.status(given).json({ error: 'Invalid request' });
    const locale = localeFromPath(req.path);
    return res.status(given).type('html').send(withAlertFlag(renderStatusPage({
      kind: given === 404 ? 'not-found' : 'rejected',
      locale,
      path: requestLogPath(req),
      alerts: alertsConfigured(),
    }), alertsConfigured()));
  }
  const record = serverErrorRecord(error, req);
  console.error(JSON.stringify(record));
  reportServerError({
    code: record.code,
    route: record.route,
    refId: record.refId,
    timestamp: record.timestamp,
  });
  if (wantsJson(req)) return res.status(record.status).json({ error: 'Something went wrong', refId: record.refId });
  return res.status(record.status).type('html').send(withAlertFlag(renderStatusPage({
    kind: 'oops',
    locale: localeFromPath(req.path),
    refId: record.refId,
    path: record.route,
    alerts: alertsConfigured(),
  }), alertsConfigured()));
}

export function withAlertFlag(html, enabled) {
  const meta = '<meta name="co-error-alerts" content="' + (enabled ? 'on' : 'off') + '">';
  const source = String(html).replace(/<meta\b[^>]*name=["']co-error-alerts["'][^>]*>/gi, '');
  if (/<\/head>/i.test(source)) return source.replace(/<\/head>/i, () => meta + '</head>');
  return source + meta;
}

export function withTestHooks(html, env = process.env) {
  if (!testHooksEnabled(env)) return html;
  const meta = '<meta name="co-test-hooks" content="enabled">';
  if (String(html).includes('name="co-test-hooks"')) return html;
  if (String(html).includes('</head>')) return String(html).replace('</head>', () => meta + '</head>');
  return html;
}

export function testServerError() {
  const error = new Error('relation "users" password=super-secret-value ada@example.com');
  error.name = 'QueryFailedError';
  error.code = '42601';
  error.status = 500;
  error.stack = 'Error: password=super-secret-value\n    at secret (/srv/server.mjs:1:1)';
  return error;
}

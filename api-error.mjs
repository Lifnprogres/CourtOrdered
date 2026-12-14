import crypto from 'node:crypto';
import { reportServerError } from './error-alert.mjs';
import { heavyFailureFields, identityFailureFields, postgresTimeoutName, routeLogTemplate } from './identity-log.mjs';

const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const connectionUrl = /\b[a-z][a-z0-9+.-]*:\/\/[^\s]+/gi;
const authorizationBasic = /\bAuthorization\s*:\s*Basic\s+\S+/gi;
const basicCredential = /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi;
const bearerPattern = /Bearer\s+[A-Za-z0-9\-._~+/=]+/gi;
const secretAssignment = /\b(token|secret|password|passwd|authorization|cookie|api[_-]?key|reset)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|Basic\s+\S+|\S+)/gi;
const querySecret = /([?&](?:token|code|reset|password|secret|email)=)[^&\s]+/gi;
const bindValue = /\$\d+\s*=\s*(?:'[^']*'|"[^"]*"|\S+)/g;
const longToken = /\b[A-Za-z0-9_-]{32,}\b/g;
const sqlStatePattern = /^[0-9A-Z]{5}$/;
const driverCodes = new Map([
  ['timeout exceeded when trying to connect', 'POOL_CONNECT_TIMEOUT'],
  ['Connection terminated due to connection timeout', 'POOL_CONNECT_TIMEOUT'],
  ['Query read timeout', 'QUERY_READ_TIMEOUT'],
]);

export function requestLogPath(req) {
  const raw = String(req?.originalUrl || req?.url || req?.path || '');
  const path = raw.split('?')[0].split('#')[0].replace(/[\u0000-\u001f\u007f]/g, '');
  return (path || 'unknown').slice(0, 180);
}

export function sanitizeErrorMessage(message) {
  return String(message ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+at\s+\S+(?:\s+\([^)]*\))?/g, ' ')
    .replace(connectionUrl, '[redacted-url]')
    .replace(authorizationBasic, 'Authorization: Basic [redacted]')
    .replace(basicCredential, 'Basic [redacted]')
    .replace(emailPattern, '[redacted-email]')
    .replace(bearerPattern, 'Bearer [redacted]')
    .replace(querySecret, '$1[redacted]')
    .replace(secretAssignment, '$1=[redacted]')
    .replace(bindValue, '[redacted-bind]')
    .replace(longToken, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

export function apiErrorLogFields(error, req) {
  const path = routeLogTemplate(requestLogPath(req));
  const rawMessage = String(error?.message ?? '');
  const driverCode = driverCodes.get(rawMessage) || [...driverCodes.entries()]
    .find(([text]) => rawMessage.startsWith(text))?.[1];
  const code = postgresTimeoutName(error) || (error?.code ?? driverCode);
  const fields = {
    method: req?.method || 'UNKNOWN',
    route: path,
    path,
    name: typeof error?.name === 'string' && error.name ? error.name.slice(0, 80) : 'Error',
    message: sanitizeErrorMessage(rawMessage),
  };
  if (code !== undefined && code !== null && code !== '') fields.code = String(code).slice(0, 40);
  const sqlState = [error?.sqlState, error?.code].find(value => typeof value === 'string' && sqlStatePattern.test(value));
  if (sqlState && sqlState !== fields.code) fields.sqlState = sqlState;
  if (sqlState) fields.pgCode = sqlState;
  const status = Number(error?.status ?? error?.statusCode);
  if (Number.isInteger(status)) fields.status = status;
  return fields;
}

export function handleApiError(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = Number(error?.status ?? error?.statusCode);
  if (status === 400 || status === 413) return res.status(status).json({ error: 'Invalid request body' });
  const refId = crypto.randomUUID();
  if (res.locals) res.locals.refId = refId;
  const route = routeLogTemplate(requestLogPath(req));
  const fields = {
    ...apiErrorLogFields(error, req),
    ...heavyFailureFields(route, error),
    ...identityFailureFields(error),
    refId,
  };
  console.error('API request failed', fields);
  reportServerError({
    code: fields.code || fields.name,
    route: fields.route,
    refId,
    timestamp: new Date().toISOString(),
  });
  return res.status(503).json({ error: 'Service temporarily unavailable', refId });
}

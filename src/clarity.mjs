import { normalizePath, staticRoute, topicRequest } from './site-routes.mjs';

export const CLARITY_CSP_HOSTS = Object.freeze([
  'https://www.clarity.ms',
  'https://*.clarity.ms',
  'https://c.bing.com',
]);

export const CLARITY_CONSENT_KEY = 'courtordered-clarity-consent';

const ALLOWED_STATIC_IDS = new Set([
  'home',
  'courses',
  'guides',
  'faq',
  'about',
  'partners',
  'refunds',
  'privacy',
  'terms',
  'accessibility',
]);

const SENSITIVE_QUERY_KEYS = new Set([
  'order',
  'checkout',
  'library',
  'google',
  'trial',
  'token',
  'verify',
  'course',
  'method',
  'email',
  'password',
  'code',
  'state',
  'session',
  'reset',
  'signin',
  'app',
  'payerid',
  'payment',
]);

const SENSITIVE_HASH = /(?:^|[?#&])(?:token|email|password|order|checkout|session|auth|reset)=/i;
const PRIVATE_HASH = /^(signin|checkout|trial|library|admin|lesson|account|app)(?:$|[=/?&])/i;

function runtimeEnv(env) {
  if (env && typeof env === 'object') return env;
  return typeof process !== 'undefined' && process.env ? process.env : {};
}

export function clarityProjectId(env) {
  const id = String(runtimeEnv(env).CLARITY_PROJECT_ID ?? '').trim();
  return /^[A-Za-z0-9]+$/.test(id) ? id : '';
}

export function clarityEnabled(env) {
  const source = runtimeEnv(env);
  return source.NODE_ENV === 'production' && clarityProjectId(source) !== '';
}

export function clarityAllowedPath(pathname) {
  const path = normalizePath(pathname);
  if (topicRequest(path)) return true;
  const route = staticRoute(path);
  if (!route) return false;
  if (route.id === 'guides' || route.id.startsWith('guide-')) return true;
  return ALLOWED_STATIC_IDS.has(route.id);
}

function queryParams(search) {
  const raw = String(search || '');
  const query = raw.startsWith('?') ? raw.slice(1) : raw;
  return new URLSearchParams(query);
}

export function claritySensitiveLocation(search = '', hash = '') {
  const params = queryParams(search);
  for (const key of params.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(String(key).toLowerCase())) return true;
  }
  const fragment = String(hash || '');
  if (!fragment || fragment === '#') return false;
  if (PRIVATE_HASH.test(fragment.replace(/^#/, ''))) return true;
  return SENSITIVE_HASH.test(fragment);
}

export function clarityAllowedDocument(route, options = {}) {
  if (options.signedIn === true) return false;
  if (!route || route.status !== 200 || route.pending === true) return false;
  if (route.id === 'topic') {
    if (!clarityAllowedPath(route.canonicalPath || route.requestPath || '')) return false;
  } else if (!ALLOWED_STATIC_IDS.has(route.id) && route.id !== 'guides' && !String(route.id || '').startsWith('guide-')) {
    return false;
  }
  if (claritySensitiveLocation(options.search, options.hash)) return false;
  return true;
}

export function clarityAllowedBrowserLocation(locationLike = {}, options = {}) {
  if (options.signedIn === true) return false;
  const pathname = locationLike.pathname || '/';
  if (!clarityAllowedPath(pathname)) return false;
  if (claritySensitiveLocation(locationLike.search, locationLike.hash)) return false;
  return true;
}

export function clarityCspValue() {
  return CLARITY_CSP_HOSTS.join(' ');
}

export function clarityDocumentTags(projectId) {
  const id = clarityProjectId({ CLARITY_PROJECT_ID: projectId });
  if (!id) return '';
  return `<meta name="co-clarity-id" content="${id}"><link rel="stylesheet" href="/clarity.css"><script src="/clarity.js" defer></script>`;
}

export function requestSearch(req) {
  const raw = String(req?.originalUrl || req?.url || '');
  const queryAt = raw.indexOf('?');
  return queryAt === -1 ? '' : raw.slice(queryAt);
}

export function privateClarityUrl(locationLike = {}, reason = 'app') {
  const path = locationLike.pathname || '/';
  const localePrefix = path === '/es' || path.startsWith('/es/') ? '/es/' : '/';
  const params = queryParams(locationLike.search);
  params.set('app', reason);
  const query = params.toString();
  return localePrefix + (query ? '?' + query : '');
}

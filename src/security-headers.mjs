import { CLARITY_CSP_HOSTS } from './clarity.mjs';

const CLARITY_HOSTS = CLARITY_CSP_HOSTS.join(' ');

export function contentSecurityPolicy({ allowClarity = false } = {}) {
  const extra = allowClarity ? ' ' + CLARITY_HOSTS : '';
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "form-action 'self'",
    "script-src 'self' 'wasm-unsafe-eval'" + extra,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob:" + extra,
    "media-src 'self' blob:",
    "connect-src 'self'" + extra,
    "font-src 'self' https://fonts.gstatic.com",
    "manifest-src 'self'",
  ].join('; ');
}

export const CONTENT_SECURITY_POLICY = contentSecurityPolicy();

export const STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains';

export function applySecurityHeaders(req, res, options = {}) {
  res.set('Content-Security-Policy', contentSecurityPolicy({ allowClarity: options.allowClarity === true }));
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Frame-Options', 'DENY');
  if (req.secure) res.set('Strict-Transport-Security', STRICT_TRANSPORT_SECURITY);
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
}

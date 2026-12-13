const SAFE_TOKEN = /^[A-Za-z0-9_-]{1,80}$/;
const SAFE_STATUS = /^[a-z0-9-]{1,40}$/;
const RETURN_KEYS = ['order', 'checkout', 'course', 'method', 'google'];

function originOf(base) {
  const url = new URL(String(base || 'http://localhost:3001'));
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Refusing return URL');
  return url.origin;
}

export function storefrontReturnUrl(base, locale, query) {
  const origin = originOf(base);
  const path = locale === 'es' ? '/es/' : '/';
  const params = new URLSearchParams();
  if (query && typeof query === 'object' && !Array.isArray(query)) {
    for (const key of RETURN_KEYS) {
      if (!Object.hasOwn(query, key)) continue;
      const value = String(query[key] ?? '');
      if (!SAFE_TOKEN.test(value)) continue;
      params.set(key, value);
    }
  }
  const qs = params.toString();
  const url = origin + path + (qs ? '?' + qs : '');
  const parsed = new URL(url);
  if (parsed.origin !== origin || (parsed.pathname !== '/' && parsed.pathname !== '/es/')) {
    throw new Error('Refusing return URL');
  }
  return url;
}

export function stripeReturnUrls(base, locale, { orderId, courseId } = {}) {
  return {
    success_url: storefrontReturnUrl(base, locale, { order: orderId }),
    cancel_url: storefrontReturnUrl(base, locale, { checkout: 'cancelled', course: courseId, method: 'stripe' }),
  };
}

export function paypalReturnUrls(base, locale, orderId) {
  const url = storefrontReturnUrl(base, locale, { order: orderId });
  return { return_url: url, cancel_url: url };
}

export function googleFinishLocation(locale, status) {
  const safe = SAFE_STATUS.test(String(status || '')) ? String(status) : 'failed';
  const path = locale === 'es' ? '/es/' : '/';
  return path + '?google=' + safe;
}

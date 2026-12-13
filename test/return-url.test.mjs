import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { mountGoogleAuth } from '../google-auth.mjs';
import { configurePayPal } from '../paypal-checkout.mjs';
import { googleFinishLocation, paypalReturnUrls, stripeReturnUrls, storefrontReturnUrl } from '../src/storefront-return.mjs';

const base = 'https://courtordered.me';
const orderId = '11111111-1111-4111-8111-111111111111';

function pathOf(url) {
  const parsed = new URL(url);
  assert.equal(parsed.origin, base);
  assert.ok(parsed.pathname === '/' || parsed.pathname === '/es/');
  return parsed.pathname + parsed.search;
}

test('Stripe, PayPal, and Google returns use a strict es whitelist', () => {
  const spanish = stripeReturnUrls(base, 'es', { orderId, courseId: 'anger-4' });
  assert.equal(pathOf(spanish.success_url), '/es/?order=' + orderId);
  assert.equal(pathOf(spanish.cancel_url), '/es/?checkout=cancelled&course=anger-4&method=stripe');
  const english = stripeReturnUrls(base, 'en', { orderId, courseId: 'anger-4' });
  assert.equal(pathOf(english.success_url), '/?order=' + orderId);
  assert.equal(pathOf(english.cancel_url), '/?checkout=cancelled&course=anger-4&method=stripe');

  for (const locale of ['ES', ' es', 'es ', 'es/', 'es/../evil', '//evil.com', 'https://evil.com', 'es.evil.com', 'es\\evil.com']) {
    const urls = stripeReturnUrls(base, locale, { orderId, courseId: 'anger-4' });
    assert.equal(pathOf(urls.success_url), '/?order=' + orderId, locale);
    assert.equal(new URL(urls.cancel_url).pathname, '/', locale);
    assert.doesNotMatch(urls.success_url + urls.cancel_url, /evil/i, locale);
  }

  const paypalEs = paypalReturnUrls(base + '/', 'es', orderId);
  assert.equal(paypalEs.return_url, paypalEs.cancel_url);
  assert.equal(pathOf(paypalEs.return_url), '/es/?order=' + orderId);
  const paypalEn = paypalReturnUrls(base, 'en', orderId);
  assert.equal(pathOf(paypalEn.return_url), '/?order=' + orderId);
  for (const locale of ['ES', 'es/../../evil.com', '//evil.com']) {
    assert.equal(new URL(paypalReturnUrls(base, locale, orderId).return_url).pathname, '/', locale);
    assert.doesNotMatch(paypalReturnUrls(base, locale, orderId).return_url, /evil/i);
  }

  assert.equal(googleFinishLocation('es', 'success'), '/es/?google=success');
  assert.equal(googleFinishLocation('en', 'cancelled'), '/?google=cancelled');
  assert.equal(googleFinishLocation('es', 'sign-in-first'), '/es/?google=sign-in-first');
  for (const locale of ['ES', 'es/', '//evil.com', 'https://evil.com']) {
    const location = googleFinishLocation(locale, 'success');
    assert.equal(location, '/?google=success', locale);
    assert.equal(location.startsWith('//'), false);
    assert.doesNotMatch(location, /evil|https?:/i);
  }
  for (const status of ['https://evil.com', 'success\r\nLocation: https://evil.com', '../evil', 'SUCCESS', '']) {
    const location = googleFinishLocation('es', status);
    assert.equal(location, '/es/?google=failed', status);
    assert.doesNotMatch(location, /evil|\\r|\\n/i);
  }
});

test('return URLs drop unsafe order and course values instead of leaving the site', () => {
  const poisoned = stripeReturnUrls(base, 'es', {
    orderId: 'https://evil.com',
    courseId: '//evil.com',
  });
  assert.equal(pathOf(poisoned.success_url), '/es/');
  assert.equal(pathOf(poisoned.cancel_url), '/es/?checkout=cancelled&method=stripe');
  assert.equal(storefrontReturnUrl('https://user:secret@courtordered.me/extra', 'es', { order: orderId }).startsWith('https://courtordered.me/es/'), true);
  assert.throws(() => storefrontReturnUrl('javascript:alert(1)', 'es', { order: orderId }));
});

test('PayPal checkout sends the Spanish or English return URL', async () => {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), body: options?.body });
    if (String(url).endsWith('/v1/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'token' }) };
    return {
      ok: true,
      json: async () => ({ id: 'PAY', links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=PAY' }] }),
    };
  };
  try {
    const paypal = configurePayPal({
      ENABLE_PAYPAL: 'true',
      PAYPAL_CLIENT_ID: 'client',
      PAYPAL_CLIENT_SECRET: 'secret',
      PAYPAL_MODE: 'sandbox',
    });
    const order = { id: orderId, amount: 400, course: { title: 'Anger Management', hours: 4 } };
    await paypal.create(order, base, 'es');
    await paypal.create(order, base, 'ES');
    await paypal.create(order, base, '//evil.com');
    const bodies = calls.filter(call => String(call.url).includes('/v2/checkout/orders')).map(call => JSON.parse(call.body));
    assert.equal(bodies[0].payment_source.paypal.experience_context.return_url, base + '/es/?order=' + orderId);
    assert.equal(bodies[0].payment_source.paypal.experience_context.cancel_url, base + '/es/?order=' + orderId);
    assert.equal(bodies[1].payment_source.paypal.experience_context.return_url, base + '/?order=' + orderId);
    assert.equal(new URL(bodies[2].payment_source.paypal.experience_context.return_url).pathname, '/');
    assert.doesNotMatch(JSON.stringify(bodies[2]), /evil/i);
  } finally {
    global.fetch = original;
  }
});

test('Google sign-in finishes on the Spanish or English home and nowhere else', async () => {
  const app = express();
  mountGoogleAuth(app, { base: 'http://localhost:3001', storage: {}, throttle: (_req, _res, next) => next() });
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const [query, expected] of [
      ['?lang=es', '/es/?google=unavailable'],
      ['?lang=en', '/?google=unavailable'],
      ['?lang=ES', '/?google=unavailable'],
      ['?lang=es/../evil.com', '/?google=unavailable'],
      ['', '/?google=unavailable'],
    ]) {
      const response = await fetch(origin + '/api/auth/google' + query, { redirect: 'manual' });
      assert.equal(response.status, 303, query || 'default');
      assert.equal(response.headers.get('location'), expected, query || 'default');
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { configurePayPal } from '../paypal-checkout.mjs';

const env = { ENABLE_PAYPAL: 'true', PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 'secret', PAYPAL_MODE: 'sandbox' };
const order = { id: 'order-1', checkout: 'PP1', amount: 400, course: { id: 'anger-4', title: 'Anger Management' } };
const completed = { id: 'PP1', status: 'COMPLETED', purchase_units: [{ reference_id: 'order-1', payments: { captures: [
  { id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '4.00' } },
] } }] };

async function withPayPal(answer, run) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const call = url.endsWith('/token') ? 'token' : url.endsWith('/capture') ? 'capture' : options.method === 'POST' ? 'create' : 'status';
    calls.push(call);
    const { wait = 0, body, status = 200 } = answer(call, calls);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, wait);
      options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal.reason); });
    });
    return { ok: status < 400, status, json: async () => body };
  };
  try { await run(configurePayPal(env), calls); } finally { globalThis.fetch = real; }
}

test('one time limit covers every PayPal call in a checkout', async () => {
  await withPayPal(call => ({ wait: 200, body: call === 'token' ? { access_token: 't' } : {} }), async paypal => {
    const started = Date.now();
    await assert.rejects(paypal.create(order, 'https://courtordered.me', 'en', { timeout: 300 }));
    assert.ok(Date.now() - started < 390);
  });
});

test('PayPal is not asked for the money when too little time is left, and the next check finishes', async () => {
  await withPayPal(call => ({ body: call === 'token' ? { access_token: 't', expires_in: 32000 } : call === 'status' ? { id: 'PP1', status: 'APPROVED' } : completed }), async (paypal, calls) => {
    await assert.rejects(paypal.capture(order, { timeout: 1000 }), /ran out of time/);
    assert.deepEqual(calls, ['token', 'status']);
    assert.equal(await paypal.capture(order, { timeout: 4000 }), 'CAP1');
    assert.deepEqual(calls, ['token', 'status', 'status', 'capture']);
  });
});

test('a payment PayPal finished after we stopped waiting is found without charging again', async () => {
  let done = false;
  await withPayPal(call => {
    if (call === 'token') return { body: { access_token: 't', expires_in: 32000 } };
    if (call === 'capture') { done = true; return { wait: 5000, body: completed }; }
    return { body: done ? completed : { id: 'PP1', status: 'APPROVED' } };
  }, async (paypal, calls) => {
    await assert.rejects(paypal.capture(order, { timeout: 1600 }));
    assert.equal(await paypal.capture(order, { timeout: 1600 }), 'CAP1');
    assert.equal(calls.filter(call => call === 'capture').length, 1);
  });
});

test('a refused PayPal sign-in is not reused', async () => {
  await withPayPal((call, calls) => call === 'token' ? { body: { access_token: 't', expires_in: 32000 } }
    : calls.length < 3 ? { status: 401, body: {} } : { body: completed }, async (paypal, calls) => {
    await assert.rejects(paypal.capture(order));
    assert.equal(await paypal.capture(order), 'CAP1');
    assert.deepEqual(calls, ['token', 'status', 'token', 'status']);
  });
});

test('a staff check finds a completed payment and never asks PayPal for money', async () => {
  const answers = { paid: completed, not_paid: { id: 'PP1', status: 'APPROVED' }, mismatch: { ...completed, purchase_units: [] } };
  for (const [result, body] of Object.entries(answers)) {
    await withPayPal(call => ({ body: call === 'token' ? { access_token: 't', expires_in: 32000 } : body }), async (paypal, calls) => {
      assert.deepEqual(await paypal.find(order), { capture: result === 'paid' ? 'CAP1' : null, result });
      assert.deepEqual(calls, ['token', 'status']);
    });
  }
});

test('a staff check tells an order PayPal no longer has from PayPal not answering', async () => {
  const answer = status => call => call === 'token' ? { body: { access_token: 't', expires_in: 32000 } } : { status, body: {} };
  await withPayPal(answer(404), async paypal => assert.deepEqual(await paypal.find(order), { capture: null, result: 'not_found' }));
  await withPayPal(answer(500), async paypal => assert.rejects(paypal.find(order)));
});

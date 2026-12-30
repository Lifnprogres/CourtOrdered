import { checkoutCourseTitle } from './src/pricing.mjs';
import { paypalReturnUrls } from './src/storefront-return.mjs';

const captureMs = 1500;

export function configurePayPal(env) {
  const client = env.PAYPAL_CLIENT_ID?.trim();
  const secret = env.PAYPAL_CLIENT_SECRET?.trim();
  if (env.ENABLE_PAYPAL !== 'true' || !client || !secret ||
      !['sandbox', 'live'].includes(env.PAYPAL_MODE)) return null;

  const sandbox = env.PAYPAL_MODE === 'sandbox';
  const api = sandbox ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  const approvalHost = sandbox ? 'www.sandbox.paypal.com' : 'www.paypal.com';
  const credentials = Buffer.from(client + ':' + secret).toString('base64');

  // Every call in one checkout shares the caller's time limit, and no single call runs over 7 seconds.
  const clock = (timeout = Infinity) => {
    const end = Date.now() + timeout;
    return () => end - Date.now();
  };

  async function request(left, path, options = {}) {
    const ms = Math.min(7000, Math.floor(left()));
    if (ms <= 0) throw new Error('PayPal ran out of time');
    const response = await fetch(api + path, { ...options, signal: AbortSignal.timeout(ms) });
    const data = await response.json();
    if (response.status === 401) saved = null;
    if (!response.ok) throw Object.assign(new Error('PayPal request failed'), { status: response.status });
    return data;
  }

  // Reuse the sign-in PayPal issued until a minute before it expires.
  let saved = null;
  async function token(left) {
    if (saved && Date.now() < saved.until) return saved.access;
    saved = null;
    const data = await request(left, '/v1/oauth2/token', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + credentials, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials'
    });
    const seconds = Number(data.expires_in);
    if (seconds > 60) saved = { access: data.access_token, until: Date.now() + (seconds - 60) * 1000 };
    return data.access_token;
  }

  const value = amount => (amount / 100).toFixed(2);

  function completedCapture(order, data) {
    const unit = data.purchase_units?.find(unit => unit.reference_id === order.id);
    const capture = unit?.payments?.captures?.find(capture => capture.status === 'COMPLETED' &&
      capture.amount?.currency_code === 'USD' && capture.amount.value === value(order.amount));
    return data.id === order.checkout && data.status === 'COMPLETED' ? capture?.id ?? null : null;
  }

  return {
    async create(order, base, locale, { timeout } = {}) {
      const left = clock(timeout);
      const access = await token(left);
      const amount = { currency_code: 'USD', value: value(order.amount) };
      const data = await request(left, '/v2/checkout/orders', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + access,
          'Content-Type': 'application/json',
          'PayPal-Request-Id': order.id + '-c'
        },
        body: JSON.stringify({
          intent: 'CAPTURE',
          purchase_units: [{
            reference_id: order.id,
            amount: { ...amount, breakdown: { item_total: amount } },
            items: [{ name: checkoutCourseTitle(order.course, locale, 127), quantity: '1', unit_amount: amount }]
          }],
          payment_source: { paypal: { experience_context: {
            shipping_preference: 'NO_SHIPPING',
            user_action: 'PAY_NOW',
            ...paypalReturnUrls(base, locale, order.id)
          } } }
        })
      });
      const link = data.links?.find(link => ['payer-action', 'approve'].includes(link.rel));
      const approval = link && new URL(link.href);
      if (!data.id || approval?.protocol !== 'https:' || approval.hostname !== approvalHost) {
        throw new Error('PayPal approval link unavailable');
      }
      return { id: data.id, url: approval.href };
    },

    // charge: false looks for a finished payment only. PayPal is then never asked for the money.
    async capture(order, { timeout, charge = true } = {}) {
      const left = clock(timeout);
      const authorization = { Authorization: 'Bearer ' + await token(left) };
      const path = '/v2/checkout/orders/' + encodeURIComponent(order.checkout);
      const current = await request(left, path, { headers: authorization });
      if (current.status !== 'COMPLETED' && (current.status !== 'APPROVED' || !charge)) return null;
      // Do not start taking the money unless there is time to hear the answer. Nothing is lost: the next check
      // starts again, and a payment PayPal finished after we stopped waiting is found by the status call above.
      if (current.status === 'APPROVED' && left() < captureMs) throw new Error('PayPal ran out of time');
      const data = current.status === 'COMPLETED' ? current : await request(left, path + '/capture', {
        method: 'POST',
        headers: {
          ...authorization,
          'Content-Type': 'application/json',
          'PayPal-Request-Id': order.id + '-p'
        },
        body: '{}'
      });
      return completedCapture(order, data);
    },

    // Staff look up a payment without ever taking one. This only reads.
    async find(order, { timeout } = {}) {
      const left = clock(timeout);
      const authorization = { Authorization: 'Bearer ' + await token(left) };
      try {
        const data = await request(left, '/v2/checkout/orders/' + encodeURIComponent(order.checkout), { headers: authorization });
        const capture = completedCapture(order, data);
        return { capture, result: capture ? 'paid' : data.status === 'COMPLETED' ? 'mismatch' : 'not_paid' };
      } catch (error) {
        if (error.status === 404) return { capture: null, result: 'not_found' };
        throw error;
      }
    }
  };
}

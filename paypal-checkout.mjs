import { checkoutCourseTitle } from './src/pricing.mjs';

export function configurePayPal(env) {
  const client = env.PAYPAL_CLIENT_ID?.trim();
  const secret = env.PAYPAL_CLIENT_SECRET?.trim();
  if (env.ENABLE_PAYPAL !== 'true' || !client || !secret ||
      !['sandbox', 'live'].includes(env.PAYPAL_MODE)) return null;

  const sandbox = env.PAYPAL_MODE === 'sandbox';
  const api = sandbox ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  const approvalHost = sandbox ? 'www.sandbox.paypal.com' : 'www.paypal.com';
  const credentials = Buffer.from(client + ':' + secret).toString('base64');

  async function request(path, options = {}) {
    const response = await fetch(api + path, { ...options, signal: AbortSignal.timeout(7000) });
    const data = await response.json();
    if (!response.ok) throw new Error('PayPal request failed');
    return data;
  }

  async function token() {
    const data = await request('/v1/oauth2/token', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + credentials, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials'
    });
    return data.access_token;
  }

  const value = amount => (amount / 100).toFixed(2);

  return {
    async create(order, base, locale) {
      const access = await token();
      const amount = { currency_code: 'USD', value: value(order.amount) };
      const data = await request('/v2/checkout/orders', {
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
            return_url: base + (locale === 'es' ? '/es/' : '/') + '?order=' + order.id,
            cancel_url: base + (locale === 'es' ? '/es/' : '/') + '?order=' + order.id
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

    async capture(order) {
      const authorization = { Authorization: 'Bearer ' + await token() };
      const path = '/v2/checkout/orders/' + encodeURIComponent(order.checkout);
      const current = await request(path, { headers: authorization });
      if (current.status !== 'APPROVED' && current.status !== 'COMPLETED') return null;
      const data = current.status === 'COMPLETED' ? current : await request(path + '/capture', {
        method: 'POST',
        headers: {
          ...authorization,
          'Content-Type': 'application/json',
          'PayPal-Request-Id': order.id + '-p'
        },
        body: '{}'
      });
      const unit = data.purchase_units?.find(unit => unit.reference_id === order.id);
      const capture = unit?.payments?.captures?.find(capture => capture.status === 'COMPLETED' &&
        capture.amount?.currency_code === 'USD' && capture.amount.value === value(order.amount));
      return data.id === order.checkout && data.status === 'COMPLETED' ? capture?.id ?? null : null;
    }
  };
}

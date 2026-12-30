import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareRefundUpload } from '../refund-upload.mjs';
import { refundErrors, validateRejectionDate } from '../src/refund-evidence.mjs';
import { policyCopy } from '../src/policy-copy.mjs';
import { storeText } from '../src/store-language.js';

const session = 'ab'.repeat(32);
const snapshot = {
  users: { buyer: { id: 'buyer' } },
  sessions: { [session]: { user: 'buyer', expires: Number.MAX_SAFE_INTEGER } },
  orders: { order1: { id: 'order1', user: 'buyer', paid: true, index: 1, course: { id: 'anger', hours: 8, demo: false, lessons: [{ title: 'Hour' }] } } },
};

async function submitRefund(rejectionDate) {
  const saved = [];
  const res = { headersSent: false };
  let error = '';
  const ok = await prepareRefundUpload({
    req: { path: '/order/order1/refund', headers: { cookie: 'co=' + session } },
    res,
    readSnapshot: async read => read(snapshot),
    saveEvidence: async evidence => { saved.push(evidence); },
    parseBody: async () => ({
      rejectionDate,
      reason: 'Made-up county office, 555-0100',
      evidence: { name: 'letter.jpg', type: 'image/jpeg', data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64, 1)]).toString('base64') },
    }),
    throttle: (_req, _res, next) => next(),
    err: (_res, message) => { error = message; },
    base: 'http://localhost',
    demo: false,
  });
  return { ok, error, saved: saved.length };
}

test('a refund request is accepted 30 days after the rejection was received and refused after 31', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T17:00:00Z') });
  for (const [received, message] of [['2026-12-31', ''], ['2026-12-01', ''], ['2026-11-30', refundErrors.window], ['2027-01-02', refundErrors.date]]) {
    assert.equal(validateRejectionDate(received), message, received);
    assert.deepEqual(await submitRefund(received), { ok: !message, error: message, saved: message ? 0 : 1 }, received);
  }
});

test('both languages state the same 30-day limit that the refund check applies', () => {
  assert.match(refundErrors.window, /within 30 days of receiving the rejection/);
  assert.match(storeText('es', refundErrors.window), /dentro de 30 días de recibir el rechazo/);
  assert.match(JSON.stringify(policyCopy.terms.en), /within 30 days of receiving the rejection/);
  assert.match(JSON.stringify(policyCopy.terms.es), /dentro de 30 días de recibir el rechazo/);
});

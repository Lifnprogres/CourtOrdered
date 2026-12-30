import assert from 'node:assert/strict';
import test from 'node:test';
import { refundErrors, validateRejectionDate } from '../src/refund-evidence.mjs';
import { prepareRefundUpload } from '../refund-upload.mjs';

test('a rejection date that is not on the calendar is refused', () => {
  const now = new Date('2027-03-02T12:00:00Z');
  for (const bad of ['2027-02-29', '2027-02-30', '2027-02-31', '2027-02-00', '2027-00-10', '2027-13-01']) {
    assert.equal(validateRejectionDate(bad, now), refundErrors.date, bad);
  }
  assert.equal(validateRejectionDate('2027-04-31', new Date('2027-05-02T12:00:00Z')), refundErrors.date);
  assert.equal(validateRejectionDate('2027-02-28', now), '');
  assert.equal(validateRejectionDate('2028-02-29', new Date('2028-03-02T12:00:00Z')), '');
});

test('the upload handler saves nothing for a date that is not on the calendar', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-03-02T12:00:00Z') });
  const token = 'a'.repeat(64);
  const send = async rejectionDate => {
    const saved = [];
    let error = '';
    const accepted = await prepareRefundUpload({
      req: { path: '/order/order-1/refund', headers: { cookie: 'co=' + token } },
      res: { headersSent: false },
      readSnapshot: async pick => pick({
        sessions: { [token]: { user: 'buyer', expires: Date.now() + 3600000 } },
        users: { buyer: { id: 'buyer' } },
        orders: { 'order-1': { user: 'buyer', paid: true, index: 1, course: { lessons: [{}] } } },
      }),
      saveEvidence: async evidence => { saved.push(evidence); },
      parseBody: async () => ({
        rejectionDate,
        reason: 'Made-up county office, 555-0100',
        evidence: { name: 'letter.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64') },
      }),
      throttle: (_req, _res, next) => next(),
      err: (_res, message) => { error = message; },
      base: 'http://localhost',
      demo: false,
    });
    return { accepted, error, saved: saved.length };
  };
  assert.deepEqual(await send('2027-02-29'), { accepted: false, error: refundErrors.date, saved: 0 });
  assert.deepEqual(await send('2027-02-28'), { accepted: true, error: '', saved: 1 });
});

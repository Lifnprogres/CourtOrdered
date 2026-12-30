import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import test from 'node:test';
import { prepareRefundUpload } from '../refund-upload.mjs';
import { calendarDay, refundErrors, validateRejectionDate } from '../src/refund-evidence.mjs';
import { storeText } from '../src/store-language.js';

test('a rejection date in the future asks for a valid date, not for a faster request', () => {
  const noon = new Date('2027-01-01T17:00:00Z');
  for (const future of ['2027-01-02', '2027-12-30', '2028-01-01']) {
    assert.equal(validateRejectionDate(future, noon), refundErrors.date, future);
  }
  assert.equal(validateRejectionDate('2026-11-01', noon), refundErrors.window);
  assert.notEqual(storeText('es', refundErrors.date), refundErrors.date);
});

test('a US evening does not turn tomorrow into today', () => {
  // Winter: January 1 in Eastern time, already January 2 in UTC.
  for (const evening of ['2027-01-02T00:00:00Z', '2027-01-02T02:00:00Z', '2027-01-02T03:59:59Z']) {
    assert.equal(validateRejectionDate('2027-01-02', new Date(evening)), refundErrors.date, evening);
    assert.equal(validateRejectionDate('2027-01-01', new Date(evening)), '', evening);
  }
  // Summer: July 1 in Eastern time until 04:00 UTC.
  assert.equal(validateRejectionDate('2027-07-02', new Date('2027-07-02T03:59:59Z')), refundErrors.date);
  assert.equal(validateRejectionDate('2027-07-02', new Date('2027-07-02T04:00:00Z')), '');
});

test('the date a customer sees on the calendar today is accepted at every hour in every state', () => {
  const zones = ['America/Puerto_Rico', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'];
  for (const start of ['2027-01-01T00:00:00Z', '2027-03-13T00:00:00Z', '2027-07-01T00:00:00Z', '2027-11-06T00:00:00Z']) {
    for (let hour = 0; hour < 72; hour++) {
      const now = new Date(Date.parse(start) + hour * 3600000);
      for (const timeZone of zones) {
        const local = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
        assert.equal(validateRejectionDate(local, now), '', `${timeZone} ${now.toISOString()}`);
      }
    }
  }
});

test('the upload handler saves nothing for tomorrow during a US evening', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-02T00:30:00Z') }); // 7:30 pm Eastern, January 1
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
  assert.deepEqual(await send('2027-01-02'), { accepted: false, error: refundErrors.date, saved: 0 });
  assert.deepEqual(await send('2027-01-01'), { accepted: true, error: '', saved: 1 });
});

test('the refund form goes by the date on the customer\'s own calendar', () => {
  const late = new Date('2027-01-02T04:30:00Z'); // January 1, 11:30 pm Eastern; January 2, 12:30 am in Puerto Rico
  assert.equal(validateRejectionDate('2027-01-02', late, '2027-01-01'), refundErrors.date);
  assert.equal(validateRejectionDate('2027-01-01', late, '2027-01-01'), '');
  assert.equal(validateRejectionDate('2027-01-02', late, '2027-01-02'), '');
  // It can only refuse more than the server, never accept more or change day 30.
  assert.equal(validateRejectionDate('2027-01-03', late, '2027-01-03'), refundErrors.date);
  assert.equal(validateRejectionDate('2026-12-01', new Date('2027-01-01T09:59:59Z'), '2026-12-31'), '');
  assert.equal(validateRejectionDate('2026-12-01', new Date('2027-01-01T10:00:00Z'), '2027-01-01'), refundErrors.window);
  const portal = fs.readFileSync(new URL('../src/design/client/ClientPortal.jsx', import.meta.url), 'utf8');
  assert.ok(portal.includes('validateRejectionDate(refundDate, new Date(), calendarDay())'));
});

test('in every US time zone the form takes today and refuses tomorrow at every hour', () => {
  const module = new URL('../src/refund-evidence.mjs', import.meta.url).href;
  const script = `
    const { calendarDay, validateRejectionDate } = await import(${JSON.stringify(module)});
    const wrong = [];
    for (const start of ['2027-01-01T00:30:00Z', '2027-03-13T00:30:00Z', '2027-07-01T00:30:00Z', '2027-11-06T00:30:00Z']) {
      for (let hour = 0; hour < 72; hour++) {
        const now = new Date(Date.parse(start) + hour * 3600000);
        const today = calendarDay(now);
        const tomorrow = calendarDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12));
        if (validateRejectionDate(today, now, today) || !validateRejectionDate(tomorrow, now, today)) wrong.push(now.toISOString());
      }
    }
    console.log(wrong.join());`;
  for (const TZ of ['America/Puerto_Rico', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu']) {
    const wrong = execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' }).trim();
    assert.equal(wrong, '', TZ);
  }
});

test('the browser date is written like the date field, also for one-digit days and months', () => {
  assert.equal(calendarDay(new Date(2027, 0, 2, 23, 59)), '2027-01-02');
  assert.equal(calendarDay(new Date(2027, 10, 30, 0, 0)), '2027-11-30');
});

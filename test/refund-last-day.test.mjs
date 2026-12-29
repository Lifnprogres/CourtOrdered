import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { policyCopy } from '../src/policy-copy.mjs';
import { refundErrors, validateRejectionDate } from '../src/refund-evidence.mjs';
import { storeText } from '../src/store-language.js';

const received = '2026-12-01'; // day 30 is December 31

test('day 30 stays open until it has ended in every US state', () => {
  for (const open of [
    '2026-12-31T17:00:00Z', // noon Eastern
    '2027-01-01T00:30:00Z', // 7:30 pm Eastern
    '2027-01-01T04:59:59Z', // 11:59 pm Eastern
    '2027-01-01T07:59:59Z', // 11:59 pm Pacific
    '2027-01-01T09:59:59Z', // 11:59 pm Hawaii
  ]) assert.equal(validateRejectionDate(received, new Date(open)), '', open);
  for (const closed of ['2027-01-01T10:00:00Z', '2027-01-01T17:00:00Z', '2027-01-02T00:30:00Z']) {
    assert.equal(validateRejectionDate(received, new Date(closed)), refundErrors.window, closed);
  }
});

test('summer time and a leap day keep the same 30 days', () => {
  assert.equal(validateRejectionDate('2027-06-01', new Date('2027-07-02T03:59:59Z')), ''); // 11:59 pm Eastern, July 1
  assert.equal(validateRejectionDate('2027-06-01', new Date('2027-07-02T10:00:00Z')), refundErrors.window);
  assert.equal(validateRejectionDate('2028-02-01', new Date('2028-03-03T04:59:59Z')), ''); // February has 29 days
  assert.equal(validateRejectionDate('2028-02-01', new Date('2028-03-03T10:00:00Z')), refundErrors.window);
});

test('today is accepted and a later date is still refused', () => {
  const evening = new Date('2026-12-31T23:30:00Z');
  assert.equal(validateRejectionDate('2026-12-31', evening), '');
  assert.equal(validateRejectionDate('2027-01-01', evening), refundErrors.window);
  assert.equal(validateRejectionDate('', evening), refundErrors.date);
});

test('the terms and the refund form explain the cutoff in both languages', () => {
  const help = 'The day after you receive the rejection is day 1. The form stays open until day 30 ends in Hawaii: 5 a.m. Eastern the next morning, or 6 a.m. during daylight saving time.';
  const portal = fs.readFileSync(new URL('../src/design/client/ClientPortal.jsx', import.meta.url), 'utf8');
  assert.ok(portal.includes(help));
  assert.ok(policyCopy.terms.en.paragraphs.some(text => text.includes(help.slice(1))));
  assert.notEqual(storeText('es', help), help);
  assert.ok(policyCopy.terms.es.paragraphs.some(text => text.includes(storeText('es', help).slice(1))));
});

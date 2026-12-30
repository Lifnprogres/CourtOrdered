import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { storeText } from '../src/store-language.js';

const sources = ['server.mjs', 'session-auth.mjs', 'refund-upload.mjs'].map(file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const messages = [
  "Invalid login",
  "Name, valid email and password of 8–200 characters required",
  "Account already exists",
  "Choose a payment method",
  "Confirm court acceptance before purchase",
  "Zelle not configured",
  "PayPal not configured",
  "Stripe not configured",
  "Payment setup failed",
  "PayPal checkout unavailable",
  "PayPal confirmation unavailable. Check payment status again.",
  "Refund request unavailable"
];

test('sign-in, payment and refund messages have Spanish text', () => {
  for (const message of messages) {
    assert.ok(sources.includes(message), 'still sent: ' + message);
    assert.notEqual(storeText('es', message), message, message);
    assert.equal(storeText('en', message), message);
  }
});

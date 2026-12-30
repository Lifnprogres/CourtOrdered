import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { storeText } from '../src/store-language.js';

const sources = ['server.mjs', 'support.mjs', 'api-error.mjs', 'server-error.mjs', 'src/main.jsx'].map(file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
const messages = [
  "Certificate not found",
  "Request failed",
  "Something went wrong",
  "Service temporarily unavailable",
  "Service temporarily under maintenance",
  "Invalid request body",
  "Payload too large",
  "Complete minimum lesson time first",
  "Review the lesson and try again",
  "Course feedback is unavailable",
  "Reflection opens after the minimum lesson time",
  "Enter an optional reflection of 1–1,000 characters",
  "Course feedback opens after completion",
  "Choose a rating from 1 to 5",
  "Enter a rating or a comment of up to 1,500 characters",
  "Conversation not found",
  "Enter a message of up to 4,000 characters",
  "Enter a subject of up to 160 characters and a message of up to 4,000 characters"
];

test('messages a customer can get from the server have Spanish text', () => {
  for (const message of messages) {
    assert.ok(sources.includes(message), 'still sent: ' + message);
    assert.notEqual(storeText('es', message), message, message);
    assert.equal(storeText('en', message), message);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { configureEmail } from '../email.mjs';

const base = 'https://courtordered.me';
const token = 'ab'.repeat(32);

async function sentMessage(url, ...locale) {
  const names = ['ENABLE_EMAIL', 'RESEND_API_KEY', 'EMAIL_FROM', 'DATABASE_URL'];
  const previous = names.map(name => process.env[name]);
  const realFetch = globalThis.fetch;
  const calls = [];
  Object.assign(process.env, { ENABLE_EMAIL: 'true', RESEND_API_KEY: 'made-up', EMAIL_FROM: 'CourtOrdered <noreply@example.com>', DATABASE_URL: 'postgres://unused' });
  globalThis.fetch = async (_url, options) => { calls.push(JSON.parse(options.body)); return new Response('{}', { status: 200 }); };
  try {
    const mailer = configureEmail({ peekDueEmail() {}, enqueueEmail() {} }, base);
    assert.equal(await mailer.sendPasswordReset('ada@example.com', url, ...locale), true);
  } finally {
    globalThis.fetch = realFetch;
    names.forEach((name, index) => { if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index]; });
  }
  assert.equal(calls.length, 1);
  return calls[0];
}

test('a Spanish reset request gets a Spanish email with the Spanish link', async () => {
  const url = base + '/es/restablecer-contrasena?token=' + token;
  const message = await sentMessage(url, 'es');
  assert.equal(message.subject, 'Restablece tu contraseña de CourtOrdered.me');
  assert.ok(message.text.includes(url));
  assert.ok(message.html.includes('href="' + url + '"'));
  assert.match(message.text, /Vence en una hora/);
  assert.doesNotMatch(message.text + message.html, /Use this link|Choose a new password|If you did not/);
});

test('an English reset request, or one without a language, gets the English email', async () => {
  const url = base + '/reset-password?token=' + token;
  const english = await sentMessage(url, 'en');
  assert.deepEqual(await sentMessage(url), english);
  assert.equal(english.subject, 'Reset your CourtOrdered.me password');
  assert.equal(english.text, 'Use this link to choose a new CourtOrdered.me password. It expires in one hour and works once.\n\n' + url + '\n\nIf you did not request this, you can ignore this email.');
  assert.ok(english.html.includes('>Choose a new password</a>'));
});

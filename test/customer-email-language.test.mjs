import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { configureEmail } from '../email.mjs';

const settings = { ENABLE_EMAIL: 'true', RESEND_API_KEY: 'made-up', EMAIL_FROM: 'CourtOrdered <noreply@example.com>', DATABASE_URL: 'postgres://unused', ZELLE_RECIPIENT: 'payee@example.com' };

async function queued(...args) {
  const previous = Object.fromEntries(Object.keys(settings).map(name => [name, process.env[name]]));
  Object.assign(process.env, settings);
  const rows = [];
  try {
    const mailer = configureEmail({ peekDueEmail() {}, async enqueueEmail(row) { rows.push(row); } }, 'https://courtordered.me');
    assert.equal(await mailer.enqueue(...args), true);
  } finally {
    for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
  return rows[0];
}

test('the enrollment email follows the language of the order', async () => {
  const spanish = await queued('payment', 'ada@example.com', undefined, 'es');
  assert.equal(spanish.subject, 'Tu inscripción está lista');
  assert.match(spanish.text, /Abrir Mis clases: https:\/\/courtordered\.me\/es\/\?library=1$/);
  assert.match(spanish.html, /href="https:\/\/courtordered\.me\/es\/\?library=1"/);
  for (const locale of [undefined, 'en', 'fr']) {
    const english = await queued('payment', 'ada@example.com', undefined, locale);
    assert.equal(english.subject, 'Your enrollment is ready');
    assert.match(english.text, /Open My Classes: https:\/\/courtordered\.me\/\?library=1$/);
  }
});

test('the welcome email follows the language of the sign-up page', async () => {
  assert.equal((await queued('welcome', 'ada@example.com', undefined, 'es')).subject, 'Te damos la bienvenida a CourtOrdered.me');
  assert.equal((await queued('welcome', 'ada@example.com')).subject, 'Welcome to CourtOrdered.me');
});

test('the Zelle email links to the page in its own language', async () => {
  const order = { id: 'ord', amount: 800, course: { title: 'Anger Management', hours: 8 }, paymentCode: 'ABC123' };
  assert.match((await queued('zelleOrder', 'ada@example.com', { ...order, paymentLocale: 'es' })).text, /https:\/\/courtordered\.me\/es\/\?order=ord/);
  assert.match((await queued('zelleOrder', 'ada@example.com', { ...order, paymentLocale: 'en' })).text, /https:\/\/courtordered\.me\/\?order=ord/);
});

test('returning to a pending Zelle order in another language changes the order language', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-order-language-'));
  const dataFile = path.join(dir, 'db.json');
  const lesson = { title: 'Hour', text: 'Read.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
  const course = { id: 'anger-4', title: 'Anger Management', hours: 4, category: 'Anger Management', description: 'x', published: true, reviewed: true, demo: false, priceCents: 400, lessons: [lesson, lesson, lesson, lesson] };
  fs.writeFileSync(dataFile, JSON.stringify({ users: {}, sessions: {}, courses: { 'anger-4': course }, orders: {}, supportThreads: {} }));
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server.mjs'], {
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH, PORT: String(port), BASE_URL: base, DEMO: 'false', NODE_ENV: 'test', DATA_FILE: dataFile,
      ENABLE_SALES: 'true', ENABLE_ZELLE: 'true', ENABLE_ZELLE_CHECKOUT: 'true', ZELLE_RECIPIENT: 'payee@example.com',
      ENABLE_OFFICIAL_CERTIFICATES: 'true', APPROVED_CERTIFICATE_COURSES: 'anger-4',
    },
  });
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i += 1) {
      ready = await fetch(base + '/api/health').then(response => response.ok, () => false);
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true);
    const post = (route, body, cookie = '') => fetch(base + route, {
      method: 'POST', headers: { origin: base, 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
    });
    const joined = await post('/api/register', { name: 'Ada', email: 'ada@example.com', password: 'made-up-pass-1' });
    const cookie = joined.headers.get('set-cookie').split(';')[0];
    const buy = async locale => {
      const response = await post('/api/buy', {
        id: 'anger-4', method: 'zelle', locale,
        acceptance: { confirmed: true, legalName: 'Ada', city: 'Austin', authority: 'County probation', date: '2026-12-01', paymentEmail: 'ada@example.com' },
        courtOrder: { state: 'TX', county: 'Travis' },
      }, cookie);
      assert.equal(response.status, 200);
      return (await response.json()).id;
    };
    const saved = async (id, locale) => {
      for (let i = 0; i < 50; i += 1) {
        const order = JSON.parse(fs.readFileSync(dataFile, 'utf8')).orders[id];
        if (order?.locale === locale) return true;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return false;
    };
    const id = await buy('en');
    assert.equal(await saved(id, 'en'), true);
    assert.equal(await buy('es'), id);
    assert.equal(await saved(id, 'es'), true);
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

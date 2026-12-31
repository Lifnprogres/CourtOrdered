import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readCertificateId } from '../src/certificate-id.mjs';

const id = '3f9a1c20-7b4e-4d15-9e08-c1d2e3f4a5b6';
const typed = {
  'as printed': id,
  'a long text around it': id + '\n' + 'Issued by CourtOrdered.me for the course shown. '.repeat(20),
  'at the end of a long text': 'Issued by CourtOrdered.me for the course shown. '.repeat(20) + id,
  'repeated equivalent ID': id + ' / ' + id.toUpperCase().replaceAll('-', ''),
  capitals: id.toUpperCase(),
  'spaces around it': '  ' + id + ' ',
  'a line break from a PDF': '3f9a1c20-7b4e-\r\n4d15-9e08-c1d2e3f4a5b6',
  'long dashes': id.replaceAll('-', '\u2013'),
  'no dashes': id.replaceAll('-', ''),
  'spaces for dashes': id.replaceAll('-', ' '),
  'its label': 'Certificate ID: ' + id,
  'its Spanish label': 'ID del certificado · ' + id.toUpperCase(),
  'the whole link': 'https://courtordered.me/?verify=' + id,
};

test('a certificate ID typed or copied in another form is still the same ID', () => {
  for (const [form, value] of Object.entries(typed)) assert.equal(readCertificateId(value), id, form);
});

test('text that is not one complete ID is not turned into one', () => {
  for (const value of ['cert-refund', '', 'not a certificate', id.slice(0, -1), id + '7', 'x' + id]) assert.equal(readCertificateId(value), value);
  assert.equal(readCertificateId(undefined), '');
});

test('the public lookup finds the certificate in every form and refuses another ID', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-certificate-id-'));
  const dataFile = path.join(dir, 'db.json');
  const course = { id: 'anger-4', title: 'Anger Management', hours: 4, demo: false, lessons: [] };
  fs.writeFileSync(dataFile, JSON.stringify({
    users: { ada: { id: 'ada', name: 'Ada Learner', email: 'ada@example.com', salt: 'aa', password: 'bb', admin: false } }, sessions: {}, courses: {}, supportThreads: {},
    orders: { done: { id: 'done', user: 'ada', paid: true, method: 'stripe', amount: 400, index: 0, elapsed: 0, course, cert: { id, name: 'Ada Learner', title: 'Anger Management', hours: 4, demo: false, date: '2026-12-01' } } },
  }));
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['server.mjs'], { stdio: 'ignore', env: { PATH: process.env.PATH, PORT: String(port), BASE_URL: base, DEMO: 'false', NODE_ENV: 'test', DATA_FILE: dataFile } });
  try {
    let ready = false;
    for (let i = 0; i < 100 && !ready; i += 1) {
      ready = await fetch(base + '/api/health').then(response => response.ok, () => false);
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true);
    const look = value => fetch(base + '/api/verify/' + encodeURIComponent(value));
    for (const [form, value] of Object.entries(typed)) {
      const answer = await look(value);
      assert.equal(answer.status, 200, form);
      const body = await answer.json();
      assert.deepEqual([body.id, body.name], [id, 'Ada Learner'], form);
    }
    assert.equal((await look(id.replace('3f9a', '3f9b'))).status, 404);
    assert.equal((await look(id.slice(0, -1))).status, 404);
    const other = id.replace('3f9a', '3f9b');
    for (const value of [
      'Certificate ID: ' + id + ' / ' + other,
      'ID del certificado: ' + other + ' y ' + id,
      id + '\n' + other.toUpperCase().replaceAll('-', ''),
      id + ' '.repeat(500) + other,
    ]) {
      assert.equal(readCertificateId(value), value);
      const response = await look(value);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /Ada Learner/);
    }
    assert.equal((await look(id)).status, 200);
  } finally {
    child.kill();
  }
});

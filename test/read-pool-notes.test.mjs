import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sanitizeErrorMessage } from '../api-error.mjs';
import { createAudioStore } from '../audio-store.mjs';
import { createStorage } from '../storage.mjs';
import { availableTrialWaveNet, sendWaveNetTrack } from '../wavenet-batch.mjs';

const root = path.resolve(import.meta.dirname, '..');
const evidenceId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function queryText(config) {
  return typeof config === 'string' ? config : config.text;
}

test('evidence downloads and trial narration reads use the read pool', async () => {
  const calls = [];
  const pools = [];

  function answer(poolName, config) {
    const text = queryText(config);
    calls.push({ pool: poolName, text });
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/SELECT mime, name, ext, bytes FROM refund_evidence/.test(text)) {
      return { rowCount: 1, rows: [{ mime: 'image/jpeg', name: 'letter.jpg', ext: 'jpg', bytes: Buffer.from('jpeg') }] };
    }
    if (/INSERT INTO refund_evidence/.test(text) || /DELETE FROM refund_evidence/.test(text)) {
      return { rowCount: 1, rows: [] };
    }
    if (/to_regclass\('course_mp3'\)/.test(text)) return { rowCount: 1, rows: [{ ready: true }] };
    if (/SELECT 1 FROM course_mp3/.test(text)) return { rowCount: 1, rows: [{}] };
    if (/SELECT audio FROM course_mp3/.test(text)) return { rowCount: 1, rows: [{ audio: Buffer.from('mp3') }] };
    if (/^(BEGIN|COMMIT|ROLLBACK)( READ ONLY)?$/.test(text) || text.startsWith('SET LOCAL')) return { rowCount: 0, rows: [] };
    throw new Error('unexpected query on ' + poolName + ': ' + text);
  }

  class Pool {
    constructor(config) {
      this.name = config.application_name;
      this.max = config.max;
      pools.push(this);
    }
    on() {}
    async end() {}
    query(config) { return answer(this.name, config); }
    async connect() {
      const name = this.name;
      return { query: config => answer(name, config), release() {} };
    }
  }

  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-read-pool-unused.json'), {
      users: {}, sessions: {}, courses: {}, orders: {},
    }, undefined, { Pool });
    assert.equal(storage.readPool.name, 'courtordered-read');
    assert.equal(storage.readPool.max, 6);
    assert.equal(storage.pool.name, 'courtordered');
    assert.equal(storage.pool.max, 4);
    assert.notEqual(storage.readPool, storage.pool);

    const record = { id: evidenceId, mime: 'image/jpeg', name: 'letter.jpg', ext: 'jpg', bytes: Buffer.from('jpeg') };
    await storage.putEvidence(record);
    const loaded = await storage.getEvidence(evidenceId);
    assert.equal(loaded.name, 'letter.jpg');
    await storage.deleteEvidence(evidenceId);

    const lessons = [{ text: 'Notice the room, then name what happened.' }];
    const audioStore = createAudioStore({}, { pool: storage.pool, readPool: storage.readPool });
    const file = await availableTrialWaveNet(audioStore, lessons, 0);
    assert.match(file, /^wavenet-[a-f0-9]{64}\.mp3$/);
    const sent = [];
    const res = {
      type() { return this; },
      set() { return this; },
      status() { return this; },
      send(body) { sent.push(body); return this; },
      sendStatus(code) { sent.push(code); return this; },
    };
    await sendWaveNetTrack(audioStore, file, { headers: {} }, res);
    assert.equal(Buffer.compare(sent[0], Buffer.from('mp3')), 0);

    const reads = calls.filter(call => call.pool === 'courtordered-read').map(call => call.text);
    const writes = calls.filter(call => call.pool === 'courtordered').map(call => call.text);
    assert.equal(reads.some(sql => /SELECT mime, name, ext, bytes FROM refund_evidence/.test(sql)), true);
    assert.equal(reads.some(sql => /to_regclass\('course_mp3'\)/.test(sql)), true);
    assert.equal(reads.some(sql => /SELECT 1 FROM course_mp3/.test(sql)), true);
    assert.equal(reads.some(sql => /SELECT audio FROM course_mp3/.test(sql)), true);
    assert.equal(writes.some(sql => /INSERT INTO refund_evidence/.test(sql)), true);
    assert.equal(writes.some(sql => /DELETE FROM refund_evidence/.test(sql)), true);
    assert.equal(writes.some(sql => /SELECT mime|course_mp3|to_regclass/.test(sql)), false);
    assert.equal(reads.some(sql => /INSERT INTO refund_evidence|DELETE FROM refund_evidence/.test(sql)), false);

    const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
    const voices = server.slice(server.indexOf("app.get('/api/narration/voices'"), server.indexOf('async function serveChirp'));
    const trial = server.slice(server.indexOf("app.get('/api/trial/audio/:index/googleFemale'"), server.indexOf("app.get('/api/trial/audio/:index/:voice'"));
    assert.match(voices, /availableTrialWaveNet\(audioStore, seed\.lessons, index\)/);
    assert.match(trial, /respondTrialWaveNet\(req, res, next, \{ lessons: seed\.lessons, store: audioStore \}\)/);
    assert.match(server, /readPool: storage\.readPool \|\| storage\.pool/);
    assert.equal(server.split('availableTrialWaveNet(storage.pool,').length - 1, 0);
    assert.equal(server.includes('sendWaveNetTrack(storage.pool'), false);
  } finally {
    await storage?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }

  const savedUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-file-pool-'));
  try {
    const fileStorage = await createStorage(path.join(dir, 'db.json'), {
      users: {}, sessions: {}, courses: {}, orders: {},
    });
    assert.equal(fileStorage.readPool, null);
    const bytes = Buffer.from([1, 2, 3]);
    await fileStorage.putEvidence({ id: evidenceId, mime: 'image/jpeg', name: 'a.jpg', ext: 'jpg', bytes });
    const loaded = await fileStorage.getEvidence(evidenceId);
    assert.equal(loaded.mime, 'image/jpeg');
    assert.equal(Buffer.compare(loaded.bytes, bytes), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
  }
});

test('log redaction covers undotted connection strings and basic authorization', () => {
  assert.equal(sanitizeErrorMessage('postgres://u:pass@localhost:5432/x'), '[redacted-url]');
  assert.equal(sanitizeErrorMessage('postgres://user:pass@localhost:5432/db'), '[redacted-url]');
  assert.equal(sanitizeErrorMessage('redis://:secret@redis:6379'), '[redacted-url]');
  assert.equal(sanitizeErrorMessage('Authorization: Basic dXNlcjpwYXNz'), 'Authorization=[redacted]');
  assert.equal(sanitizeErrorMessage('Basic dXNlcjpwYXNz'), 'Basic [redacted]');

  const combined = sanitizeErrorMessage(
    'connect failed postgres://u:pass@localhost:5432/x redis://:secret@redis:6379 Authorization: Basic dXNlcjpwYXNz',
  );
  assert.equal(combined, 'connect failed [redacted-url] [redacted-url] Authorization=[redacted]');
  for (const leak of ['postgres://', 'pass@localhost', 'redis://', 'secret@redis', 'dXNlcjpwYXNz']) {
    assert.equal(combined.includes(leak), false, leak);
  }

  const token = 'ab'.repeat(32);
  const prior = sanitizeErrorMessage(
    `reset failed for ada@example.com Bearer sekrit-token token=${token} password=hunter2-secret-value $1='hunter2-secret-value' at handler (/srv/server.mjs:10:5)`,
  );
  assert.equal(prior, 'reset failed for [redacted-email] Bearer [redacted] token=[redacted] password=[redacted] [redacted-bind]');
  assert.equal(sanitizeErrorMessage('Query read timeout'), 'Query read timeout');
});

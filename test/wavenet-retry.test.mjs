import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { configureChirpAudio } from '../chirp-audio.mjs';
import {
  WAVENET_SYNTHESIS_ATTEMPTS, runWaveNetBatch, waveNetRetryDelayMs, waveNetSynthesisTransient, waveNetTrack,
} from '../wavenet-batch.mjs';

const root = path.resolve(import.meta.dirname, '..');
const midMonth = () => new Date('2026-06-15T12:00:00Z');
const text = 'Count once.';
const bytes = Buffer.byteLength(text);

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const credentials = JSON.stringify({
  client_email: 'tts@example.iam.gserviceaccount.com',
  private_key: privateKey,
  project_id: 'demo-project',
});

function timeoutError() {
  return new DOMException('The operation was aborted due to timeout', 'TimeoutError');
}

function course(id, lessonText) {
  return { id, title: id, hours: 1, category: 'Anger Management', lessons: [{ narrationScript: lessonText, text: lessonText }] };
}

function storageFor(courses, state) {
  const byId = Object.fromEntries(courses.map(item => [item.id, item]));
  return {
    pool: { async connect() { return ledgerClient(state); } },
    readPool: state,
    async readCatalog() { return byId; },
    async readCourses(ids) { return ids.map(id => byId[id]); },
    async attachGoogleNarration(saved) {
      state.events.push('attach');
      state.attached.push(saved.id);
      return true;
    },
  };
}

function ledgerClient(state) {
  state.reasonTotals = state.reasonTotals || { new: 0, revision: 0 };
  return {
    release() {},
    async query(sql, params) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] };
      if (sql.includes('pg_advisory_unlock')) return { rows: [] };
      if (sql.includes('CREATE TABLE')) return { rows: [] };
      if (sql.includes("to_regclass('wavenet_usage_reason')")) return { rows: [{ ready: true }] };
      if (sql.includes("to_regclass('wavenet_usage')")) return { rows: [{ ready: true }] };
      if (sql.includes('SELECT reason, characters FROM wavenet_usage_reason')) {
        return {
          rows: Object.entries(state.reasonTotals)
            .filter(([, value]) => value)
            .map(([reason, characters]) => ({ reason, characters })),
        };
      }
      if (sql.includes('SELECT characters FROM wavenet_usage')) {
        return { rows: state.used == null ? [] : [{ characters: state.used }] };
      }
      if (sql.includes('INSERT INTO wavenet_usage VALUES')) {
        state.events.push('charge');
        state.charged += params[1];
        state.used = (state.used || 0) + params[1];
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO wavenet_usage_reason')) {
        state.events.push('reason:' + params[1]);
        state.reasonTotals[params[1]] = (state.reasonTotals[params[1]] || 0) + params[2];
        return { rows: [] };
      }
      throw new Error(sql);
    },
  };
}

function memoryStore(state) {
  const objects = new Map();
  return {
    kind: 'spaces',
    async probePrivacy() { return { anonymousDenied: true, probeExists: true }; },
    async has(file) { return objects.has(file); },
    async hasAll(files) { return files.every(file => objects.has(file)); },
    async put(file, body) {
      state.events.push('put');
      objects.set(file, body);
      state.puts.push(file);
    },
    async head(file) {
      const body = objects.get(file);
      return body ? { size: body.length } : null;
    },
    async writeLedger(record) { state.ledger = record; },
  };
}

function installFetch(synthesize) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes('oauth2.googleapis.com/token')) {
      return { ok: true, status: 200, async json() { return { access_token: 'ya29.test', expires_in: 3600 }; } };
    }
    if (target.includes('texttospeech.googleapis.com')) {
      const result = await synthesize(calls.filter(call => call.url.includes('texttospeech')).length, init);
      if (result instanceof Error || (result && result.name === 'TimeoutError')) throw result;
      return result;
    }
    throw new Error('unexpected url ' + target);
  };
  return calls;
}

function httpError(status, body) {
  return {
    ok: false,
    status,
    async text() { return body; },
    async json() { return JSON.parse(body); },
  };
}

function audioResponse() {
  return {
    ok: true,
    status: 200,
    async json() { return { audioContent: Buffer.from('mp3').toString('base64') }; },
  };
}

function ttsCalls(calls) {
  return calls.filter(call => call.url.includes('texttospeech.googleapis.com'));
}

async function runBatch(state, courses, cap, lines, extra = {}) {
  const result = await runWaveNetBatch(storageFor(courses, state), () => true, cap, undefined, {
    store: memoryStore(state),
    now: midMonth,
    sleep: ms => { state.waits.push(ms); },
    random: () => 1,
    log: line => lines.push(JSON.parse(line)),
    ...extra,
  });
  return result;
}

describe('WaveNet synthesis retries', { concurrency: 1 }, () => {
  let savedFetch;
  let savedKey;

  before(() => {
    savedFetch = globalThis.fetch;
    savedKey = process.env.GOOGLE_TTS_SERVICE_ACCOUNT_JSON;
    process.env.GOOGLE_TTS_SERVICE_ACCOUNT_JSON = credentials;
  });

  after(() => {
    globalThis.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.GOOGLE_TTS_SERVICE_ACCOUNT_JSON;
    else process.env.GOOGLE_TTS_SERVICE_ACCOUNT_JSON = savedKey;
  });

  test('backoff stays near 2s and never passes 20s, and only transient failures retry', () => {
    assert.equal(WAVENET_SYNTHESIS_ATTEMPTS, 4);
    assert.equal(waveNetRetryDelayMs(0, () => 0), 1_500);
    assert.equal(waveNetRetryDelayMs(0, () => 1), 2_500);
    assert.equal(waveNetRetryDelayMs(1, () => 1), 5_000);
    assert.equal(waveNetRetryDelayMs(2, () => 1), 10_000);
    assert.equal(waveNetRetryDelayMs(4, () => 1), 20_000);
    for (let index = 0; index < 6; index++) {
      assert.ok(waveNetRetryDelayMs(index, () => 0) <= 20_000);
      assert.ok(waveNetRetryDelayMs(index, () => 1) <= 20_000);
    }
    assert.equal(waveNetSynthesisTransient(timeoutError()), true);
    assert.equal(waveNetSynthesisTransient(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })), true);
    assert.equal(waveNetSynthesisTransient({ status: 429 }), true);
    assert.equal(waveNetSynthesisTransient({ status: 503 }), true);
    assert.equal(waveNetSynthesisTransient({ status: 400 }), false);
    assert.equal(waveNetSynthesisTransient({ status: 401, auth: true }), false);
    assert.equal(waveNetSynthesisTransient({ status: 403, auth: true }), false);
    assert.equal(waveNetSynthesisTransient({ status: 429, quota: true }), false);
    assert.equal(waveNetSynthesisTransient(new Error('Google narration request budget exceeded')), false);
    assert.equal(waveNetSynthesisTransient(new Error('Google narration synthesis failed')), false);
  });

  test('a timeout followed by success retries, charges each attempt, and publishes', async () => {
    const calls = installFetch(attempt => (attempt === 1 ? timeoutError() : audioResponse()));
    const state = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const lines = [];
    const result = await runBatch(state, [course('anger', text)], 50_000, lines);
    assert.equal(result, undefined);
    assert.equal(ttsCalls(calls).length, 2);
    assert.equal(state.events.filter(event => event === 'charge').length, 2);
    assert.equal(state.charged, bytes * 2);
    assert.deepEqual(state.waits, [waveNetRetryDelayMs(0, () => 1)]);
    assert.deepEqual(state.attached, ['anger']);
    assert.equal(state.puts.length, 1);
    assert.equal(state.ledger.characters, bytes * 2);
    assert.equal(state.ledger.ceiling, 3_600_000);
    assert.equal(lines.some(line => line.error), false);
    assert.equal(lines.at(-1).ledger.characters, bytes * 2);
  });

  test('persistent timeouts exhaust four attempts, log the error and ledger, and do not publish', async () => {
    const calls = installFetch(() => timeoutError());
    const state = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const lines = [];
    const result = await runBatch(state, [course('anger', text), course('later', 'Second course.')], 50_000, lines);
    assert.deepEqual(result, { ok: false });
    assert.equal(ttsCalls(calls).length, WAVENET_SYNTHESIS_ATTEMPTS);
    assert.equal(state.events.filter(event => event === 'charge').length, 4);
    assert.equal(state.charged, bytes * 4);
    assert.equal(state.waits.length, 3);
    assert.deepEqual(state.puts, []);
    assert.deepEqual(state.attached, []);
    const failure = lines.find(line => line.error);
    assert.equal(failure.error, 'wavenet synthesis failed');
    assert.equal(failure.course, 'anger');
    assert.equal(failure.attempts, 4);
    assert.equal(failure.reason, 'timeout');
    assert.equal(lines.some(line => line.published || line.course === 'later' || line.deferred === 'later'), false);
    assert.equal(lines.at(-1).ledger.characters, bytes * 4);
    assert.ok(lines.findIndex(line => line.error) < lines.findIndex(line => line.ledger));
  });

  test('a finished clip stays stored and the course is not attached when a later clip gives up', async () => {
    const first = 'First lesson.';
    const calls = installFetch(attempt => (attempt === 1 ? audioResponse() : timeoutError()));
    const state = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const lines = [];
    const lesson = course('anger', first);
    lesson.lessons.push({ narrationScript: text, text });
    const result = await runBatch(state, [lesson], 50_000, lines);
    assert.deepEqual(result, { ok: false });
    assert.equal(ttsCalls(calls).length, 1 + WAVENET_SYNTHESIS_ATTEMPTS);
    assert.deepEqual(state.puts, [waveNetTrack(lesson.lessons[0]).file]);
    assert.deepEqual(state.attached, []);
    assert.equal(state.charged, Buffer.byteLength(first) + bytes * 4);
    assert.equal(lines.at(-1).ledger.characters, state.charged);
  });

  test('HTTP 400 does not retry', async () => {
    const calls = installFetch(() => httpError(400, '{"error":{"message":"Invalid input"}}'));
    const state = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const lines = [];
    const result = await runBatch(state, [course('anger', text)], 50_000, lines);
    assert.deepEqual(result, { ok: false });
    assert.equal(ttsCalls(calls).length, 1);
    assert.deepEqual(state.waits, []);
    assert.equal(state.events.filter(event => event === 'charge').length, 1);
    assert.equal(state.charged, bytes);
    assert.deepEqual(state.attached, []);
    assert.equal(lines.find(line => line.error).reason, 'http-400');
    assert.equal(lines.find(line => line.error).attempts, 1);
    assert.equal(lines.at(-1).ledger.characters, bytes);
  });

  test('HTTP 429 retries and a hard quota 429 does not', async () => {
    const rate = installFetch(attempt => (attempt === 1
      ? httpError(429, '{"error":{"message":"Quota exceeded for quota metric requests per minute"}}')
      : audioResponse()));
    const rateState = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const rateLines = [];
    const rateResult = await runBatch(rateState, [course('anger', text)], 50_000, rateLines);
    assert.equal(rateResult, undefined);
    assert.equal(ttsCalls(rate).length, 2);
    assert.equal(rateState.charged, bytes * 2);
    assert.deepEqual(rateState.attached, ['anger']);

    const hard = installFetch(() => httpError(429, '{"error":{"message":"Quota exceeded for quota metric Characters and limit Characters per day"}}'));
    const hardState = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const hardLines = [];
    const hardResult = await runBatch(hardState, [course('anger', text)], 50_000, hardLines);
    assert.deepEqual(hardResult, { ok: false });
    assert.equal(ttsCalls(hard).length, 1);
    assert.deepEqual(hardState.waits, []);
    assert.equal(hardState.charged, bytes);
    assert.equal(hardLines.find(line => line.error).reason, 'quota');
    assert.deepEqual(hardState.attached, []);
  });

  test('the next attempt is not sent when it would pass the ceiling', async () => {
    const calls = installFetch(() => timeoutError());
    const state = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const lines = [];
    const result = await runBatch(state, [course('anger', text)], bytes, lines);
    assert.deepEqual(result, { ok: false });
    assert.equal(ttsCalls(calls).length, 1);
    assert.equal(state.events.filter(event => event === 'charge').length, 1);
    assert.equal(state.charged, bytes);
    assert.deepEqual(state.waits, []);
    assert.deepEqual(state.attached, []);
    assert.deepEqual(state.puts, []);
    const deferred = lines.find(line => line.ceiling === true);
    assert.equal(deferred.deferred, 'anger');
    assert.equal(deferred.attempt, 2);
    assert.equal(deferred.characters, bytes);
    assert.equal(deferred.batchUsage, bytes);
    assert.equal(lines.some(line => line.error), false);
    assert.equal(lines.at(-1).ledger.characters, bytes);
  });

  test('Chirp synthesis stays a single request', async () => {
    const calls = installFetch(() => httpError(500, '{"error":{"message":"backend"}}'));
    const synthesize = configureChirpAudio({
      ENABLE_GOOGLE_NARRATION: 'true',
      GOOGLE_TTS_SERVICE_ACCOUNT_JSON: credentials,
    });
    await assert.rejects(() => synthesize('Hello there.', 'en', 'Aoede'), /Google narration synthesis failed/);
    assert.equal(ttsCalls(calls).length, 1);
  });

  test('billing-disabled and Quota project blocked stop without a retry', async () => {
    const reasonBody = JSON.stringify({
      error: {
        code: 429,
        message: 'The request could not be completed',
        errors: [{ reason: 'BILLING_DISABLED', domain: 'usageLimits' }],
      },
    });
    const blocked = installFetch(() => httpError(429, reasonBody));
    const blockedState = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const blockedLines = [];
    const blockedResult = await runBatch(blockedState, [course('anger', text)], 50_000, blockedLines);
    assert.deepEqual(blockedResult, { ok: false });
    assert.equal(ttsCalls(blocked).length, 1);
    assert.deepEqual(blockedState.waits, []);
    assert.equal(blockedLines.find(line => line.error).reason, 'quota');

    const message = installFetch(() => httpError(503, '{"error":{"message":"Quota project blocked"}}'));
    const messageState = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const messageLines = [];
    const messageResult = await runBatch(messageState, [course('anger', text)], 50_000, messageLines);
    assert.deepEqual(messageResult, { ok: false });
    assert.equal(ttsCalls(message).length, 1);
    assert.deepEqual(messageState.waits, []);
    assert.equal(messageLines.find(line => line.error).reason, 'quota');

    const prose = installFetch(() => httpError(429, '{"error":{"message":"Project billing disabled for this account"}}'));
    const proseState = { events: [], puts: [], attached: [], waits: [], charged: 0, used: 0 };
    const proseLines = [];
    const proseResult = await runBatch(proseState, [course('anger', text)], 50_000, proseLines);
    assert.deepEqual(proseResult, { ok: false });
    assert.equal(ttsCalls(prose).length, 1);
    assert.equal(proseLines.find(line => line.error).reason, 'quota');
  });

  test('the wavenet command exits non-zero when synthesis fails or a course is deferred', () => {
    const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
    const block = server.slice(server.indexOf("if (command === 'wavenet'"), server.indexOf("app.disable('x-powered-by')"));
    assert.match(block, /const result = await runWaveNetBatch/);
    assert.match(block, /if \(result\?\.ok === false\) exitCode = 1/);
    assert.match(block, /process\.exit\(exitCode\)/);
    assert.equal(block.includes('process.exit(0)'), false);
  });
});

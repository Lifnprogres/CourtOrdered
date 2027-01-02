import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  WAVENET_MONTHLY_CEILING, boundedWaveNetCap, isRegulatedNarrationCourse, narrationLengthAllowed,
  planNarrationMonths, prepareNarrationCourses, runWaveNetBatch, runWaveNetMigrate, runWaveNetStatus,
  waveNetTrack, wavenetCap, wavenetMonthBlackout,
} from '../wavenet-batch.mjs';

const root = path.resolve(import.meta.dirname, '..');
const midMonth = () => new Date('2026-06-15T12:00:00Z');

function course(id, hours, text, category = 'Anger Management') {
  return { id, title: id, hours, category, lessons: [{ narrationScript: text, text }] };
}

function storageFor(courses, extras = {}) {
  const byId = Object.fromEntries(courses.map(item => [item.id, item]));
  const client = extras.client || { async query() { return { rows: [] }; }, release() {} };
  return {
    pool: { async connect() { return client; } },
    readPool: client,
    async readCatalog() { return byId; },
    async readCourses(ids) { return ids.map(id => byId[id]); },
    async attachGoogleNarration(course, files) {
      extras.events?.push('attach');
      extras.attached?.push({ id: course.id, files });
      return true;
    },
  };
}

function ledgerClient(state) {
  state.reasonTotals = state.reasonTotals || { new: 0, revision: 0 };
  return {
    release() {},
    async query(text, params) {
      state.sql.push(text);
      if (text.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] };
      if (text.includes('pg_advisory_unlock')) return { rows: [] };
      if (text.includes('CREATE TABLE')) return { rows: [] };
      if (text.includes("to_regclass('wavenet_usage_reason')")) return { rows: [{ ready: true }] };
      if (text.includes("to_regclass('wavenet_usage')")) return { rows: [{ ready: true }] };
      if (text.includes('SELECT reason, characters FROM wavenet_usage_reason')) {
        return {
          rows: Object.entries(state.reasonTotals)
            .filter(([, value]) => value)
            .map(([reason, characters]) => ({ reason, characters })),
        };
      }
      if (text.includes('SELECT characters FROM wavenet_usage')) {
        return { rows: state.used == null ? [] : [{ characters: state.used }] };
      }
      if (text.includes('INSERT INTO wavenet_usage VALUES')) {
        state.events.push('charge');
        state.used = (state.used || 0) + params[1];
        return { rows: [] };
      }
      if (text.includes('INSERT INTO wavenet_usage_reason')) {
        state.events.push('reason:' + params[1]);
        state.reasons.push(params);
        state.reasonTotals[params[1]] = (state.reasonTotals[params[1]] || 0) + params[2];
        return { rows: [] };
      }
      throw new Error(text);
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
      if (state.failPut) throw new Error('Narration storage PUT failed (500)');
      objects.set(file, body);
      state.puts.push(file);
    },
    async head(file) {
      state.events.push('head');
      const body = objects.get(file);
      return body ? { size: body.length } : null;
    },
    async writeLedger(record) { state.ledger = record; },
    async stats() { return { files: objects.size, bytes: [...objects.values()].reduce((sum, body) => sum + body.length, 0) }; },
  };
}

test('the monthly ceiling cannot be raised by a flag or an env var', () => {
  assert.equal(WAVENET_MONTHLY_CEILING, 3_600_000);
  process.env.WAVENET_MONTHLY_CEILING = '9000000';
  try {
    assert.equal(wavenetCap(0), 0);
    assert.equal(boundedWaveNetCap(1_000), 1_000);
    assert.equal(wavenetCap(WAVENET_MONTHLY_CEILING), WAVENET_MONTHLY_CEILING);
    assert.throws(() => wavenetCap(3_600_001), /Invalid WaveNet character cap/);
    assert.throws(() => boundedWaveNetCap(4_000_000), /Invalid WaveNet character cap/);
  } finally {
    delete process.env.WAVENET_MONTHLY_CEILING;
  }
  const source = fs.readFileSync(path.join(root, 'wavenet-batch.mjs'), 'utf8');
  assert.equal(source.includes('WAVENET_MONTHLY_CEILING'), true);
  assert.equal(source.includes('process.env.WAVENET'), false);
  assert.equal(source.includes('BEGIN'), false);
  assert.equal(source.includes('pg_try_advisory_lock(721514)'), true);
  assert.equal(source.includes('pg_advisory_lock(721514)'), false);
});

test('courses run shortest first, regulated last within the hour, and stop at 8 hours', () => {
  assert.equal(narrationLengthAllowed(1), true);
  assert.equal(narrationLengthAllowed(6), true);
  assert.equal(narrationLengthAllowed(8), true);
  assert.equal(narrationLengthAllowed(9), false);
  assert.equal(narrationLengthAllowed(0.5), false);
  const rows = [
    course('hour-2', 2, 'z'),
    course('dui', 1, 'ddddd', 'DUI/DWI Awareness (Education Only)'),
    course('long-1', 1, 'bbbb'),
    course('hour-8', 8, 'eight'),
    course('dv', 1, 'c', 'Domestic Violence Awareness (Education Only)'),
    course('hour-9', 9, 'too-long'),
    course('hour-6', 6, 'sixsix'),
    course('short-1', 1, 'aa'),
    course('half', 0.5, 'nope'),
    course('alcohol', 2, 'a', 'Alcohol Awareness'),
    course('substance', 6, 'ab', 'Substance Abuse Education'),
    course('use', 6, 'u', 'Substance use education'),
  ];
  assert.equal(isRegulatedNarrationCourse(rows[1]), true);
  assert.equal(isRegulatedNarrationCourse(course('use-dash', 1, 'u', 'substance-use')), true);
  assert.equal(isRegulatedNarrationCourse(course('calm', 1, 'hello')), false);
  const ordered = prepareNarrationCourses(rows).map(item => item.id);
  assert.deepEqual(ordered, ['short-1', 'long-1', 'dv', 'dui', 'hour-2', 'alcohol', 'hour-6', 'use', 'substance', 'hour-8']);
  const packed = planNarrationMonths([
    course('a', 1, 'abcdef'),
    course('b', 1, 'abcdef'),
  ], 10);
  assert.equal(packed[0].month, 1);
  assert.equal(packed[0].monthCharacters, 6);
  assert.equal(packed[1].month, 2);
  assert.equal(packed[1].ceiling, 10);
  assert.equal(planNarrationMonths([course('big', 1, 'abcdef')], 5)[0].deferred, true);
});

test('dry run prints characters and the month fill without spending', async () => {
  const rows = [
    course('hour-8', 8, 'eight'),
    course('hour-6', 6, 'six'),
    course('hour-9', 9, 'nope'),
    course('short-1', 1, 'aa'),
    course('dv', 1, 'c', 'Domestic Violence Awareness (Education Only)'),
  ];
  const lines = [];
  const planned = await runWaveNetBatch(storageFor(rows), () => true, 0, undefined, {
    now: () => new Date('2026-12-01T00:00:00Z'),
    log: line => lines.push(JSON.parse(line)),
  });
  assert.equal(planned, undefined);
  assert.deepEqual(lines.map(line => line.id), ['short-1', 'dv', 'hour-6', 'hour-8']);
  assert.equal(lines[0].characters, Buffer.byteLength('aa'));
  assert.equal(lines[0].month, 1);
  assert.equal(lines[0].ceiling, 3_600_000);
  assert.equal(lines[1].regulated, true);
  assert.equal(lines.every(line => line.monthCharacters <= 3_600_000), true);
});

test('dry run shows what is left to generate, and null when the store cannot be read', async () => {
  const rows = [course('done', 1, 'Stored.'), course('open', 2, 'Not stored yet.')];
  const stored = new Set([waveNetTrack(rows[0].lessons[0]).file]);
  const store = {
    async hasAll(files) { return files.every(file => stored.has(file)); },
    async head(file) { return stored.has(file) ? { size: 3 } : null; },
  };
  const run = async options => {
    const lines = [];
    await runWaveNetBatch(storageFor(rows), () => true, 0, undefined, { ...options, log: line => lines.push(JSON.parse(line)) });
    return lines;
  };
  const left = Buffer.byteLength('Not stored yet.');
  const lines = await run({ store });
  assert.deepEqual(lines.map(line => [line.id, line.remaining, line.remainingTotal]), [['done', 0, 0], ['open', left, left]]);
  const unread = await run({ store: { async head() { throw new Error('offline'); } } });
  assert.deepEqual(unread.map(line => [line.remaining, line.remainingTotal]), [[null, null], [null, null]]);
  assert.deepEqual((await run({ requested: ['open', 'typo'] }))[0], { notEligible: ['typo'] });
});

test('a spending run with an ID that is not eligible stops before any charge', async () => {
  const state = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [] };
  const storage = storageFor([course('anger', 1, 'Count to three.')], state);
  storage.pool = { async connect() { return ledgerClient(state); } };
  await assert.rejects(runWaveNetBatch(storage, () => true, 50_000, undefined, {
    store: memoryStore(state),
    synthesize: async () => { throw new Error('synthesizer should not run'); },
    now: midMonth,
    requested: ['anger', 'angr'],
    log() {},
  }), /not eligible/);
  assert.equal(state.used, 0);
  assert.deepEqual(state.events, []);
});

test('status and spending reject missing, public, ambiguous or failed probes before any charge', async () => {
  for (const probePrivacy of [undefined, async () => null, async () => ({}),
    async () => ({ anonymousDenied: false, probeExists: true }),
    async () => ({ anonymousDenied: 'true', probeExists: true }),
    async () => ({ anonymousDenied: true, probeExists: false }),
    async () => ({ anonymousDenied: true }), async () => { throw new Error('offline'); }]) {
    const state = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [] };
    const storage = storageFor([course('first', 1, 'Only a fixture.')], state);
    storage.pool = { async connect() { return ledgerClient(state); } };
    const store = { ...memoryStore(state), probePrivacy };
    const options = { store, now: midMonth, log() {}, synthesize: async () => assert.fail('unexpected call') };
    await assert.rejects(runWaveNetStatus(storage, store, options), /storage check inconclusive/);
    await assert.rejects(runWaveNetBatch(storage, () => true, 50000, undefined, options), /storage check inconclusive/);
    assert.equal(state.used, 0);
    assert.deepEqual(state.events, []);
    assert.deepEqual(state.attached, []);
  }
});

test('invalid stored sizes and empty synthesis stop before writes or attachment', async () => {
  for (const meta of [{ size: 0 }, { size: -1 }, {}, null]) {
    const state = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [] };
    const storage = storageFor([course('first', 1, 'First.'), course('later', 2, 'Later.')], state);
    storage.pool = { async connect() { return ledgerClient(state); } };
    const store = { ...memoryStore(state), async head() { return meta; } };
    let calls = 0;
    const lines = [];
    const result = await runWaveNetBatch(storage, () => true, 50000, undefined, {
      store, now: midMonth, synthesize: async () => { calls++; return Buffer.alloc(0); },
      log: line => lines.push(JSON.parse(line)),
    });
    assert.deepEqual(result, { ok: false });
    assert.equal(calls, meta === null ? 1 : 0);
    assert.equal(state.used, meta === null ? Buffer.byteLength('First.') : 0);
    assert.deepEqual(state.puts, []);
    assert.deepEqual(state.attached, []);
    assert.deepEqual(lines.filter(l => l.outcome).map(l => l.outcome),
      [meta === null ? 'emptyAudio' : 'storageCheckFailed', 'notReached']);
  }
});

test('every course gets one closing outcome, and only a fully published run succeeds', async () => {
  const text = 'Count to three.';
  const run = async ({ rows, attach, failPut, cap = 50_000, trial, synthesize = async () => Buffer.from('mp3') }) => {
    const state = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [], failPut };
    const storage = storageFor(rows, state);
    storage.pool = { async connect() { return ledgerClient(state); } };
    if (attach) storage.attachGoogleNarration = attach;
    const lines = [];
    let result, error;
    try {
      result = await runWaveNetBatch(storage, () => true, cap, trial, {
        store: memoryStore(state), synthesize, now: midMonth, sleep: async () => {}, log: line => lines.push(JSON.parse(line)),
      });
    } catch (caught) { error = caught; }
    return { result, error, outcomes: lines.filter(line => line.outcome).map(line => [line.id, line.outcome]) };
  };
  const good = course('good', 2, 'Second course.');
  assert.deepEqual(await run({ rows: [course('first', 1, text), good] }),
    { result: undefined, error: undefined, outcomes: [['first', 'published'], ['good', 'published']] });
  const blank = await run({ rows: [course('blank', 1, '   '), good] });
  assert.deepEqual(blank.result, { ok: false });
  assert.deepEqual(blank.outcomes, [['blank', 'lessonWithoutText'], ['good', 'published']]);
  const unstored = await run({ rows: [course('first', 1, text)], failPut: true });
  assert.deepEqual(unstored.result, { ok: false });
  assert.deepEqual(unstored.outcomes, [['first', 'putFailed']]);
  const changed = await run({ rows: [course('first', 1, text), good], attach: async item => item.id !== 'first' });
  assert.deepEqual(changed.result, { ok: false });
  assert.deepEqual(changed.outcomes, [['first', 'changedDuringGeneration'], ['good', 'published']]);
  const full = await run({ rows: [course('first', 1, text), good], cap: Buffer.byteLength(text) });
  assert.deepEqual(full.result, { ok: false });
  assert.deepEqual(full.outcomes, [['first', 'published'], ['good', 'stopped']]);
  const broken = await run({ rows: [course('first', 1, text), good], attach: async () => { throw new Error('write failed'); } });
  assert.match(broken.error.message, /write failed/);
  assert.deepEqual(broken.outcomes, [['first', 'stopped'], ['good', 'notReached']]);
  const demo = { title: 'Demo', lessons: [{ text }] };
  assert.equal((await run({ rows: [], trial: demo })).result, undefined);
  assert.deepEqual((await run({ rows: [], trial: demo, failPut: true })).result, { ok: false });
});

test('a spending run charges, stores, verifies, then attaches', async () => {
  const state = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [] };
  const lesson = course('anger', 1, 'Count to three.');
  const storage = storageFor([lesson], state);
  storage.pool = { async connect() { return ledgerClient(state); } };
  await runWaveNetBatch(storage, () => true, 50_000, undefined, {
    store: memoryStore(state),
    synthesize: async () => Buffer.from('mp3'),
    now: midMonth,
    log() {},
  });
  assert.deepEqual(state.events.slice(0, 6), ['head', 'charge', 'reason:new', 'put', 'head', 'attach']);
  const file = waveNetTrack(lesson.lessons[0]).file;
  assert.deepEqual(state.attached[0].files, [file]);
  assert.equal(state.events.indexOf('put') < state.events.indexOf('attach'), true);
  assert.equal(state.ledger.characters, Buffer.byteLength('Count to three.'));
  assert.equal(state.ledger.reasons.new > 0, true);
  assert.equal(state.ledger.ceiling, 3_600_000);
});

test('the ceiling, a failed put, and a revised script stay inside the ledger', async () => {
  const blocked = { sql: [], events: [], reasons: [], puts: [], used: WAVENET_MONTHLY_CEILING, attached: [] };
  const storage = storageFor([course('anger', 1, 'More text')], blocked);
  storage.pool = { async connect() { return ledgerClient(blocked); } };
  const lines = [];
  const blockedResult = await runWaveNetBatch(storage, () => true, WAVENET_MONTHLY_CEILING, undefined, {
    store: memoryStore(blocked),
    synthesize: async () => { throw new Error('synthesizer should not run'); },
    now: midMonth,
    log: line => lines.push(JSON.parse(line)),
  });
  assert.deepEqual(blockedResult, { ok: false });
  assert.equal(lines.some(line => line.deferred === 'anger'), true);
  assert.ok(lines.findIndex(line => line.deferred === 'anger') < lines.findIndex(line => line.ledger));
  assert.equal(blocked.attached.length, 0);
  assert.equal(blocked.events.includes('put'), false);

  const failed = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [], failPut: true };
  const failedStorage = storageFor([course('anger', 1, 'Keep the reference off.')], failed);
  failedStorage.pool = { async connect() { return ledgerClient(failed); } };
  await runWaveNetBatch(failedStorage, () => true, 10_000, undefined, {
    store: memoryStore(failed),
    synthesize: async () => Buffer.from('mp3'),
    now: midMonth,
    log() {},
  });
  assert.equal(failed.attached.length, 0);
  assert.equal(failed.events.includes('attach'), false);
  assert.equal(failed.events.filter(event => event === 'put').length, 3);

  const previous = waveNetTrack({ narrationScript: 'Old script.' }).file;
  const revisedCourse = course('anger', 2, 'New script.');
  revisedCourse.lessons[0].narration = { googleFemale: previous };
  const revised = { sql: [], events: [], reasons: [], puts: [], used: 0, attached: [] };
  const revisedStorage = storageFor([revisedCourse], revised);
  revisedStorage.pool = { async connect() { return ledgerClient(revised); } };
  await runWaveNetBatch(revisedStorage, () => true, 10_000, undefined, {
    store: memoryStore(revised),
    synthesize: async () => Buffer.from('mp3'),
    now: midMonth,
    log() {},
  });
  const next = waveNetTrack(revisedCourse.lessons[0]).file;
  assert.notEqual(next, previous);
  assert.deepEqual(revised.puts, [next]);
  assert.equal(revised.reasons.some(params => params[1] === 'revision'), true);
  assert.deepEqual(revised.attached[0].files, [next]);
});

test('the batch ledger and wavenet-status report the same month rows', async () => {
  const script = 'Count to three.';
  const state = {
    sql: [], events: [], reasons: [], puts: [], attached: [],
    used: 1000,
    reasonTotals: { new: 700, revision: 40 },
  };
  const storage = storageFor([course('anger', 1, script)], state);
  storage.pool = { async connect() { return ledgerClient(state); } };
  const lines = [];
  const result = await runWaveNetBatch(storage, () => true, 50_000, undefined, {
    store: memoryStore(state),
    synthesize: async () => Buffer.from('mp3'),
    now: midMonth,
    log: line => lines.push(JSON.parse(line)),
  });
  assert.equal(result, undefined);
  const charged = Buffer.byteLength(script);
  const ledger = lines.at(-1).ledger;
  assert.equal(ledger.characters, 1000 + charged);
  assert.equal(ledger.reasons.new, 700 + charged);
  assert.equal(ledger.reasons.revision, 40);

  const statusLines = [];
  await runWaveNetStatus({ readPool: ledgerClient(state) }, {
    kind: 'spaces',
    async probePrivacy() { return { anonymousDenied: true, probeExists: true }; },
    async stats() { return { files: 3, bytes: 9 }; },
  }, { now: midMonth, log: line => statusLines.push(JSON.parse(line)) });
  assert.equal(statusLines[0].month, ledger.month);
  assert.equal(statusLines[0].characters, ledger.characters);
  assert.deepEqual(statusLines[0].reasons, ledger.reasons);
});

test('the batch refuses the first and last 24 hours UTC', () => {
  assert.equal(wavenetMonthBlackout(new Date('2026-12-01T12:00:00Z')), true);
  assert.equal(wavenetMonthBlackout(new Date('2026-12-15T12:00:00Z')), false);
  assert.equal(wavenetMonthBlackout(new Date('2026-12-30T12:00:00Z')), false);
  assert.equal(wavenetMonthBlackout(new Date('2026-12-31T00:00:00Z')), true);
  assert.equal(wavenetMonthBlackout(new Date('2026-02-28T00:00:00Z')), true);
});

test('a blackout blocks a spending run and leaves the dry run available', async () => {
  await assert.rejects(
    () => runWaveNetBatch(storageFor([course('anger', 1, 'Hello')]), () => true, 1000, undefined, {
      now: () => new Date('2026-12-01T12:00:00Z'),
    }),
    /paused during the first and last 24 hours/,
  );
});

test('status and migrate stay read-sized and idempotent', async () => {
  const sql = [];
  const pool = {
    async query(text, params) {
      sql.push(text);
      assert.equal(/SELECT \*/.test(text), false);
      assert.equal(/SELECT audio\b/.test(text), false);
      if (text.includes("to_regclass('wavenet_usage_reason')")) return { rows: [{ ready: true }] };
      if (text.includes("to_regclass('wavenet_usage')")) return { rows: [{ ready: true }] };
      if (text.includes('SELECT characters FROM wavenet_usage')) return { rows: [{ characters: 120 }] };
      if (text.includes('FROM wavenet_usage_reason')) return { rows: [{ reason: 'new', characters: 120 }] };
      throw new Error(text);
    },
  };
  const lines = [];
  await runWaveNetStatus({ readPool: pool }, { kind: 'db', async probePrivacy() { return { anonymousDenied: true }; }, async stats() { return { files: 2, bytes: 40 }; } }, {
    now: midMonth, log: line => lines.push(JSON.parse(line)),
  });
  assert.deepEqual(lines[0], { storageCheck: 'databaseConnectivityOnly', month: '2026-06', characters: 120, reasons: { new: 120, revision: 0 }, files: 2, bytes: 40 });

  const file = 'wavenet-' + 'ab'.repeat(32) + '.mp3';
  const audio = Buffer.from('mp3!');
  const migrated = [];
  const migratePool = {
    async query(text, params) {
      sql.push(text);
      if (text.includes("to_regclass('course_mp3')")) return { rows: [{ ready: true }] };
      if (text.includes('octet_length(audio)')) return { rows: [{ file, bytes: audio.length }] };
      if (text === 'SELECT audio FROM course_mp3 WHERE file = $1') {
        assert.equal(params[0], file);
        return { rows: [{ audio }] };
      }
      throw new Error(text);
    },
  };
  let stored;
  const store = {
    kind: 'spaces',
    async head() { return stored ? { size: stored.length } : null; },
    async put(name, body) { stored = body; migrated.push(name); },
  };
  const dry = [];
  await runWaveNetMigrate({ readPool: migratePool }, store, { dryRun: true, log: line => dry.push(JSON.parse(line)) });
  assert.deepEqual(dry[0], { files: 1, bytes: audio.length });
  assert.equal(migrated.length, 0);
  assert.equal(sql.some(text => text === 'SELECT audio FROM course_mp3 WHERE file = $1'), false);
  const copied = [];
  await runWaveNetMigrate({ readPool: migratePool }, store, { log: line => copied.push(JSON.parse(line)) });
  assert.deepEqual(copied[0], { file, bytes: audio.length });
  assert.equal(Buffer.compare(stored, audio), 0);
  const again = [];
  await runWaveNetMigrate({ readPool: migratePool }, store, { log: line => again.push(JSON.parse(line)) });
  assert.deepEqual(again[0], { file, bytes: audio.length, skipped: true });
  assert.equal(migrated.length, 1);
  await assert.rejects(() => runWaveNetMigrate({ readPool: migratePool }, { kind: 'db' }), /AUDIO_STORE=spaces/);

  const backFile = 'wavenet-' + 'ef'.repeat(32) + '.mp3';
  const backAudio = Buffer.from('back');
  let reads = 0;
  const saved = new Map();
  const backPool = {
    async query(text, params) {
      if (text.includes('CREATE TABLE')) return { rows: [] };
      if (text.includes('octet_length(audio)::bigint AS bytes FROM course_mp3 WHERE file')) {
        const body = saved.get(params[0]);
        return { rows: body ? [{ bytes: body.length }] : [] };
      }
      if (text.includes('INSERT INTO course_mp3')) {
        saved.set(params[0], params[1]);
        return { rowCount: 1 };
      }
      throw new Error(text);
    },
  };
  const backStore = {
    kind: 'spaces',
    async list() { return [{ file: backFile, bytes: backAudio.length }]; },
    async read(name) { reads += 1; return name === backFile ? backAudio : null; },
    async stats() { return { files: 1, bytes: backAudio.length }; },
    async probePrivacy() { return { anonymousDenied: true }; },
  };
  const dryBack = [];
  await runWaveNetMigrate({ pool: backPool, readPool: backPool }, backStore, { toDb: true, dryRun: true, log: line => dryBack.push(JSON.parse(line)) });
  assert.equal(reads, 0);
  assert.equal(saved.size, 0);
  assert.deepEqual(dryBack[1], { file: backFile, bytes: backAudio.length });
  const copiedBack = [];
  await runWaveNetMigrate({ pool: backPool, readPool: backPool }, backStore, { toDb: true, log: line => copiedBack.push(JSON.parse(line)) });
  assert.deepEqual(copiedBack[0], { file: backFile, bytes: backAudio.length });
  assert.equal(Buffer.compare(saved.get(backFile), backAudio), 0);
  const skippedBack = [];
  await runWaveNetMigrate({ pool: backPool, readPool: backPool }, backStore, { toDb: true, log: line => skippedBack.push(JSON.parse(line)) });
  assert.deepEqual(skippedBack[0], { file: backFile, bytes: backAudio.length, skipped: true });
  const checked = [];
  await runWaveNetMigrate({ pool: backPool }, backStore, { check: true, log: line => checked.push(JSON.parse(line)) });
  assert.deepEqual(checked, [{ check: 'ok' }]);
  const publicStore = { ...backStore, async probePrivacy() { return { anonymousDenied: false }; } };
  const warned = [];
  await assert.rejects(
    () => runWaveNetMigrate({ pool: backPool }, publicStore, { check: true, log: line => warned.push(JSON.parse(line)) }),
    /SPACES_BUCKET allows anonymous access/,
  );
  assert.equal(JSON.stringify(warned).includes(backFile), false);
  assert.equal(JSON.stringify(warned).includes('private-probe'), false);
});

test('route modules do not call the Google synthesizer for stored playback', () => {
  assert.notEqual(process.env.ENABLE_GOOGLE_NARRATION, 'true');
  const store = fs.readFileSync(path.join(root, 'audio-store.mjs'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const batch = fs.readFileSync(path.join(root, 'wavenet-batch.mjs'), 'utf8');
  const headers = fs.readFileSync(path.join(root, 'src/security-headers.mjs'), 'utf8');
  assert.doesNotMatch(store, /texttospeech|configureChirpAudio|chirp-audio/);
  assert.doesNotMatch(server, /ENABLE_GOOGLE_NARRATION\s*=\s*'true'/);
  assert.doesNotMatch(server, /from '\.\/chirp-audio\.mjs'/);
  assert.doesNotMatch(batch, /from '\.\/chirp-audio\.mjs'/);
  assert.match(batch, /import\('\.\/chirp-audio\.mjs'\)/);
  assert.doesNotMatch(server, /signedUrl\(/);
  assert.doesNotMatch(server, /AUDIO_PUBLIC_BASE_URL/);
  assert.match(headers, /media-src 'self' blob:/);
  const playback = batch.slice(batch.indexOf('export async function availableTrialWaveNet'), batch.indexOf('async function missingTracks'));
  const sender = batch.slice(batch.indexOf('export async function sendWaveNetTrack'), batch.indexOf('export async function respondOrderAudio'));
  assert.doesNotMatch(playback + sender, /configureChirpAudio|texttospeech/);
  assert.match(server, /narrationLengthAllowed\(course\.hours\)/);
  assert.match(server, /o\.user!==req\.user\.id/);
});

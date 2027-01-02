import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createAudioStore } from './audio-store.mjs';
import { narrationSegments } from './src/chirp-narration.mjs';

export const WAVENET_MONTHLY_CEILING = 3_600_000;
export const WAVENET_SYNTHESIS_ATTEMPTS = 4;
const WAVENET_RETRY_BASE_MS = 2_000;
const WAVENET_RETRY_CAP_MS = 20_000;
const NETWORK_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNABORTED',
  'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
]);
const TRIAL_CACHE_MS = 30_000;
const trialReady = new Map();
const regulatedCourse = /domestic violence|\bdv\b|dui|dwi|substance abuse|substance[ -]?use|alcohol awareness/i;

export function clearTrialWaveNetCache() {
  trialReady.clear();
}

export function wavenetCap(cap) {
  return boundedWaveNetCap(cap);
}

export function boundedWaveNetCap(cap) {
  const value = Number(cap ?? 0);
  if (!Number.isSafeInteger(value) || value < 0 || value > WAVENET_MONTHLY_CEILING) {
    throw new Error('Invalid WaveNet character cap');
  }
  return value;
}

export function wavenetMonthBlackout(now = new Date()) {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const time = now.getTime();
  const day = 24 * 60 * 60 * 1000;
  return time < start + day || time >= next - day;
}

export function narrationLengthAllowed(hours) {
  return typeof hours === 'number' && Number.isFinite(hours) && hours >= 1 && hours <= 8;
}

export function isRegulatedNarrationCourse(course) {
  return regulatedCourse.test(`${course?.category || ''} ${course?.id || ''}`);
}

export function waveNetTrack(lesson) {
  const text = lesson?.narrationScript?.trim() || lesson?.text?.trim() || '';
  const digest = createHash('sha256').update('en-US-Wavenet-F\n' + text).digest('hex');
  return { text, file: 'wavenet-' + digest + '.mp3', lesson };
}

function waveNetSegments(transcript) {
  const segments = [];
  let pending = '';
  for (const { text } of narrationSegments(transcript)) {
    if (pending && Buffer.byteLength(pending) + Buffer.byteLength(text) > 4500) {
      segments.push(pending);
      pending = '';
    }
    pending += text;
  }
  if (pending) segments.push(pending);
  return segments;
}

export function narrationCharacters(course) {
  const unique = [...new Map((course.lessons || []).map(waveNetTrack).map(item => [item.file, item])).values()];
  return unique.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
}

export function prepareNarrationCourses(courses) {
  return courses.filter(course => narrationLengthAllowed(course.hours)).sort((left, right) =>
    left.hours - right.hours
    || Number(isRegulatedNarrationCourse(left)) - Number(isRegulatedNarrationCourse(right))
    || narrationCharacters(left) - narrationCharacters(right)
    || String(left.id || '').localeCompare(String(right.id || '')));
}

export function planNarrationMonths(courses, ceiling = WAVENET_MONTHLY_CEILING) {
  let month = 1;
  let used = 0;
  const placed = [];
  for (const course of courses) {
    const characters = narrationCharacters(course);
    if (characters > ceiling) {
      placed.push({ course, characters, month: null, deferred: true, ceiling });
      continue;
    }
    if (used > 0 && used + characters > ceiling) {
      month += 1;
      used = 0;
    }
    used += characters;
    placed.push({
      course, characters, month, monthCharacters: used, ceiling,
      regulated: isRegulatedNarrationCourse(course),
    });
  }
  return placed;
}

function narrationReason(lesson, file) {
  const current = lesson?.narration?.googleFemale;
  return typeof current === 'string' && current !== file ? 'revision' : 'new';
}

export async function availableTrialWaveNet(store, lessons, index) {
  if (!store || !lessons?.[index]) return null;
  const tracks = lessons.map(waveNetTrack);
  if (tracks.some(item => !item.text)) return null;
  const files = [...new Set(tracks.map(item => item.file))];
  const key = files.join('\n');
  const hit = trialReady.get(key);
  if (hit && hit.until > Date.now()) return tracks[index].file;
  if (!(await store.hasAll(files))) return null;
  trialReady.set(key, { until: Date.now() + TRIAL_CACHE_MS });
  return tracks[index].file;
}

async function missingTracks(store, tracks) {
  const unique = [...new Map(tracks.map(item => [item.file, item])).values()];
  const missing = [];
  for (const item of unique) {
    const meta = await store.head(item.file);
    if (meta === null) missing.push(item);
    else if (!Number.isSafeInteger(meta?.size) || meta.size <= 0) {
      throw new Error('Invalid stored narration size. Inspect the object before retrying.');
    }
  }
  return missing;
}

// Characters a run would still send to Google, before retries. Null means the stored files
// could not be checked, or a lesson has no text and the batch would skip the course.
async function remainingCharacters(store, course) {
  const tracks = (course.lessons || []).map(waveNetTrack);
  if (!store || !tracks.length || tracks.some(item => !item.text)) return null;
  try {
    return (await missingTracks(store, tracks)).reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
  } catch {
    return null;
  }
}

async function chargeUsage(client, month, bytes, reason) {
  await client.query(`INSERT INTO wavenet_usage VALUES ($1, $2)
    ON CONFLICT (month) DO UPDATE SET characters = wavenet_usage.characters + EXCLUDED.characters`, [month, bytes]);
  await client.query(`INSERT INTO wavenet_usage_reason (month, reason, characters) VALUES ($1, $2, $3)
    ON CONFLICT (month, reason) DO UPDATE SET characters = wavenet_usage_reason.characters + EXCLUDED.characters`, [month, reason, bytes]);
}

function abortedRequest(error, depth = 0) {
  if (!error || depth > 2) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  if (typeof error.message === 'string' && /aborted due to timeout/i.test(error.message)) return true;
  return abortedRequest(error.cause, depth + 1);
}

function networkFailure(error) {
  if (NETWORK_CODES.has(error?.code) || NETWORK_CODES.has(error?.cause?.code)) return true;
  return error?.name === 'TypeError' && /fetch failed|network/i.test(String(error?.message || ''));
}

// Timeouts, disconnects, 429, and 5xx can be retried. Other 4xx, auth, and quota cannot.
export function waveNetSynthesisTransient(error) {
  if (!error || typeof error !== 'object' || error.quota || error.auth) return false;
  if (/budget exceeded|quota exceeded/i.test(String(error.message || ''))) return false;
  const status = Number(error.status);
  if (Number.isInteger(status) && status >= 400) {
    return status === 429 || status >= 500;
  }
  return abortedRequest(error) || networkFailure(error);
}

export function waveNetRetryDelayMs(retryIndex, random = Math.random) {
  const exponential = Math.min(WAVENET_RETRY_CAP_MS, WAVENET_RETRY_BASE_MS * 2 ** retryIndex);
  const sample = Number(random());
  const unit = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0;
  return Math.min(WAVENET_RETRY_CAP_MS, Math.round(exponential * (0.75 + unit * 0.5)));
}

function synthesisFailureReason(error) {
  if (error?.quota || /budget exceeded|quota exceeded/i.test(String(error?.message || ''))) return 'quota';
  if (error?.auth || error?.status === 401 || error?.status === 403) return 'auth';
  if (abortedRequest(error)) return 'timeout';
  if (Number.isInteger(Number(error?.status)) && Number(error.status) >= 400) return 'http-' + error.status;
  if (networkFailure(error)) return 'network';
  return 'synthesis';
}

async function putVerified(store, file, body) {
  if (!body.length) throw new Error('Empty narration');
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await store.put(file, body);
      const head = await store.head(file);
      if (head && head.size === body.length) return;
      last = new Error('Narration object size mismatch');
    } catch (error) {
      last = error;
    }
    if (attempt < 3) await delay(attempt * 200);
  }
  throw last;
}

export async function runWaveNetBatch(storage, eligible, cap, trial, options = {}) {
  const limit = boundedWaveNetCap(cap);
  const log = options.log || (line => console.log(line));
  const now = options.now || (() => new Date());
  const sleep = options.sleep || delay;
  const random = options.random || Math.random;
  const courses = trial ? [trial] : await eligibleCourses(storage, eligible);
  const found = new Set(courses.map(course => course.id));
  const notEligible = trial ? [] : [...new Set(options.requested || [])].filter(id => !found.has(id));
  if (notEligible.length) {
    log(JSON.stringify({ notEligible }));
    if (limit > 0) throw new Error('A requested course ID is not eligible. Nothing was generated.');
  }
  if (limit === 0) {
    let remainingTotal = 0;
    for (const item of planNarrationMonths(courses)) {
      const remaining = await remainingCharacters(options.store, item.course);
      if (remaining === null) remainingTotal = null;
      else if (remainingTotal !== null) remainingTotal += remaining;
      log(JSON.stringify({
        course: item.course.title, id: item.course.id, hours: item.course.hours,
        characters: item.characters, regulated: item.regulated === true,
        month: item.month, monthCharacters: item.monthCharacters || 0,
        ceiling: WAVENET_MONTHLY_CEILING, deferred: item.deferred || undefined,
        remaining, remainingTotal,
      }));
    }
    return;
  }
  if (wavenetMonthBlackout(now())) throw new Error('WaveNet batch is paused during the first and last 24 hours of the UTC month');
  if (!storage.pool) throw new Error('Saved narration requires PostgreSQL');
  const store = options.store || createAudioStore(process.env, { pool: storage.pool, readPool: storage.readPool || storage.pool });
  await requireStorageCheck(store);
  const synthesize = options.synthesize || (await import('./chirp-audio.mjs')).configureChirpAudio(
    { ...process.env, GOOGLE_TTS_DAILY_CHARACTER_LIMIT: String(Math.max(3000, limit)) },
    { waveNet: true },
  );
  const client = await storage.pool.connect();
  try {
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_lock(721514) AS acquired');
    if (!lock.acquired) throw new Error('Another narration batch is running');
    await client.query(`CREATE TABLE IF NOT EXISTS course_mp3 (file text PRIMARY KEY, audio bytea NOT NULL);
      CREATE TABLE IF NOT EXISTS wavenet_usage (month text PRIMARY KEY, characters integer NOT NULL);
      CREATE TABLE IF NOT EXISTS wavenet_usage_reason (
        month text NOT NULL, reason text NOT NULL, characters integer NOT NULL, PRIMARY KEY (month, reason))`);
    const month = now().toISOString().slice(0, 7);
    const { rows } = await client.query('SELECT characters FROM wavenet_usage WHERE month = $1', [month]);
    let used = rows[0]?.characters ?? 0;
    let halt = false;
    // One closing line per course. Only 'published' is finished, so an exit status of 0 means every
    // course in this run has its narration attached (for the demo: stored).
    const outcomes = new Map(courses.map(course => [course, 'notReached']));
    // Each attempt is reserved before Google is called, including a retry, the same way a
    // single request is reserved. A timeout can still consume allowance. If a track fails
    // before its file is stored, those attempts stay on the ledger; a later run synthesizes
    // that track again and charges it again. That overcounts rather than undercounting.
    async function synthesizeCharged(text, reason, courseTitle) {
      const bytes = Buffer.byteLength(text);
      for (let attempt = 1; attempt <= WAVENET_SYNTHESIS_ATTEMPTS; attempt++) {
        if (used + bytes > limit || used + bytes > WAVENET_MONTHLY_CEILING) {
          log(JSON.stringify({ deferred: courseTitle, ceiling: true, characters: bytes, batchUsage: used, attempt }));
          return { stop: 'ceiling' };
        }
        await chargeUsage(client, month, bytes, reason);
        used += bytes;
        try {
          return { audio: await synthesize(text, 'en', 'F') };
        } catch (error) {
          const retry = attempt < WAVENET_SYNTHESIS_ATTEMPTS && waveNetSynthesisTransient(error);
          if (retry && (used + bytes > limit || used + bytes > WAVENET_MONTHLY_CEILING)) {
            log(JSON.stringify({ deferred: courseTitle, ceiling: true, characters: bytes, batchUsage: used, attempt: attempt + 1 }));
            return { stop: 'ceiling' };
          }
          if (retry) {
            await sleep(waveNetRetryDelayMs(attempt - 1, random));
            continue;
          }
          log(JSON.stringify({
            error: 'wavenet synthesis failed',
            course: courseTitle,
            attempts: attempt,
            reason: synthesisFailureReason(error),
          }));
          return { stop: 'failed' };
        }
      }
      return { stop: 'failed' };
    }
    try {
      courseLoop: for (const course of courses) {
        outcomes.set(course, 'stopped');
        const tracks = course.lessons.map(waveNetTrack);
        if (!tracks.length || tracks.some(item => !item.text)) {
          outcomes.set(course, 'lessonWithoutText');
          continue;
        }
        let missing;
        try { missing = await missingTracks(store, tracks); }
        catch {
          outcomes.set(course, 'storageCheckFailed');
          halt = true;
          break;
        }
        const characters = missing.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
        if (used + characters > limit && missing.length) {
          log(JSON.stringify({ deferred: course.title, characters, batchUsage: used }));
          halt = true;
          break;
        }
        let failed = false;
        for (const item of missing) {
          if (now().toISOString().slice(0, 7) !== month) throw new Error('Billing month changed. Recheck the allowance.');
          const reason = narrationReason(item.lesson, item.file);
          const chunks = [];
          for (const text of waveNetSegments(item.text)) {
            const outcome = await synthesizeCharged(text, reason, course.title);
            if (outcome.stop) {
              halt = true;
              break courseLoop;
            }
            if (!outcome.audio?.length) {
              outcomes.set(course, 'emptyAudio');
              halt = true;
              break courseLoop;
            }
            chunks.push(outcome.audio);
          }
          try {
            await putVerified(store, item.file, Buffer.concat(chunks));
          } catch {
            log(JSON.stringify({ putFailed: course.title, file: item.file }));
            failed = true;
            break;
          }
        }
        if (failed) {
          outcomes.set(course, 'putFailed');
          continue;
        }
        if (trial) {
          outcomes.set(course, 'published');
          log(JSON.stringify({ published: trial.title, characters, batchUsage: used }));
          break;
        }
        const published = await retryCourseWrite(() => storage.attachGoogleNarration(course, tracks.map(item => item.file)));
        outcomes.set(course, published ? 'published' : 'changedDuringGeneration');
        log(JSON.stringify(published
          ? { published: course.title, characters, batchUsage: used }
          : { changedDuringGeneration: course.title, batchUsage: used }));
      }
    } finally {
      for (const [course, outcome] of outcomes) log(JSON.stringify({ outcome, id: course.id, title: course.title }));
      // Same rows as wavenet-status. The in-memory counter only saw this process.
      const stored = await monthLedger(client, month);
      const ledger = { month, characters: stored.characters, reasons: stored.reasons, ceiling: WAVENET_MONTHLY_CEILING };
      log(JSON.stringify({ ledger }));
      if (typeof store.writeLedger === 'function') {
        await store.writeLedger(ledger).catch(() => log(JSON.stringify({ ledgerWriteFailed: true })));
      }
    }
    if (halt || [...outcomes.values()].some(outcome => outcome !== 'published')) return { ok: false };
  } finally {
    await client.query('SELECT pg_advisory_unlock(721514)').catch(() => {});
    client.release();
  }
}

async function eligibleCourses(storage, eligible) {
  const catalog = await storage.readCatalog();
  const ids = Object.entries(catalog).filter(([, course]) => eligible(course)).map(([id]) => id);
  const courses = await storage.readCourses(ids);
  return prepareNarrationCourses(courses.filter(eligible));
}

async function retryCourseWrite(update) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await update();
    } catch (error) {
      if (error.code !== '55P03' || attempt === 6) throw error;
      await delay(attempt * 500);
    }
  }
}

export async function sendWaveNetTrack(store, file, req, res) {
  const result = await store.stream(file, req.headers?.range);
  if (!result) return res.status(404).json({ error: 'Audio file missing' });
  res.type('audio/mpeg').set('Accept-Ranges', 'bytes');
  if (result.status === 416) return res.set('Content-Range', 'bytes */' + result.size).sendStatus(416);
  if (result.status === 206) {
    res.status(206).set('Content-Range', `bytes ${result.start}-${result.end}/${result.size}`);
    res.set('Content-Length', String(result.end - result.start + 1));
  } else if (!Buffer.isBuffer(result.body)) {
    res.set('Content-Length', String(result.size));
  }
  if (Buffer.isBuffer(result.body)) return res.send(result.body);
  await pipeline(result.body, res);
}

export async function respondOrderAudio(req, res, next, { order, store, sendFile }) {
  const voice = req.params.voice;
  if (!order?.paid || !['female', 'male', 'googleFemale'].includes(voice)) {
    return res.status(404).json({ error: 'Audio unavailable' });
  }
  const lesson = order.course.lessons[order.index];
  const file = (req.query.lang === 'es' ? lesson?.es : lesson)?.narration?.[voice];
  if (typeof file !== 'string' || !/^[a-zA-Z0-9_-]+\.(mp3|m4a|wav)$/.test(file)) {
    return res.status(404).json({ error: 'Audio unavailable' });
  }
  if (/^wavenet-[a-f0-9]{64}\.mp3$/.test(file)) return sendWaveNetTrack(store, file, req, res).catch(next);
  return sendFile(file);
}

export async function respondTrialWaveNet(req, res, next, { lessons, store }) {
  const index = Number(req.params.index);
  if (!Number.isInteger(index) || index < 0 || req.query.lang === 'es' || !lessons?.[index]) {
    return res.status(404).json({ error: 'Audio unavailable' });
  }
  try {
    const file = await availableTrialWaveNet(store, lessons, index);
    if (!file) return res.status(404).json({ error: 'Audio unavailable' });
    await sendWaveNetTrack(store, file, req, res);
  } catch (error) {
    next(error);
  }
}

async function monthLedger(pool, month) {
  const usage = await pool.query("SELECT to_regclass('wavenet_usage') IS NOT NULL AS ready");
  let characters = 0;
  if (usage.rows[0]?.ready) {
    const { rows } = await pool.query('SELECT characters FROM wavenet_usage WHERE month = $1', [month]);
    characters = rows[0]?.characters ?? 0;
  }
  const reasons = { new: 0, revision: 0 };
  const detail = await pool.query("SELECT to_regclass('wavenet_usage_reason') IS NOT NULL AS ready");
  if (detail.rows[0]?.ready) {
    const { rows } = await pool.query('SELECT reason, characters FROM wavenet_usage_reason WHERE month = $1', [month]);
    for (const row of rows) {
      const amount = Number(row.characters);
      reasons[row.reason] = Number.isFinite(amount) ? amount : 0;
    }
  }
  return { characters: Number(characters) || 0, reasons };
}

const PUBLIC_BUCKET_WARNING = 'SPACES_BUCKET allows anonymous access. The narration bucket must be private.';

async function warnIfPublic(store, log) {
  if (typeof store.probePrivacy !== 'function') return true;
  const result = await store.probePrivacy();
  if (result.anonymousDenied) return true;
  log(JSON.stringify({ warning: PUBLIC_BUCKET_WARNING }));
  return false;
}

// The database adapter confirms connectivity only. Its deployment and access controls
// still require independent operator verification. Never infer privacy from a missing object.
async function requireStorageCheck(store) {
  const refused = () => new Error('Narration storage check inconclusive. Stop and verify access.');
  if (!['spaces', 'db'].includes(store?.kind) || typeof store.probePrivacy !== 'function') throw refused();
  let result;
  try { result = await store.probePrivacy(); } catch { throw refused(); }
  if (result?.anonymousDenied !== true) throw refused();
  if (store.kind === 'spaces' && result.probeExists !== true) throw refused();
  return store.kind === 'spaces' ? 'existingProbeDeniedAnonymous' : 'databaseConnectivityOnly';
}

export async function runWaveNetStatus(storage, store, options = {}) {
  const log = options.log || (line => console.log(line));
  const pool = storage.pool || storage.readPool;
  if (!pool) throw new Error('WaveNet status requires PostgreSQL');
  const month = (options.now || (() => new Date()))().toISOString().slice(0, 7);
  const storageCheck = await requireStorageCheck(store);
  const ledger = await monthLedger(pool, month);
  const stored = await store.stats();
  log(JSON.stringify({ storageCheck, month, characters: ledger.characters, reasons: ledger.reasons, files: stored.files, bytes: stored.bytes }));
}

async function copySpacesToDb(write, read, store, log, dryRun) {
  const entries = await store.list();
  const bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  if (dryRun) {
    log(JSON.stringify({ files: entries.length, bytes, toDb: true }));
    for (const entry of entries) log(JSON.stringify({ file: entry.file, bytes: entry.bytes }));
    return;
  }
  await write.query('CREATE TABLE IF NOT EXISTS course_mp3 (file text PRIMARY KEY, audio bytea NOT NULL)');
  for (const entry of entries) {
    const existing = await read.query('SELECT octet_length(audio)::bigint AS bytes FROM course_mp3 WHERE file = $1', [entry.file]);
    if (existing.rows[0] && Number(existing.rows[0].bytes) === entry.bytes) {
      log(JSON.stringify({ file: entry.file, bytes: entry.bytes, skipped: true }));
      continue;
    }
    const audio = await store.read(entry.file);
    if (!audio || audio.length !== entry.bytes) throw new Error('Narration migrate size mismatch');
    await write.query(`INSERT INTO course_mp3 (file, audio) VALUES ($1, $2)
      ON CONFLICT (file) DO UPDATE SET audio = EXCLUDED.audio`, [entry.file, audio]);
    const verified = await read.query('SELECT octet_length(audio)::bigint AS bytes FROM course_mp3 WHERE file = $1', [entry.file]);
    if (!verified.rows[0] || Number(verified.rows[0].bytes) !== audio.length) throw new Error('Narration migrate size mismatch');
    log(JSON.stringify({ file: entry.file, bytes: audio.length }));
  }
}

export async function runWaveNetMigrate(storage, store, options = {}) {
  const log = options.log || (line => console.log(line));
  if (options.check) {
    if (typeof store?.stats !== 'function') throw new Error('Narration storage check failed');
    await store.stats();
    if (!(await warnIfPublic(store, log))) throw new Error(PUBLIC_BUCKET_WARNING);
    log(JSON.stringify({ check: 'ok' }));
    return;
  }
  const read = storage.readPool || storage.pool;
  const write = storage.pool || storage.readPool;
  if (!read || !write) throw new Error('WaveNet migrate requires PostgreSQL');
  if (!store || store.kind !== 'spaces') throw new Error('Set AUDIO_STORE=spaces before migrating narration');
  if (options.toDb) return copySpacesToDb(write, read, store, log, options.dryRun === true);
  const pool = read;
  const ready = await pool.query("SELECT to_regclass('course_mp3') IS NOT NULL AS ready");
  if (!ready.rows[0]?.ready) {
    log(JSON.stringify({ files: 0, bytes: 0 }));
    return;
  }
  const { rows } = await pool.query('SELECT file, octet_length(audio)::bigint AS bytes FROM course_mp3 ORDER BY file');
  const bytes = rows.reduce((sum, row) => sum + Number(row.bytes), 0);
  if (options.dryRun) {
    log(JSON.stringify({ files: rows.length, bytes }));
    return;
  }
  for (const row of rows) {
    const size = Number(row.bytes);
    const head = await store.head(row.file);
    if (head && head.size === size) {
      log(JSON.stringify({ file: row.file, bytes: size, skipped: true }));
      continue;
    }
    const { rows: [audioRow] } = await pool.query('SELECT audio FROM course_mp3 WHERE file = $1', [row.file]);
    const audio = Buffer.isBuffer(audioRow?.audio) ? audioRow.audio : Buffer.from(audioRow.audio);
    await store.put(row.file, audio);
    const verified = await store.head(row.file);
    if (!verified || verified.size !== audio.length) throw new Error('Narration migrate size mismatch');
    log(JSON.stringify({ file: row.file, bytes: audio.length }));
  }
}

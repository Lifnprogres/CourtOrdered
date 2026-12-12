import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { configureChirpAudio } from './chirp-audio.mjs';
import { narrationSegments } from './src/chirp-narration.mjs';

function track(lesson) {
  const text = lesson.narrationScript?.trim() || lesson.text?.trim() || '';
  const digest = createHash('sha256').update('en-US-Wavenet-F\n' + text).digest('hex');
  return { text, file: 'wavenet-' + digest + '.mp3' };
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

export async function availableTrialWaveNet(pool, lessons, index) {
  if (!pool || !lessons[index]) return null;
  const tracks = lessons.map(track);
  if (tracks.some(item => !item.text)) return null;
  const { rows: [result] } = await pool.query("SELECT to_regclass('course_mp3') IS NOT NULL AS ready");
  if (!result.ready) return null;
  const files = [...new Set(tracks.map(item => item.file))];
  const { rowCount } = await pool.query('SELECT 1 FROM course_mp3 WHERE file = ANY($1::text[])', [files]);
  return rowCount === files.length ? tracks[index].file : null;
}

export async function runWaveNetBatch(storage, eligible, cap, trial) {
  const courses = trial ? [trial] : await eligibleCourses(storage, eligible);
  if (cap === 0) {
    for (const course of courses) {
      const unique = [...new Map(course.lessons.map(track).map(item => [item.file, item])).values()];
      const characters = unique.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
      console.log(JSON.stringify({ course: course.title, hours: course.hours, characters }));
    }
    return;
  }
  if (!storage.pool) throw new Error('Saved narration requires PostgreSQL');
  const synthesize = configureChirpAudio({ ...process.env, GOOGLE_TTS_DAILY_CHARACTER_LIMIT: String(Math.max(3000, cap)) }, { waveNet: true });
  const client = await storage.pool.connect();
  try {
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_lock(721514) AS acquired');
    if (!lock.acquired) throw new Error('Another narration batch is running');
    await client.query(`CREATE TABLE IF NOT EXISTS course_mp3 (file text PRIMARY KEY, audio bytea NOT NULL);
      CREATE TABLE IF NOT EXISTS wavenet_usage (month text PRIMARY KEY, characters integer NOT NULL)`);
    const month = new Date().toISOString().slice(0, 7);
    const { rows } = await client.query('SELECT characters FROM wavenet_usage WHERE month = $1', [month]);
    let used = rows[0]?.characters ?? 0;
    const known = new Set((await client.query('SELECT file FROM course_mp3')).rows.map(row => row.file));
    for (const course of courses) {
      const tracks = course.lessons.map(track);
      if (!tracks.length || tracks.some(item => !item.text)) continue;
      const missing = [...new Map(tracks.filter(item => !known.has(item.file)).map(item => [item.file, item])).values()];
      const characters = missing.reduce((sum, item) => sum + Buffer.byteLength(item.text), 0);
      if (used + characters > cap && missing.length) {
        console.log(JSON.stringify({ deferred: course.title, characters, batchUsage: used }));
        break;
      }
      // Reserve even failed requests, since a timeout can still consume allowance.
      for (const item of missing) {
        if (new Date().toISOString().slice(0, 7) !== month) throw new Error('Billing month changed. Recheck the allowance.');
        const chunks = [];
        for (const text of waveNetSegments(item.text)) {
          await client.query(`INSERT INTO wavenet_usage VALUES ($1, $2)
            ON CONFLICT (month) DO UPDATE SET characters = wavenet_usage.characters + EXCLUDED.characters`, [month, Buffer.byteLength(text)]);
          used += Buffer.byteLength(text);
          chunks.push(await synthesize(text, 'en', 'F'));
        }
        await client.query('INSERT INTO course_mp3 VALUES ($1, $2)', [item.file, Buffer.concat(chunks)]);
        known.add(item.file);
      }
      if (trial) {
        console.log(JSON.stringify({ published: trial.title, characters, batchUsage: used }));
        break;
      }
      let published = false;
      await retryCourseWrite(storage, snapshot => {
        published = false;
        const current = snapshot.courses[course.id];
        if (!current || !eligible(current) || current.lessons.length !== tracks.length ||
            current.lessons.some((lesson, index) => track(lesson).file !== tracks[index].file)) return false;
        for (const copy of [current, ...Object.values(snapshot.orders).filter(order => order.course?.id === course.id).map(order => order.course)]) {
          copy.lessons.forEach(lesson => {
            const { file } = track(lesson);
            if (tracks.some(item => item.file === file)) lesson.narration = { ...lesson.narration, googleFemale: file };
          });
        }
        published = true;
      });
      if (published) console.log(JSON.stringify({ published: course.title, characters, batchUsage: used }));
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(721514)').catch(() => {});
    client.release();
  }
}

async function eligibleCourses(storage, eligible) {
  const catalog = await storage.readCatalog();
  const ids = Object.entries(catalog).filter(([, course]) => eligible(course)).map(([id]) => id);
  const courses = await storage.readCourses(ids);
  return courses.filter(eligible).sort((a, b) => a.hours - b.hours || a.title.localeCompare(b.title));
}

async function retryCourseWrite(storage, update) {
  for (let attempt = 1; ; attempt++) {
    try {
      await storage.change(update);
      return;
    } catch (error) {
      if (error.code !== '55P03' || attempt === 6) throw error;
      await delay(attempt * 500);
    }
  }
}

export async function sendWaveNetTrack(pool, file, req, res) {
  const { rows } = await pool.query('SELECT audio FROM course_mp3 WHERE file = $1', [file]);
  const audio = rows[0]?.audio;
  if (!audio) return res.sendStatus(404);
  res.type('audio/mpeg').set('Accept-Ranges', 'bytes');
  const ranges = req.range(audio.length);
  if (ranges === -1) return res.set('Content-Range', 'bytes */' + audio.length).sendStatus(416);
  if (Array.isArray(ranges) && ranges.length === 1 && ranges.type === 'bytes') {
    const { start, end } = ranges[0];
    res.set('Content-Range', `bytes ${start}-${end}/${audio.length}`);
    return res.status(206).send(audio.subarray(start, end + 1));
  }
  return res.send(audio);
}

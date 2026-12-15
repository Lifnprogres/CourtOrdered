import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

function run(script, env = {}) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('synthesizer guard timed out\n' + stderr));
    }, 15000);
    child.on('exit', code => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

const marker = `globalThis[Symbol.for('courtordered.googleSynthesizer')] === true ? 'loaded' : 'absent'`;

test('importing route modules does not load the Google synthesizer', async () => {
  const result = await run(`
    await import('./audio-store.mjs');
    await import('./wavenet-batch.mjs');
    console.log(${marker});
  `);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'absent');
  assert.equal(result.stderr.includes('texttospeech.googleapis.com'), false);
});

test('importing the server does not load the Google synthesizer unless narration is enabled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-synth-'));
  const dataFile = path.join(dir, 'db.json');
  const base = `
    import fs from 'node:fs';
    fs.writeFileSync(${JSON.stringify(dataFile)}, JSON.stringify({ users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {} }));
    process.env.DATA_FILE = ${JSON.stringify(dataFile)};
    process.env.DEMO = 'true';
    delete process.env.DATABASE_URL;
    process.argv[2] = 'admin';
    try { await import('./server.mjs'); } catch {}
    console.log(${marker});
  `;
  const off = await run(base);
  assert.equal(off.stdout.trim(), 'absent', off.stderr);
  const on = await run(`
    process.env.ENABLE_GOOGLE_NARRATION = 'true';
    delete process.env.GOOGLE_TTS_SERVICE_ACCOUNT_JSON;
    ${base}
  `);
  assert.equal(on.stdout.trim(), 'loaded', on.stderr);
  assert.equal(on.stderr.includes('texttospeech.googleapis.com'), false);
});

test('a direct dynamic import of the synthesizer sets the sentinel', async () => {
  const result = await run(`
    await import('./chirp-audio.mjs');
    console.log(${marker});
  `);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'loaded');
});

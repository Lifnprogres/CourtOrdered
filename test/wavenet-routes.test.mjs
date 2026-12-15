import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { resolveByteRange } from '../audio-store.mjs';
import { respondOrderAudio, respondTrialWaveNet, waveNetTrack } from '../wavenet-batch.mjs';

const file = 'wavenet-' + 'ab'.repeat(32) + '.mp3';
const audio = Buffer.from('abcdefghij');

function memoryStore(extra = {}) {
  const files = new Map([[file, audio], ...Object.entries(extra)]);
  return {
    calls: 0,
    async hasAll(names) { return names.every(name => files.has(name)); },
    async stream(name, rangeHeader) {
      this.calls += 1;
      const body = files.get(name);
      if (!body) return null;
      const range = resolveByteRange(body.length, rangeHeader);
      if (range.status === 416) return { status: 416, size: body.length };
      const slice = range.status === 206 ? body.subarray(range.start, range.end + 1) : body;
      return { status: range.status, size: body.length, start: range.start, end: range.end, body: slice };
    },
  };
}

function order(paid, name = file) {
  return { paid, index: 0, user: 'ada', course: { lessons: [{ narration: { googleFemale: name } }] } };
}

async function listen(app) {
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  return { server, base: 'http://127.0.0.1:' + server.address().port, close: () => new Promise(resolve => server.close(resolve)) };
}

test('paid playback proxies 200 and 206, and rejects unpaid or bad names', async () => {
  const store = memoryStore();
  const orders = { paid: order(true), unpaid: order(false), bad: order(true, '../secret.mp3'), short: order(true, 'wavenet-abc.mp3') };
  let disk = 0;
  const app = express();
  app.get('/api/order/:id/audio/:voice', (req, res, next) => respondOrderAudio(req, res, next, {
    order: orders[req.params.id],
    store,
    sendFile() { disk += 1; res.status(404).json({ error: 'Audio file missing' }); },
  }));
  const server = await listen(app);
  try {
    const unpaid = await fetch(server.base + '/api/order/unpaid/audio/googleFemale');
    assert.equal(unpaid.status, 404);
    assert.equal((await unpaid.json()).error, 'Audio unavailable');
    assert.equal(store.calls, 0);
    const bad = await fetch(server.base + '/api/order/bad/audio/googleFemale');
    assert.equal(bad.status, 404);
    assert.equal((await bad.json()).error, 'Audio unavailable');
    assert.equal(disk, 0);
    const short = await fetch(server.base + '/api/order/short/audio/googleFemale');
    assert.equal(short.status, 404);
    assert.equal(disk, 1);
    assert.equal(store.calls, 0);
    const full = await fetch(server.base + '/api/order/paid/audio/googleFemale');
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'audio/mpeg');
    assert.equal(Buffer.compare(Buffer.from(await full.arrayBuffer()), audio), 0);
    const partial = await fetch(server.base + '/api/order/paid/audio/googleFemale', { headers: { Range: 'bytes=0-3' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), 'bytes 0-3/10');
    assert.equal(Buffer.compare(Buffer.from(await partial.arrayBuffer()), audio.subarray(0, 4)), 0);
  } finally {
    await server.close();
  }
});

test('a missing stored file uses the Audio file missing JSON 404', async () => {
  const store = { calls: 0, async stream() { this.calls += 1; return null; } };
  const app = express();
  app.get('/api/order/:id/audio/:voice', (req, res, next) => respondOrderAudio(req, res, next, {
    order: order(true),
    store,
    sendFile() { res.status(500).json({ error: 'disk' }); },
  }));
  const server = await listen(app);
  try {
    const missing = await fetch(server.base + '/api/order/paid/audio/googleFemale');
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'Audio file missing' });
    assert.equal(store.calls, 1);
  } finally {
    await server.close();
  }
});

test('trial audio is limited to the seed lessons', async () => {
  const lessons = [{ text: 'Seed lesson only' }];
  const seedFile = waveNetTrack(lessons[0]).file;
  const seedAudio = Buffer.from('seed-mp3');
  const store = memoryStore({ [seedFile]: seedAudio, [file]: audio });
  const app = express();
  app.get('/api/trial/audio/:index/googleFemale', (req, res, next) => respondTrialWaveNet(req, res, next, { lessons, store }));
  const server = await listen(app);
  try {
    const spanish = await fetch(server.base + '/api/trial/audio/0/googleFemale?lang=es');
    assert.equal(spanish.status, 404);
    const outside = await fetch(server.base + '/api/trial/audio/1/googleFemale');
    assert.equal(outside.status, 404);
    const seeded = await fetch(server.base + '/api/trial/audio/0/googleFemale');
    assert.equal(seeded.status, 200);
    assert.equal(Buffer.compare(Buffer.from(await seeded.arrayBuffer()), seedAudio), 0);
    const ranged = await fetch(server.base + '/api/trial/audio/0/googleFemale', { headers: { Range: 'bytes=0-3' } });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers.get('content-range'), 'bytes 0-3/' + seedAudio.length);
  } finally {
    await server.close();
  }
});

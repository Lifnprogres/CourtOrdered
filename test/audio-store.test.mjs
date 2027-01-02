import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createAudioStore, signS3Request } from '../audio-store.mjs';

const file = 'wavenet-' + 'ab'.repeat(32) + '.mp3';
const other = 'wavenet-' + 'cd'.repeat(32) + '.mp3';
const secret = 'super-secret-value';
const fixed = () => new Date('2026-01-15T12:00:00Z');

function spacesEnv(port) {
  return {
    AUDIO_STORE: 'spaces',
    SPACES_ENDPOINT: 'http://127.0.0.1:' + port,
    SPACES_REGION: 'nyc3',
    SPACES_BUCKET: 'courtordered-audio',
    SPACES_ACCESS_KEY_ID: 'DOKEY',
    SPACES_SECRET_ACCESS_KEY: secret,
    AUDIO_URL_TTL_SECONDS: '300',
  };
}

function startS3() {
  const objects = new Map();
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      requests.push({ method: req.method, path: url.pathname, search: url.search, headers: req.headers });
      if (url.searchParams.get('list-type') === '2') {
        const contents = [...objects.entries()].map(([path, obj]) => {
          const key = path.split('/').slice(2).join('/');
          return `<Contents><Key>${key}</Key><Size>${obj.body.length}</Size></Contents>`;
        }).join('');
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end('<ListBucketResult><IsTruncated>false</IsTruncated>' + contents + '</ListBucketResult>');
        return;
      }
      if (req.method === 'PUT') {
        objects.set(url.pathname, { body: Buffer.concat(chunks), type: req.headers['content-type'], cache: req.headers['cache-control'] });
        res.writeHead(200);
        res.end();
        return;
      }
      const obj = objects.get(url.pathname);
      if (!obj) return res.writeHead(404).end();
      if (req.method === 'HEAD') return res.writeHead(200, { 'content-length': obj.body.length, 'content-type': obj.type }).end();
      const match = req.headers.range && /bytes=(\d+)-(\d+)/.exec(req.headers.range);
      if (match) {
        const start = Number(match[1]);
        const end = Number(match[2]);
        const slice = obj.body.subarray(start, end + 1);
        return res.writeHead(206, { 'content-length': slice.length, 'content-range': `bytes ${start}-${end}/${obj.body.length}` }).end(slice);
      }
      res.writeHead(200, { 'content-length': obj.body.length, 'content-type': 'audio/mpeg' }).end(obj.body);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    server, objects, requests, port: server.address().port,
    close: () => new Promise(done => server.close(done)),
  })));
}

async function readStream(body) {
  const chunks = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test('SigV4 matches the AWS GET Object example at a fixed clock', () => {
  const signed = signS3Request({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/test.txt',
    headers: { range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    now: new Date('2013-05-24T00:00:00.000Z'),
  });
  assert.equal(signed.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.match(signed.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date/);
});

test('spaces config fails fast with missing variable names only', () => {
  assert.equal(createAudioStore({}).kind, 'db');
  assert.equal(createAudioStore({ AUDIO_STORE: '' }).kind, 'db');
  assert.throws(() => createAudioStore({ AUDIO_STORE: 's3' }), /AUDIO_STORE must be db or spaces/);
  const env = {
    AUDIO_STORE: 'spaces', SPACES_ENDPOINT: 'https://nyc3.digitaloceanspaces.com', SPACES_REGION: 'nyc3',
    SPACES_ACCESS_KEY_ID: 'DOKEY', SPACES_SECRET_ACCESS_KEY: secret,
  };
  assert.throws(() => createAudioStore(env), error => {
    assert.match(error.message, /SPACES_BUCKET/);
    assert.equal(error.message.includes(secret), false);
    assert.equal(error.message.includes('DOKEY'), false);
    return true;
  });
  assert.throws(() => createAudioStore({ ...env, SPACES_BUCKET: 'audio', AUDIO_URL_TTL_SECONDS: '0' }), /AUDIO_URL_TTL_SECONDS/);
  assert.throws(() => createAudioStore({ ...env, SPACES_BUCKET: 'audio', SPACES_ENDPOINT: 'https://user:pw@nyc3.digitaloceanspaces.com' }), /SPACES_ENDPOINT/);
});

test('spaces put, head, range, 404, and list use signed path-style requests', async () => {
  const s3 = await startS3();
  try {
    const store = createAudioStore(spacesEnv(s3.port), { now: fixed });
    const audio = Buffer.from('mp3-bytes');
    assert.equal(await store.has(file), false);
    await store.put(file, audio);
    const put = s3.requests.find(request => request.method === 'PUT' && request.path.endsWith(file));
    assert.equal(put.headers['content-type'], 'audio/mpeg');
    assert.equal(put.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(put.headers['x-amz-date'], '20260115T120000Z');
    assert.equal(put.path, '/courtordered-audio/audio/' + file);
    const expected = signS3Request({
      method: 'PUT',
      url: 'http://127.0.0.1:' + s3.port + put.path,
      headers: { 'content-type': 'audio/mpeg', 'cache-control': 'public, max-age=31536000, immutable' },
      payloadHash: put.headers['x-amz-content-sha256'],
      accessKeyId: 'DOKEY', secretAccessKey: secret, region: 'nyc3', now: fixed(),
    });
    assert.equal(put.headers.authorization, expected.authorization);
    assert.equal(await store.has(file), true);
    assert.equal(await store.hasAll([file, other]), false);
    const full = await store.stream(file);
    assert.equal(Buffer.isBuffer(full.body), false);
    assert.ok(full.body instanceof Readable);
    assert.equal(full.status, 200);
    assert.equal(Buffer.compare(await readStream(full.body), audio), 0);
    const partial = await store.stream(file, 'bytes=0-2');
    assert.equal(partial.status, 206);
    assert.equal(partial.start, 0);
    assert.equal(partial.end, 2);
    assert.equal(partial.size, audio.length);
    assert.equal(Buffer.compare(await readStream(partial.body), audio.subarray(0, 3)), 0);
    const missing = await store.stream(other, 'bytes=0-1');
    assert.equal(missing, null);
    const tooFar = await store.stream(file, 'bytes=40-50');
    assert.equal(tooFar.status, 416);
    assert.equal(tooFar.size, audio.length);
    await store.writeLedger({ month: '2026-01', characters: 9, reasons: { new: 9 } });
    const counted = await store.stats();
    assert.equal(counted.files, 1);
    assert.equal(counted.bytes, audio.length);
    const url = store.signedUrl(file);
    assert.match(url, /X-Amz-Algorithm=AWS4-HMAC-SHA256/);
    assert.match(url, /X-Amz-Expires=300/);
    assert.match(url, /X-Amz-Date=20260115T120000Z/);
    assert.equal(url, store.signedUrl(file));
    assert.equal(url.includes(secret), false);
  } finally {
    await s3.close();
  }
});

test('db driver keeps course_mp3 reads and spaces playback falls back once', async () => {
  const audio = Buffer.from('db-mp3');
  const rows = new Map([[file, audio]]);
  const sql = [];
  const pool = {
    async query(text, params) {
      sql.push(text);
      if (/to_regclass\('course_mp3'\)/.test(text)) return { rows: [{ ready: true }] };
      if (/SELECT 1 FROM course_mp3/.test(text)) return { rowCount: params[0].filter(name => rows.has(name)).length, rows: [] };
      if (/octet_length\(audio\)::bigint AS size/.test(text)) return { rows: rows.has(params[0]) ? [{ size: rows.get(params[0]).length }] : [] };
      if (/SELECT audio FROM course_mp3 WHERE file = \$1/.test(text)) return { rows: rows.has(params[0]) ? [{ audio: rows.get(params[0]) }] : [] };
      if (/SELECT file, octet_length\(audio\)::bigint AS bytes FROM course_mp3/.test(text)) {
        return { rows: [...rows].map(([name, body]) => ({ file: name, bytes: body.length })) };
      }
      if (text === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      if (/INSERT INTO course_mp3/.test(text)) { rows.set(params[0], params[1]); return { rowCount: 1 }; }
      throw new Error(text);
    },
  };
  const db = createAudioStore({}, { pool, readPool: pool });
  assert.equal(await db.hasAll([file]), true);
  const part = await db.stream(file, 'bytes=1-3');
  assert.equal(part.status, 206);
  assert.equal(Buffer.compare(part.body, Buffer.from('b-m')), 0);
  assert.equal(await db.stream(other), null);
  assert.equal((await db.stats()).files, 1);
  assert.equal(sql.some(text => /SELECT \*/.test(text)), false);
  assert.equal(sql.some(text => /SELECT audio FROM course_mp3/.test(text)), true);
  assert.equal(db.signedUrl(file), null);

  const s3 = await startS3();
  try {
    const spaces = createAudioStore(spacesEnv(s3.port), { pool, readPool: pool, now: fixed });
    const fallen = await spaces.stream(file);
    assert.equal(Buffer.compare(fallen.body, audio), 0);
    assert.equal(await spaces.has(file), false);
  } finally {
    await s3.close();
  }
});

test('spaces privacy check expects an anonymous denial and does not sign that request', async () => {
  let signedStatus = 404;
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ signed: Boolean(req.headers.authorization), url: req.url });
    if (!req.headers.authorization) return res.writeHead(403).end();
    res.writeHead(signedStatus).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const store = createAudioStore(spacesEnv(server.address().port), { now: fixed });
    assert.deepEqual(await store.probePrivacy(), { anonymousDenied: true, probeExists: false });
    signedStatus = 200;
    assert.deepEqual(await store.probePrivacy(), { anonymousDenied: true, probeExists: true });
    const anonymous = seen.filter(request => !request.signed);
    assert.equal(anonymous.length, 2);
    assert.equal(anonymous[0].url.includes('private-probe'), true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

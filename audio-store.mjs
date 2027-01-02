import { createHash, createHmac } from 'node:crypto';
import { Readable } from 'node:stream';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const AUDIO_TYPE = 'audio/mpeg';
const AUDIO_CACHE = 'public, max-age=31536000, immutable';
const WAVE_FILE = /^wavenet-[a-f0-9]{64}\.mp3$/;
const SPACES_VARS = ['SPACES_ENDPOINT', 'SPACES_REGION', 'SPACES_BUCKET', 'SPACES_ACCESS_KEY_ID', 'SPACES_SECRET_ACCESS_KEY'];

export function audioObjectKey(file) {
  if (!WAVE_FILE.test(file)) throw new Error('Invalid narration file name');
  return 'audio/' + file;
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
}

function encodePath(pathname) {
  return pathname.split('/').map(segment => encodeRfc3986(segment)).join('/');
}

function canonicalQuery(params) {
  return Object.keys(params).sort().map(key => encodeRfc3986(key) + '=' + encodeRfc3986(String(params[key]))).join('&');
}

function collapseHeader(value) {
  return String(value).trim().replace(/ +/g, ' ');
}

export function amzTimestamp(now) {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

export function signingKey(secret, date, region) {
  return hmac(hmac(hmac(hmac('AWS4' + secret, date), region), 's3'), 'aws4_request');
}

// Header SigV4 for the five storage calls. Path-style keeps a local test server and Spaces on one signer.
export function signS3Request({ method, url, query = {}, headers = {}, payloadHash, accessKeyId, secretAccessKey, region, now }) {
  const parsed = typeof url === 'string' ? new URL(url) : url;
  const amzDate = amzTimestamp(now);
  const date = amzDate.slice(0, 8);
  const scope = date + '/' + region + '/s3/aws4_request';
  const signed = {
    host: parsed.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [name, value] of Object.entries(headers)) signed[name.toLowerCase()] = value;
  const names = Object.keys(signed).sort();
  const canonicalHeaders = names.map(name => name + ':' + collapseHeader(signed[name]) + '\n').join('');
  const canonical = [
    method,
    encodePath(parsed.pathname),
    canonicalQuery(query),
    canonicalHeaders,
    names.join(';'),
    payloadHash,
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const signature = createHmac('sha256', signingKey(secretAccessKey, date, region)).update(stringToSign).digest('hex');
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    amzDate,
    payloadHash,
    signature,
    canonical,
    stringToSign,
  };
}

export function resolveByteRange(size, header) {
  if (size === 0) return header ? { status: 416, size } : { status: 200, start: 0, end: -1, size };
  if (header == null || header === '') return { status: 200, start: 0, end: size - 1, size };
  if (typeof header !== 'string' || !header.includes('=')) return { status: 200, start: 0, end: size - 1, size };
  const [rawType, rawSpec] = header.split('=');
  if (rawType.trim().toLowerCase() !== 'bytes' || rawSpec.includes(',')) return { status: 200, start: 0, end: size - 1, size };
  const match = /^(\d*)-(\d*)$/.exec(rawSpec.trim());
  if (!match || (match[1] === '' && match[2] === '')) return { status: 200, start: 0, end: size - 1, size };
  let start;
  let end;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (!Number.isInteger(suffix) || suffix <= 0) return { status: 416, size };
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Number(match[2]);
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= size || end < start) return { status: 416, size };
  if (end >= size) end = size - 1;
  return { status: 206, start, end, size };
}

function requireSpaces(env) {
  const missing = SPACES_VARS.filter(name => !String(env[name] ?? '').trim());
  if (missing.length) throw new Error('AUDIO_STORE=spaces requires ' + missing.join(', '));
  let endpoint;
  try {
    endpoint = new URL(String(env.SPACES_ENDPOINT).trim());
  } catch {
    throw new Error('SPACES_ENDPOINT must be an http(s) URL');
  }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || (endpoint.pathname && endpoint.pathname !== '/') || endpoint.search) {
    throw new Error('SPACES_ENDPOINT must be an http(s) origin');
  }
  const ttlRaw = env.AUDIO_URL_TTL_SECONDS;
  const ttl = ttlRaw == null || String(ttlRaw).trim() === '' ? 300 : Number(ttlRaw);
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 604800) throw new Error('AUDIO_URL_TTL_SECONDS must be an integer from 1 to 604800');
  return {
    endpoint,
    region: String(env.SPACES_REGION).trim(),
    bucket: String(env.SPACES_BUCKET).trim(),
    accessKeyId: String(env.SPACES_ACCESS_KEY_ID).trim(),
    secretAccessKey: String(env.SPACES_SECRET_ACCESS_KEY).trim(),
    ttl,
  };
}

function createDbStore({ pool, readPool }) {
  const read = readPool || pool;
  const write = pool || readPool;
  async function ready() {
    if (!read) return false;
    const { rows } = await read.query("SELECT to_regclass('course_mp3') IS NOT NULL AS ready");
    return rows[0]?.ready === true;
  }
  return {
    kind: 'db',
    async put(file, buffer) {
      audioObjectKey(file);
      if (!write) throw new Error('Saved narration requires PostgreSQL');
      if (!Buffer.isBuffer(buffer)) throw new Error('Narration audio must be a buffer');
      await write.query('INSERT INTO course_mp3 (file, audio) VALUES ($1, $2) ON CONFLICT (file) DO UPDATE SET audio = EXCLUDED.audio', [file, buffer]);
    },
    async has(file) {
      return this.hasAll([file]);
    },
    async hasAll(files) {
      const unique = [...new Set(files)];
      if (!unique.length) return true;
      if (!unique.every(file => WAVE_FILE.test(file)) || !(await ready())) return false;
      const { rowCount } = await read.query('SELECT 1 FROM course_mp3 WHERE file = ANY($1::text[])', [unique]);
      return rowCount === unique.length;
    },
    async head(file) {
      audioObjectKey(file);
      if (!read || !(await ready())) return null;
      const { rows } = await read.query('SELECT octet_length(audio)::bigint AS size FROM course_mp3 WHERE file = $1', [file]);
      return rows[0] ? { size: Number(rows[0].size) } : null;
    },
    async stream(file, rangeHeader) {
      audioObjectKey(file);
      if (!read || !(await ready())) return null;
      const { rows } = await read.query('SELECT audio FROM course_mp3 WHERE file = $1', [file]);
      const audio = rows[0]?.audio;
      if (!audio) return null;
      const body = Buffer.isBuffer(audio) ? audio : Buffer.from(audio);
      const range = resolveByteRange(body.length, rangeHeader);
      if (range.status === 416) return { status: 416, size: body.length };
      const slice = range.status === 206 ? body.subarray(range.start, range.end + 1) : body;
      return { status: range.status, size: body.length, start: range.start, end: range.end, body: slice };
    },
    signedUrl() {
      return null;
    },
    async list() {
      if (!read || !(await ready())) return [];
      const { rows } = await read.query("SELECT file, octet_length(audio)::bigint AS bytes FROM course_mp3 WHERE file ~ '^wavenet-[a-f0-9]{64}\\.mp3$' ORDER BY file");
      return rows.map(row => ({ file: row.file, bytes: Number(row.bytes) }));
    },
    async stats() {
      const entries = await this.list();
      return { files: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) };
    },
    async probePrivacy() {
      if (!read) throw new Error('Narration storage check failed');
      await read.query('SELECT 1');
      return { anonymousDenied: true };
    },
    async writeLedger() {},
  };
}

function createSpacesStore(config, { pool, readPool, fetchImpl, now }) {
  const db = createDbStore({ pool, readPool });
  const clock = () => now?.() || new Date();
  const fetchFn = fetchImpl || fetch;

  function objectUrl(key) {
    const pathname = encodePath('/' + config.bucket + (key ? '/' + key : ''));
    return new URL(pathname, config.endpoint.origin);
  }

  async function call(method, key, { query, headers, body, payloadHash } = {}) {
    const url = objectUrl(key);
    const hash = payloadHash || (body ? sha256(body) : EMPTY_SHA256);
    const signed = signS3Request({
      method, url, query, headers, payloadHash: hash,
      accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey,
      region: config.region, now: clock(),
    });
    const queryString = canonicalQuery(query || {});
    const response = await fetchFn(url.origin + url.pathname + (queryString ? '?' + queryString : ''), {
      method,
      redirect: 'error',
      headers: {
        ...headers,
        'x-amz-date': signed.amzDate,
        'x-amz-content-sha256': hash,
        authorization: signed.authorization,
      },
      body,
      signal: AbortSignal.timeout(20000),
    });
    return response;
  }

  function release(response) {
    return response.body?.cancel?.().catch(() => {});
  }

  async function head(file) {
    const response = await call('HEAD', audioObjectKey(file));
    await release(response);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Narration storage HEAD failed (' + response.status + ')');
    const size = Number(response.headers.get('content-length'));
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Narration storage returned no object size');
    return { size };
  }

  async function streamRemote(file, rangeHeader) {
    const meta = await head(file);
    if (!meta) return null;
    const range = resolveByteRange(meta.size, rangeHeader);
    if (range.status === 416) return { status: 416, size: meta.size };
    const headers = range.status === 206 ? { range: 'bytes=' + range.start + '-' + range.end } : {};
    const response = await call('GET', audioObjectKey(file), { headers });
    if (response.status === 404) {
      await release(response);
      return null;
    }
    if (!response.ok && response.status !== 206) {
      await release(response);
      throw new Error('Narration storage GET failed (' + response.status + ')');
    }
    if (!response.body) throw new Error('Narration storage returned no audio stream');
    return {
      status: range.status,
      size: meta.size,
      start: range.start,
      end: range.end,
      body: Readable.fromWeb(response.body),
    };
  }

  return {
    kind: 'spaces',
    async put(file, buffer) {
      if (!Buffer.isBuffer(buffer)) throw new Error('Narration audio must be a buffer');
      const response = await call('PUT', audioObjectKey(file), {
        headers: { 'content-type': AUDIO_TYPE, 'cache-control': AUDIO_CACHE },
        body: buffer,
      });
      await release(response);
      if (!response.ok) throw new Error('Narration storage PUT failed (' + response.status + ')');
    },
    async has(file) {
      return Boolean(await head(file));
    },
    async hasAll(files) {
      const unique = [...new Set(files)];
      for (const file of unique) {
        if (!(await head(file))) return false;
      }
      return true;
    },
    head,
    async stream(file, rangeHeader) {
      const remote = await streamRemote(file, rangeHeader);
      if (remote) return remote;
      return db.stream(file, rangeHeader);
    },
    signedUrl(file, ttl = config.ttl) {
      const seconds = Number(ttl);
      if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 604800) throw new Error('Invalid audio URL ttl');
      const stamp = clock();
      const amzDate = amzTimestamp(stamp);
      const date = amzDate.slice(0, 8);
      const scope = date + '/' + config.region + '/s3/aws4_request';
      const url = objectUrl(audioObjectKey(file));
      const query = {
        'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
        'X-Amz-Credential': config.accessKeyId + '/' + scope,
        'X-Amz-Date': amzDate,
        'X-Amz-Expires': String(seconds),
        'X-Amz-SignedHeaders': 'host',
      };
      const canonical = ['GET', url.pathname, canonicalQuery(query), 'host:' + url.host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
      const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
      const signature = createHmac('sha256', signingKey(config.secretAccessKey, date, config.region)).update(stringToSign).digest('hex');
      return url.origin + url.pathname + '?' + canonicalQuery(query) + '&X-Amz-Signature=' + signature;
    },
    async list() {
      const entries = [];
      let token;
      do {
        const query = { 'list-type': '2', 'max-keys': '1000', prefix: 'audio/' };
        if (token) query['continuation-token'] = token;
        const response = await call('GET', '', { query, payloadHash: EMPTY_SHA256 });
        if (!response.ok) throw new Error('Narration storage LIST failed (' + response.status + ')');
        const xml = await response.text();
        for (const block of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = (block[1].match(/<Key>([^<]*)<\/Key>/)?.[1] || '').replace(/&amp;/g, '&');
          const size = Number(block[1].match(/<Size>(\d+)<\/Size>/)?.[1] || 0);
          const name = key.startsWith('audio/') ? key.slice('audio/'.length) : '';
          if (/^wavenet-[a-f0-9]{64}\.mp3$/.test(name)) entries.push({ file: name, bytes: size });
        }
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
          ? xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1]
          : undefined;
      } while (token);
      return entries;
    },
    async stats() {
      const entries = await this.list();
      return { files: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) };
    },
    async read(file) {
      const response = await call('GET', audioObjectKey(file));
      if (response.status === 404) {
        await release(response);
        return null;
      }
      if (!response.ok) {
        await release(response);
        throw new Error('Narration storage GET failed (' + response.status + ')');
      }
      return Buffer.from(await response.arrayBuffer());
    },
    async probePrivacy() {
      const probe = 'audio/private-probe';
      const signed = await call('HEAD', probe);
      await release(signed);
      if (signed.status !== 200 && signed.status !== 404) throw new Error('Narration storage check failed (' + signed.status + ')');
      let anonymous;
      try {
        anonymous = await fetchFn(objectUrl(probe).href, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
      } catch {
        throw new Error('Narration storage check failed');
      }
      await release(anonymous);
      return { anonymousDenied: anonymous.status === 403, probeExists: signed.status === 200 };
    },
    async writeLedger(record) {
      const month = String(record?.month || '');
      if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid narration ledger month');
      const body = Buffer.from(JSON.stringify(record));
      const response = await call('PUT', 'audio/ledger/' + month + '.json', {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        body,
      });
      await release(response);
      if (!response.ok) throw new Error('Narration storage ledger PUT failed (' + response.status + ')');
    },
  };
}

export function createAudioStore(env = process.env, options = {}) {
  const mode = String(env.AUDIO_STORE ?? 'db').trim().toLowerCase() || 'db';
  if (mode === 'db') return createDbStore(options);
  if (mode !== 'spaces') throw new Error('AUDIO_STORE must be db or spaces');
  return createSpacesStore(requireSpaces(env), options);
}

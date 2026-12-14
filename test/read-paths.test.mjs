import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import express from 'express';
import { apiErrorLogFields, handleApiError, sanitizeErrorMessage } from '../api-error.mjs';
import { googleAuthEnabled } from '../google-auth.mjs';
import { catalogReadQuery, createStorage, identityReadSql, publicIdentity, readsWithoutState } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');
const hugeLesson = 'HUGE-LESSON-' + 'x'.repeat(4000);

function queryText(config) {
  return typeof config === 'string' ? config : config.text;
}

test('identity and catalog reads do not lock or return private course bodies', () => {
  assert.doesNotMatch(identityReadSql, /FOR UPDATE/);
  assert.doesNotMatch(identityReadSql, /password|salt/);
  assert.doesNotMatch(identityReadSql, /SELECT\s+snapshot\s+FROM/i);
  const catalog = catalogReadQuery();
  assert.doesNotMatch(catalog.text, /FOR UPDATE/);
  assert.doesNotMatch(catalog.text, /lessons/);
  assert.equal(catalog.query_timeout > 0, true);
  const now = 1_700_000_000_000;
  const token = 'ab'.repeat(32);
  const snapshot = {
    users: { u: { id: 'u', name: 'Ada', email: 'ada@example.com', admin: true, password: 'hash', salt: 'salt', googleSubject: 'subject' } },
    sessions: {
      [token]: { user: 'u', expires: now + 1000 },
      expired: { user: 'u', expires: now - 1 },
    },
  };
  assert.equal(publicIdentity(snapshot, token, now).password, undefined);
  assert.equal(publicIdentity(snapshot, token, now).googleLinked, true);
  assert.equal(publicIdentity(snapshot, token, now).admin, true);
  assert.equal(publicIdentity(snapshot, 'expired', now), null);
  assert.equal(publicIdentity(snapshot, '', now), null);
  assert.equal(publicIdentity(snapshot, token, now + 1000), null);
});

test('read routes stay available while a write holds FOR UPDATE', async () => {
  const queries = [];
  const pools = [];
  let releaseWrite = () => {};
  const gate = new Promise(resolve => { releaseWrite = resolve; });
  const token = 'cd'.repeat(32);
  const snapshot = {
    users: { u: { id: 'u', name: 'Ada Learner', email: 'ada@example.com', admin: false, password: 'secret-hash', salt: 'salt', googleSubject: '' } },
    sessions: { [token]: { user: 'u', expires: Date.now() + 60_000 } },
    courses: { anger: { id: 'anger', title: 'Anger Management', hours: 8, published: true, lessons: [{ text: hugeLesson }] } },
    orders: {},
    supportThreads: {},
  };

  async function sharedQuery(config) {
    const text = queryText(config);
    queries.push(text);
    if (/FOR UPDATE/.test(text)) await gate;
    if (/CREATE TABLE/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (text === identityReadSql) {
      const account = publicIdentity(snapshot, config.values[0], config.values[1]);
      if (!account) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [{ name: account.name, email: account.email, admin: account.admin, google_linked: account.googleLinked }] };
    }
    if (text === catalogReadQuery().text) {
      const fields = config.values[0];
      const rows = Object.entries(snapshot.courses)
        .filter(([, course]) => course.published === true)
        .map(([key, course]) => ({
          key,
          value: Object.fromEntries(fields.filter(field => course[field] !== undefined).map(field => [field, course[field]])),
        }));
      return { rowCount: rows.length, rows };
    }
    if (/SELECT snapshot FROM/.test(text)) return { rowCount: 1, rows: [{ snapshot }] };
    return { rowCount: 1, rows: [] };
  }

  class Pool {
    constructor(config) { pools.push({ name: config.application_name, max: config.max }); }
    on() {}
    async end() {}
    query(config) { return sharedQuery(config); }
    async connect() { return { query: config => sharedQuery(config), release() {} }; }
  }

  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  let httpServer;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-read-unused.json'), snapshot, undefined, { Pool });
    assert.deepEqual(pools.map(pool => pool.name).sort(), ['courtordered', 'courtordered-read']);
    assert.equal(queries.some(sql => /FOR UPDATE/.test(sql)), false);
    assert.equal(await storage.readIdentity(undefined), null);
    assert.equal(queries.some(sql => sql === identityReadSql), false);

    const app = express();
    app.get('/api/auth/providers', (_req, res) => res.json({ google: googleAuthEnabled('http://localhost:3001') }));
    app.get('/api/catalog', async (req, res, next) => {
      try { res.json(await storage.readCatalog()); } catch (error) { next(error); }
    });
    app.get('/api/me', async (req, res, next) => {
      try {
        const cookie = (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
        res.json(await storage.readIdentity(cookie));
      } catch (error) { next(error); }
    });
    app.use('/api', storage.middleware);
    app.get('/api/trial/chirp/0/female/preview', (_req, res) => res.json({ ok: true }));
    app.get('/api/orders', (_req, res) => res.json({ courses: Object.keys(storage.db.courses) }));
    app.post('/api/touch', (_req, res) => {
      storage.db.orders.touched = { id: 'touched' };
      storage.save();
      res.json({ ok: true });
    });
    app.use('/api', handleApiError);
    httpServer = await new Promise(resolve => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    const base = 'http://127.0.0.1:' + httpServer.address().port;
    const write = fetch(base + '/api/touch', { method: 'POST' });
    const started = Date.now();
    while (!queries.some(sql => /FOR UPDATE/.test(sql))) {
      if (Date.now() - started > 1000) throw new Error('write did not lock: ' + queries.join('\n'));
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const mark = queries.length;
    const before = Date.now();
    const [me, catalog, providers, trial, orders, burst] = await Promise.all([
      fetch(base + '/api/me?token=' + 'ef'.repeat(32), { headers: { Cookie: 'co=' + token } }).then(response => response.json()),
      fetch(base + '/api/catalog').then(response => response.json()),
      fetch(base + '/api/auth/providers').then(response => response.json()),
      fetch(base + '/api/trial/chirp/0/female/preview').then(response => response.json()),
      fetch(base + '/api/orders').then(response => response.json()),
      Promise.all(Array.from({ length: 20 }, () => storage.readIdentity(token))),
    ]);
    assert.ok(Date.now() - before < 1000, 'reads waited on the write lock');
    const during = queries.slice(mark);
    assert.equal(during.some(sql => /FOR UPDATE/.test(sql)), false);
    assert.equal(during.filter(sql => /SELECT snapshot FROM/.test(sql)).length, 1);
    assert.equal(during.filter(sql => sql === identityReadSql).length >= 1, true);
    assert.equal(during.some(sql => sql === catalogReadQuery().text), true);
    assert.equal(me.email, 'ada@example.com');
    assert.equal(me.password, undefined);
    assert.equal(me.salt, undefined);
    assert.equal(me.googleLinked, false);
    assert.equal(JSON.stringify(me).includes('secret-hash'), false);
    assert.equal(JSON.stringify(catalog).includes('HUGE-LESSON'), false);
    assert.equal(catalog.anger.title, 'Anger Management');
    assert.equal(catalog.anger.lessons, undefined);
    assert.deepEqual(providers, { google: false });
    assert.deepEqual(trial, { ok: true });
    assert.deepEqual(orders.courses, ['anger']);
    assert.equal(burst.every(account => account?.email === 'ada@example.com' && account.password === undefined), true);
    releaseWrite();
    const written = await (await write).json();
    assert.deepEqual(written, { ok: true });
    assert.equal(queries.some(sql => /FOR UPDATE/.test(sql)), true);
  } finally {
    releaseWrite();
    if (httpServer) await new Promise(resolve => httpServer.close(resolve));
    await storage?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});

test('API failures log a sanitized path and keep the client response generic', async () => {
  const token = 'ef'.repeat(32);
  const secret = 'hunter2-secret-value';
  const logged = [];
  const original = console.error;
  console.error = (message, fields) => logged.push({ message, fields });
  const app = express();
  app.get('/api/password/reset', (req, res, next) => {
    const error = new Error(
      `reset failed for ada@example.com Bearer sekrit-token token=${token} password=${secret} $1='${secret}' at handler (/srv/server.mjs:10:5)`,
    );
    error.name = 'QueryFailedError';
    error.code = '57014';
    error.sqlState = '40001';
    error.statusCode = 503;
    next(error);
  });
  app.get('/api/bad-body', (req, res, next) => {
    const error = new Error('bad payload ' + secret + ' ada@example.com');
    error.status = 400;
    next(error);
  });
  app.use('/api', handleApiError);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const failed = await fetch(serverAddress(server) + '/api/password/reset?token=' + token + '&email=ada@example.com');
    const body = await failed.json();
    assert.equal(failed.status, 503);
    assert.equal(body.error, 'Service temporarily unavailable');
    assert.match(body.refId, /^[0-9a-f-]{36}$/);
    assert.equal(JSON.stringify(body).includes(secret), false);
    assert.equal(JSON.stringify(body).includes('ada@example.com'), false);
    assert.equal(JSON.stringify(body).includes(token), false);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].message, 'API request failed');
    const fields = logged[0].fields;
    assert.equal(fields.method, 'GET');
    assert.equal(fields.route, '/api/password/reset');
    assert.equal(fields.path, '/api/password/reset');
    assert.equal(fields.name, 'QueryFailedError');
    assert.equal(fields.code, 'STATEMENT_TIMEOUT');
    assert.equal(fields.sqlState, '40001');
    assert.equal(fields.pgCode, '40001');
    assert.equal(fields.status, 503);
    assert.equal(fields.refId, body.refId);
    assert.equal(fields.stack, undefined);
    const serialized = JSON.stringify(fields);
    for (const leak of [secret, 'ada@example.com', token, 'sekrit-token', 'server.mjs']) {
      assert.equal(serialized.includes(leak), false, leak);
    }
    assert.match(fields.message, /\[redacted-email\]/);
    assert.match(fields.message, /Bearer \[redacted\]/);
    assert.match(fields.message, /password=\[redacted\]/);
    assert.match(fields.message, /\[redacted-bind\]/);

    logged.length = 0;
    const invalid = await fetch(serverAddress(server) + '/api/bad-body?token=' + token);
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'Invalid request body' });
    assert.equal(logged.length, 0);

    const timeout = apiErrorLogFields(
      new Error('timeout exceeded when trying to connect'),
      { method: 'GET', originalUrl: '/api/me?token=' + token },
    );
    assert.equal(timeout.code, 'POOL_CONNECT_TIMEOUT');
    assert.equal(timeout.route, '/api/me');
    assert.equal(timeout.path, '/api/me');
    assert.equal(JSON.stringify(timeout).includes(token), false);
    assert.equal(sanitizeErrorMessage('Query read timeout'), 'Query read timeout');
  } finally {
    console.error = original;
    await new Promise(resolve => server.close(resolve));
  }
});

function serverAddress(server) {
  return 'http://127.0.0.1:' + server.address().port;
}

test('storefront read routes are mounted ahead of the state lock', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const google = fs.readFileSync(path.join(root, 'google-auth.mjs'), 'utf8');
  const mounted = server.indexOf('if(storage.middleware)');
  assert.ok(server.indexOf("app.get('/api/catalog'") < mounted);
  assert.ok(server.indexOf("app.get('/api/auth/providers'") < mounted);
  assert.ok(server.indexOf("app.get('/api/me'") < mounted);
  const healthAt = server.indexOf("app.get('/api/health'");
  assert.ok(healthAt !== -1 && healthAt < mounted);
  assert.match(server.slice(healthAt, healthAt + 220), /res\.json\(\{ ok: true \}\)/);
  assert.equal(readsWithoutState({ method: 'GET', path: '/health' }), true);
  assert.equal(readsWithoutState({ method: 'HEAD', path: '/health' }), true);
  assert.equal(readsWithoutState({ method: 'POST', path: '/health' }), false);
  assert.equal(server.split("app.get('/api/me'").length - 1, 1);
  assert.equal(server.split("app.get('/api/auth/providers'").length - 1, 1);
  assert.match(server, /handleApiError/);
  assert.match(server, /readsWithoutState\(req\)/);
  assert.doesNotMatch(server, /req\.route\?\.path/);
  assert.match(storage, /readsWithoutState\(req\)/);
  assert.match(storage, /courtordered-read/);
  assert.match(storage, /FOR UPDATE/);
  assert.match(google, /export function googleAuthEnabled/);
  assert.doesNotMatch(google, /app\.get\('\/api\/auth\/providers'/);
  assert.equal(googleAuthEnabled('https://courtordered.me', {}), false);
  assert.equal(googleAuthEnabled('http://localhost:3001', { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' }), false);
  assert.equal(googleAuthEnabled('https://courtordered.me', { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' }), true);
});

function startServer(port, dataFile) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_FILE: dataFile,
      DEMO: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(output || 'server did not start')), 15000);
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('CourtOrdered.me running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', chunk => { output += chunk; });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error('server exited ' + code + '\n' + output));
    });
  });
  return { child, ready, stop: () => child.kill('SIGTERM') };
}

test('live read routes return the public account and catalog', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-reads-'));
  const dataFile = path.join(dir, 'db.json');
  const token = 'ab'.repeat(32);
  const expired = 'cd'.repeat(32);
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      u: { id: 'u', name: 'Ada Learner', email: 'ada@example.com', admin: true, password: 'secret-hash', salt: 'salt' },
    },
    sessions: {
      [token]: { user: 'u', expires: Date.now() + 60_000 },
      [expired]: { user: 'u', expires: Date.now() - 1000 },
    },
    courses: {
      anger: { id: 'anger', title: 'Anger Management', hours: 8, category: 'Anger Management', published: true, lessons: [{ text: hugeLesson }] },
    },
    orders: {},
  }));
  const port = 32131;
  const server = startServer(port, dataFile);
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const me = await fetch(base + '/api/me?token=' + 'ef'.repeat(32), { headers: { Cookie: 'co=' + token } });
    const account = await me.json();
    assert.equal(me.status, 200);
    assert.deepEqual(Object.keys(account).sort(), ['admin', 'email', 'googleLinked', 'name']);
    assert.equal(account.email, 'ada@example.com');
    assert.equal(account.admin, true);
    assert.equal(account.googleLinked, false);
    assert.equal(JSON.stringify(account).includes('secret-hash'), false);
    const anonymous = await (await fetch(base + '/api/me')).json();
    assert.equal(anonymous, null);
    const stale = await (await fetch(base + '/api/me', { headers: { Cookie: 'co=' + expired } })).json();
    assert.equal(stale, null);
    const healthStarted = Date.now();
    const healthResponse = await fetch(base + '/api/health');
    assert.ok(Date.now() - healthStarted < 1000);
    assert.equal(healthResponse.status, 200);
    assert.deepEqual(await healthResponse.json(), { ok: true });
    const providers = await (await fetch(base + '/api/auth/providers')).json();
    assert.deepEqual(providers, { google: false });
    const catalog = await (await fetch(base + '/api/catalog')).json();
    assert.equal(catalog.some(course => course.id === 'anger' && course.title === 'Anger Management'), true);
    assert.equal(JSON.stringify(catalog).includes('HUGE-LESSON'), false);
    const voices = await (await fetch(base + '/api/narration/voices')).json();
    assert.equal(voices.chirp, false);
    const started = Date.now();
    const responses = await Promise.all([
      fetch(base + '/api/logout', { method: 'POST', headers: { Cookie: 'co=' + token } }),
      ...Array.from({ length: 12 }, () => fetch(base + '/api/me', { headers: { Cookie: 'co=' + token } })),
      ...Array.from({ length: 12 }, () => fetch(base + '/api/auth/providers')),
      ...Array.from({ length: 4 }, () => fetch(base + '/api/catalog')),
    ]);
    assert.ok(Date.now() - started < 3000);
    assert.equal(responses.every(response => response.status === 200), true);
  } finally {
    server.stop();
  }
});

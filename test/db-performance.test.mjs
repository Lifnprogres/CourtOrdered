import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import express from 'express';
import { handleApiError } from '../api-error.mjs';
import { catalogStaleMs, catalogTtlMs, createCatalogCache } from '../catalog-cache.mjs';
import { applyOrderTick, publicOrderSummary } from '../order-progress.mjs';
import { hashedAssetCacheControl, mountHashedAssets } from '../static-assets.mjs';
import { failedEmailCleanupIntervalMs, failedEmailCleanupSql, createStorage } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');

function queryText(config) {
  return typeof config === 'string' ? config : config.text;
}

function lesson(extra = {}) {
  return {
    title: 'Listen first', text: 'HUGE-PRIVATE-LESSON', question: 'Ready?',
    options: ['Yes', 'No'], correct: 1, minutes: 60, ...extra,
  };
}

function sampleOrder(overrides = {}) {
  return {
    id: 'ada-order', user: 'ada', paid: true, method: 'demo', amount: 0, index: 0, elapsed: 0, last: 1_000_000,
    course: {
      id: 'anger', title: 'Anger Management', titleEs: 'Manejo de la ira', hours: 1, category: 'Anger',
      demo: true, lessons: [lesson()],
    },
    ...overrides,
  };
}

test('catalog cache serves stale data, coalesces refresh, and keeps an admin replacement', async () => {
  let now = 1_000_000;
  let behavior = () => Promise.resolve([{ id: 'anger' }]);
  const cache = createCatalogCache({ load: () => behavior(), now: () => now });
  assert.equal(catalogTtlMs, 180_000);
  assert.ok(catalogStaleMs >= 300_000);
  assert.deepEqual(await cache.loadPublicCatalog(), [{ id: 'anger' }]);
  now += 1_000;
  assert.deepEqual(await cache.loadPublicCatalog(), [{ id: 'anger' }]);

  now += catalogTtlMs;
  let started = 0;
  let resolveRefresh;
  behavior = () => {
    started += 1;
    return new Promise(resolve => { resolveRefresh = resolve; });
  };
  const staleA = cache.loadPublicCatalog();
  const staleB = cache.loadPublicCatalog();
  assert.deepEqual(await staleA, [{ id: 'anger' }]);
  assert.deepEqual(await staleB, [{ id: 'anger' }]);
  assert.equal(started, 1);
  cache.replace([{ id: 'admin-course' }]);
  resolveRefresh([{ id: 'stale-db' }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await cache.loadPublicCatalog(), [{ id: 'admin-course' }]);
  assert.equal(started, 1);

  now += catalogTtlMs;
  behavior = () => Promise.reject(new Error('db down postgres://user:secret-pass@db/app'));
  assert.deepEqual(await cache.loadPublicCatalog(), [{ id: 'admin-course' }]);
  await new Promise(resolve => setImmediate(resolve));

  now += catalogStaleMs;
  await assert.rejects(() => cache.loadPublicCatalog(), /db down/);
  const cold = createCatalogCache({ load: () => Promise.reject(new Error('no cache')), now: () => now });
  await assert.rejects(() => cold.loadPublicCatalog(), /no cache/);
});

test('course ticks keep timer checks and do not grant certificates', () => {
  const order = sampleOrder();
  const now = 1_005_000;
  const credited = applyOrderTick(order, {}, now);
  assert.equal(credited.changed, true);
  assert.equal(credited.order.elapsed, 5);
  assert.equal(credited.order.last, now);
  assert.equal(credited.order.index, 0);
  assert.equal(credited.order.cert, undefined);
  assert.equal(order.elapsed, 0);

  const ignored = applyOrderTick(credited.order, {}, now + 3999);
  assert.equal(ignored.changed, false);
  assert.equal(ignored.order.elapsed, 5);

  const away = applyOrderTick(sampleOrder({ elapsed: 3, last: now - 15_000 }), {}, now);
  assert.equal(away.changed, true);
  assert.equal(away.order.elapsed, 3);
  assert.equal(away.order.last, now);

  const capped = applyOrderTick(sampleOrder({ elapsed: 14, last: now - 5000 }), {}, now);
  assert.equal(capped.order.elapsed, 15);
  assert.equal(capped.order.cert, undefined);

  for (const blocked of [
    sampleOrder({ paid: false }),
    sampleOrder({ cert: { id: 'cert' } }),
    sampleOrder({ index: 1 }),
  ]) {
    const result = applyOrderTick(blocked, {}, now);
    assert.equal(result.changed, false);
    assert.equal(result.order.elapsed, blocked.elapsed);
    assert.deepEqual(result.order.cert, blocked.cert);
  }

  const session = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const recordedOrder = sampleOrder({
    course: {
      ...sampleOrder().course,
      demo: false,
      lessons: [lesson({ narration: { female: 'track.mp3' } })],
    },
  });
  const opened = applyOrderTick(recordedOrder, {
    recorded: { index: 0, voice: 'female', language: 'en', session, seconds: 0 },
  }, now);
  assert.equal(opened.changed, true);
  assert.equal(opened.order.elapsed, 0);
  const jumped = applyOrderTick(opened.order, {
    recorded: { index: 0, voice: 'female', language: 'en', session, seconds: 100 },
  }, now + 1000);
  assert.equal(jumped.changed, true);
  assert.equal(jumped.order.elapsed, 1);
  const wrongLesson = applyOrderTick(recordedOrder, {
    recorded: { index: 4, voice: 'female', language: 'en', session, seconds: 30 },
  }, now);
  assert.equal(wrongLesson.changed, false);
  const demoRecorded = applyOrderTick(sampleOrder(), {
    recorded: { index: 0, voice: 'female', language: 'en', session, seconds: 10 },
  }, now);
  assert.equal(demoRecorded.changed, false);

  const summary = publicOrderSummary({ ...credited.order, course: credited.order.course });
  assert.equal(summary.progress, 33);
  assert.equal(summary.completed, false);
  assert.equal(JSON.stringify(summary).includes('HUGE-PRIVATE-LESSON'), false);
  assert.equal(summary.cert, undefined);
});

test('targeted reads and ticks avoid a full snapshot load', async () => {
  const queries = [];
  const state = {
    sessions: new Map([['ab'.repeat(32), { user_id: 'ada', expires_at: Date.now() + 60_000 }]]),
    profiles: new Map([['ada', { name: 'Ada', email: 'ada@example.com', admin: false }]]),
    orders: {
      'ada-order': sampleOrder(),
      'bob-order': sampleOrder({
        id: 'bob-order', user: 'bob',
        course: { ...sampleOrder().course, lessons: [lesson({ text: 'OTHER-HUGE' })] },
      }),
    },
    threads: {
      old: { id: 'old', owner: 'ada', subject: 'Older', status: 'open', updatedAt: '2026-01-01T00:00:00.000Z', messages: [] },
      fresh: { id: 'fresh', owner: 'ada', subject: 'Newer', status: 'open', updatedAt: '2026-02-01T00:00:00.000Z', messages: [{ id: 'm', body: 'Hello' }] },
      bob: { id: 'bob', owner: 'bob', subject: 'Secret', status: 'open', updatedAt: '2026-03-01T00:00:00.000Z', messages: [] },
    },
  };

  function answer(poolName, config) {
    const text = queryText(config);
    const values = typeof config === 'string' ? [] : (config.values || []);
    queries.push({ pool: poolName, text, values });
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) || /SET LOCAL (lock_timeout|statement_timeout)/.test(text)) {
      return { rowCount: 0, rows: [] };
    }
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/FROM user_sessions WHERE token/.test(text)) {
      const row = state.sessions.get(values[0]);
      return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
    }
    if (/FROM user_profiles WHERE user_id/.test(text)) {
      const row = state.profiles.get(values[0]);
      return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
    }
    if (/jsonb_each\(COALESCE\(snapshot -> 'orders'/.test(text)) {
      assert.equal(poolName, 'courtordered-read');
      assert.doesNotMatch(text, /SELECT\s+snapshot\s+FROM/i);
      assert.doesNotMatch(text, /FOR UPDATE/);
      const rows = Object.values(state.orders).filter(order => order.user === values[0]).map(value => ({ value }));
      return { rowCount: rows.length, rows };
    }
    if (/snapshot #> ARRAY\['orders'/.test(text) && /SELECT/.test(text)) {
      assert.equal(poolName, 'courtordered-read');
      assert.doesNotMatch(text, /SELECT\s+snapshot\s+FROM/i);
      const order = state.orders[values[0]];
      if (!order || order.user !== values[1]) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [{ value: structuredClone(order) }] };
    }
    if (/jsonb_each\(COALESCE\(snapshot -> 'supportThreads'/.test(text)) {
      assert.equal(poolName, 'courtordered-read');
      assert.doesNotMatch(text, /FOR UPDATE|SELECT\s+snapshot\s+FROM/i);
      const rows = Object.values(state.threads).filter(thread => thread.owner === values[0]).map(value => ({ value }));
      return { rowCount: rows.length, rows };
    }
    if (/jsonb_set\(/.test(text) && /ARRAY\['orders'/.test(text)) {
      assert.equal(poolName, 'courtordered');
      assert.match(text, /snapshot #>> ARRAY\['orders', \$1::text, 'user'\] = \$2/);
      assert.match(text, /'elapsed'/);
      assert.match(text, /'recordedTiming'/);
      assert.match(text, /'cert'/);
      assert.doesNotMatch(text, /SELECT\s+snapshot\s+FROM|SET snapshot = \$1|FOR UPDATE/);
      const order = state.orders[values[0]];
      if (!order || order.user !== values[1]) return { rowCount: 0, rows: [] };
      if (JSON.stringify(order.elapsed ?? null) !== values[2]) return { rowCount: 0, rows: [] };
      const patch = JSON.parse(values[4]);
      Object.assign(order, patch);
      for (const key of values[3] || []) delete order[key];
      return { rowCount: 1, rows: [] };
    }
    if (text === failedEmailCleanupSql) {
      assert.equal(poolName, 'courtordered');
      assert.match(text, /failed_at IS NOT NULL/);
      assert.match(text, /interval '30 days'/);
      assert.doesNotMatch(text, /courtordered_state|FOR UPDATE/);
      return { rowCount: 2, rows: [] };
    }
    throw new Error('unexpected query on ' + poolName + ': ' + text);
  }

  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config) { return answer(this.name, typeof config === 'string' ? { text: config, values: [] } : config); }
    async connect() {
      const poolName = this.name;
      return { query: config => answer(poolName, config), release() {} };
    }
  }

  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-perf-unused.json'), {
      users: {}, sessions: {}, courses: {}, orders: {},
    }, undefined, { Pool });
    const beforeReads = queries.length;
    const account = await storage.readAccount('ab'.repeat(32));
    assert.deepEqual(account, { id: 'ada', name: 'Ada', email: 'ada@example.com', admin: false });
    const orders = await storage.readOrdersForUser('ada');
    assert.deepEqual(orders.map(order => order.id), ['ada-order']);
    assert.equal(JSON.stringify(orders).includes('OTHER-HUGE'), false);
    assert.equal(await storage.readOrderForUser('bob-order', 'ada'), null);
    const own = await storage.readOrderForUser('ada-order', 'ada');
    assert.equal(own.user, 'ada');
    const threads = await storage.readSupportForUser('ada');
    assert.deepEqual(threads.map(thread => thread.id).sort(), ['fresh', 'old']);
    const readSql = queries.slice(beforeReads).map(query => query.text).join('\n');
    assert.doesNotMatch(readSql, /SELECT\s+snapshot\s+FROM/i);
    assert.doesNotMatch(readSql, /FOR UPDATE/);
    assert.match(readSql, /FROM user_sessions/);
    assert.match(readSql, /FROM user_profiles/);

    const tickQueriesAt = queries.length;
    const ticked = await storage.tickOrder('ada-order', 'ada', {}, 1_005_000);
    assert.equal(ticked.elapsed, 5);
    assert.equal(ticked.cert, undefined);
    assert.equal(state.orders['ada-order'].elapsed, 5);
    const tickSql = queries.slice(tickQueriesAt);
    assert.equal(tickSql.some(query => /SELECT\s+snapshot\s+FROM/i.test(query.text)), false);
    assert.equal(tickSql.some(query => /FOR UPDATE/.test(query.text)), false);
    assert.equal(tickSql.some(query => /SET snapshot = \$1/.test(query.text)), false);
    assert.equal(tickSql.some(query => query.pool === 'courtordered' && /jsonb_set\(/.test(query.text)), true);
    assert.equal(tickSql.some(query => /SET LOCAL lock_timeout/.test(query.text)), true);
    assert.equal(tickSql.some(query => /SET LOCAL statement_timeout = '8s'/.test(query.text)), true);
    assert.equal(await storage.tickOrder('bob-order', 'ada', {}, 1_005_000), null);
    assert.equal(failedEmailCleanupIntervalMs, 60 * 60 * 1000);
    assert.equal(await storage.purgeFailedEmails(), 2);
  } finally {
    await storage?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});

test('a dropped checked-out client returns 503 instead of crashing', async () => {
  const uncaught = [];
  const onUncaught = error => uncaught.push(error);
  process.on('uncaughtException', onUncaught);
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  let breakWrites = false;
  let breakReads = false;
  const clients = [];

  function answer(text) {
    if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ [text.slice(5)]: '0' }] };
    }
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 0, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(text) || /SET LOCAL (lock_timeout|statement_timeout)/.test(text)) return { rowCount: 0, rows: [] };
    if (/SELECT snapshot FROM/.test(text)) {
      return { rowCount: 1, rows: [{ snapshot: { users: {}, sessions: {}, courses: {}, orders: {} } }] };
    }
    throw new Error('unexpected disconnect-test query: ' + text);
  }

  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config) {
      const text = queryText(config);
      if (this.name === 'courtordered-read' && breakReads && /SELECT snapshot FROM/.test(text)) {
        return this.connect().then(client => new Promise((resolve, reject) => {
          client.observedListeners = client.listenerCount('error');
          process.nextTick(() => {
            const error = new Error('Connection terminated unexpectedly postgres://courtordered:secret-pass@127.0.0.1:5432/courtordered');
            client.emit('error', error);
            reject(error);
          });
        }).finally(() => client.release()));
      }
      return Promise.resolve(answer(text));
    }
    async connect() {
      const client = new EventEmitter();
      client.release = err => { client.released = true; client.releaseError = err; };
      client.query = config => {
        client.observedListeners = client.listenerCount('error');
        const text = queryText(config);
        if (breakWrites && /SELECT snapshot FROM/.test(text)) {
          const error = new Error('Connection terminated unexpectedly postgres://courtordered:secret-pass@127.0.0.1:5432/courtordered');
          return new Promise((resolve, reject) => {
            process.nextTick(() => {
              client.emit('error', error);
              reject(error);
            });
          });
        }
        return Promise.resolve(answer(text));
      };
      clients.push(client);
      return client;
    }
  }

  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  let storage;
  let server;
  try {
    storage = await createStorage(path.join(os.tmpdir(), 'co-disconnect-unused.json'), {
      users: {}, sessions: {}, courses: {}, orders: {},
    }, undefined, { Pool });
    const app = express();
    app.use('/api', storage.middleware);
    app.post('/api/touch', (_req, res) => {
      storage.save();
      res.json({ ok: true });
    });
    app.get('/api/report', (_req, res) => res.json({ ok: true }));
    app.use('/api', handleApiError);
    server = await new Promise(resolve => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    breakWrites = true;
    const write = await fetch(base + '/api/touch', { method: 'POST' });
    assert.equal(write.status, 503);
    assert.deepEqual(await write.json(), { error: 'Storage temporarily unavailable' });
    const writeClient = clients.at(-1);
    assert.equal(writeClient.observedListeners > 0, true);
    assert.equal(writeClient.listenerCount('error'), 0);
    assert.equal(writeClient.released, true);
    assert.ok(writeClient.releaseError);

    breakWrites = false;
    breakReads = true;
    const read = await fetch(base + '/api/report');
    assert.equal(read.status, 503);
    const readBody = await read.json();
    assert.equal(readBody.error, 'Service temporarily unavailable');
    assert.match(readBody.refId, /^[0-9a-f-]{36}$/);
    const readClient = clients.at(-1);
    assert.equal(readClient.observedListeners > 0, true);
    assert.equal(readClient.listenerCount('error'), 0);
    assert.equal(uncaught.length, 0);
    const serialized = JSON.stringify(logged);
    assert.equal(serialized.includes('secret-pass'), false);
    assert.match(serialized, /\[redacted-url\]/);
    assert.match(serialized, /PostgreSQL client connection failed/);
  } finally {
    console.error = originalError;
    process.removeListener('uncaughtException', onUncaught);
    if (server) await new Promise(resolve => server.close(resolve));
    await storage?.close();
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
  }
});

test('hashed asset headers, catalog invalidation, and targeted learner routes', async () => {
  const serverSource = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storageSource = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const mounted = serverSource.indexOf('if(storage.middleware)');
  for (const route of ["app.get('/api/orders'", "app.get('/api/support'", "app.get('/api/order/:id'", "app.post('/api/order/:id/tick'"]) {
    assert.ok(serverSource.indexOf(route) < mounted, route);
  }
  assert.match(serverSource, /storage\.readOrdersForUser\(account\.id\)/);
  assert.match(serverSource, /storage\.readSupportForUser\(account\.id\)/);
  assert.match(serverSource, /storage\.readOrderForUser\(req\.params\.id, account\.id\)/);
  assert.match(serverSource, /storage\.tickOrder\(req\.params\.id, account\.id, req\.body\)/);
  assert.match(serverSource, /refreshCatalogCache\(\)/);
  assert.match(serverSource.slice(serverSource.indexOf("app.post('/api/admin/course'"), serverSource.indexOf("app.post('/api/admin/course/import'")), /refreshCatalogCache\(\)/);
  assert.match(serverSource, /mountHashedAssets\(app\)/);
  assert.match(serverSource, /purgeFailedEmails/);
  assert.match(storageSource, /watchCheckedOutClient/);
  assert.match(storageSource, /guardCheckedOutClients\(created\)/);
  assert.doesNotMatch(failedEmailCleanupSql, /courtordered_state|FOR UPDATE/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-assets-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)\n');
  fs.writeFileSync(path.join(dir, 'index.html'), '<html>home</html>');
  fs.writeFileSync(path.join(dir, 'plain.css'), 'body{}\n');
  const assetApp = express();
  assetApp.get('/', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.type('html').send(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'));
  });
  mountHashedAssets(assetApp, dir);
  assetApp.use(express.static(dir));
  const assetServer = await new Promise(resolve => {
    const listening = assetApp.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const assetBase = 'http://127.0.0.1:' + assetServer.address().port;
    const asset = await fetch(assetBase + '/assets/app-abc123.js');
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('cache-control'), hashedAssetCacheControl);
    assert.equal(await asset.text(), 'console.log(1)\n');
    const home = await fetch(assetBase + '/');
    assert.equal(home.headers.get('cache-control'), 'no-store');
    assert.equal((await home.text()).includes('home'), true);
    const plain = await fetch(assetBase + '/plain.css');
    assert.equal(String(plain.headers.get('cache-control') || '').includes('immutable'), false);
  } finally {
    await new Promise(resolve => assetServer.close(resolve));
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-live-perf-'));
  const dataFile = path.join(dataDir, 'db.json');
  const token = 'cd'.repeat(32);
  const now = Date.now();
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      ada: { id: 'ada', name: 'Ada Learner', email: 'ada@example.com', admin: true, password: 'secret-hash', salt: 'salt' },
      bob: { id: 'bob', name: 'Bob', email: 'bob@example.com', admin: false },
    },
    sessions: { [token]: { user: 'ada', expires: now + 60_000 } },
    courses: {},
    orders: {
      'ada-order': sampleOrder({ last: now - 5000, amount: 900, method: 'demo' }),
      'zelle-order': sampleOrder({
        id: 'zelle-order', paid: false, method: 'zelle', amount: 900, last: now,
        course: { ...sampleOrder().course, demo: false, lessons: [lesson()] },
      }),
      'bob-order': sampleOrder({ id: 'bob-order', user: 'bob' }),
    },
    supportThreads: {
      old: { id: 'old', owner: 'ada', subject: 'Older', status: 'open', updatedAt: '2026-01-01T00:00:00.000Z', messages: [{ id: 'm1', body: 'Earlier' }] },
      fresh: { id: 'fresh', owner: 'ada', subject: 'Newer', status: 'unread', updatedAt: '2026-02-01T00:00:00.000Z', messages: [{ id: 'm2', body: 'Later' }] },
      bob: { id: 'bob', owner: 'bob', subject: 'Private', status: 'open', updatedAt: '2026-03-01T00:00:00.000Z', messages: [{ id: 'm3', body: 'Hidden' }] },
    },
  }));
  const port = await new Promise(resolve => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const chosen = probe.address().port;
      probe.close(() => resolve(chosen));
    });
  });
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', PORT: String(port), DATA_FILE: dataFile, DEMO: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  try {
    await new Promise((resolve, reject) => {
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
    const base = 'http://127.0.0.1:' + port;
    const cookie = { cookie: 'co=' + token };
    const tick = await fetch(base + '/api/order/ada-order/tick', {
      method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: '{}',
    });
    const ticked = await tick.json();
    assert.equal(tick.status, 200, JSON.stringify(ticked));
    assert.equal(ticked.elapsed, 5);
    assert.equal(ticked.cert, undefined);
    assert.equal(ticked.index, 0);
    const again = await (await fetch(base + '/api/order/ada-order/tick', {
      method: 'POST', headers: { ...cookie, 'content-type': 'application/json' }, body: '{}',
    })).json();
    assert.equal(again.elapsed, 5);
    const anonymous = await fetch(base + '/api/orders');
    assert.equal(anonymous.status, 401);
    const orders = await fetch(base + '/api/orders', { headers: cookie });
    const orderList = await orders.json();
    assert.equal(orders.status, 200);
    assert.deepEqual(orderList.map(order => order.id).sort(), ['ada-order', 'zelle-order']);
    assert.equal(JSON.stringify(orderList).includes('HUGE-PRIVATE-LESSON'), false);
    assert.equal(JSON.stringify(orderList).includes('secret-hash'), false);
    const zelleSummary = orderList.find(order => order.id === 'zelle-order');
    assert.equal(zelleSummary.method, 'zelle');
    assert.equal(zelleSummary.amount, 900);
    assert.equal(zelleSummary.paid, false);
    const detail = await fetch(base + '/api/order/ada-order', { headers: cookie });
    const detailBody = await detail.json();
    assert.equal(detail.status, 200);
    assert.equal(detailBody.course.lessons[0].text, 'HUGE-PRIVATE-LESSON');
    assert.equal(detailBody.course.lessons[0].correct, undefined);
    assert.equal(detailBody.elapsed, 5);
    const zelle = await (await fetch(base + '/api/order/zelle-order', { headers: cookie })).json();
    assert.equal(zelle.paymentEmail, 'ada@example.com');
    assert.equal(zelle.amount, 900);
    assert.equal(zelle.course.lessons.length, 0);
    const hidden = await fetch(base + '/api/order/bob-order', { headers: cookie });
    assert.equal(hidden.status, 404);
    const support = await (await fetch(base + '/api/support', { headers: cookie })).json();
    assert.deepEqual(support.map(thread => thread.id), ['fresh', 'old']);
    assert.equal(JSON.stringify(support).includes('Hidden'), false);
    const blocked = await fetch(base + '/api/order/ada-order/tick', {
      method: 'POST', headers: { ...cookie, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(blocked.status, 403);
    const before = await (await fetch(base + '/api/catalog')).json();
    assert.equal(before.some(course => course.id === 'perf-sample'), false);
    const published = await fetch(base + '/api/admin/course', {
      method: 'POST',
      headers: { ...cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        id: 'perf-sample', title: 'Performance Sample', hours: 1, published: true, priceCents: 1000,
        category: 'Sample', description: 'Published immediately.',
        lessons: [{ title: 'Hour', text: 'Catalog must not include this lesson body.', question: 'Ready?', options: ['Yes', 'No'], correct: 0, minutes: 60 }],
      }),
    });
    assert.equal(published.status, 200, await published.clone().text());
    const after = await (await fetch(base + '/api/catalog')).json();
    const added = after.find(course => course.id === 'perf-sample');
    assert.equal(added.title, 'Performance Sample');
    assert.equal(added.priceCents, 1000);
    assert.equal(JSON.stringify(after).includes('Catalog must not include this lesson body.'), false);
  } finally {
    child.kill('SIGTERM');
  }
});

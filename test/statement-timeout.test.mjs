import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { apiErrorLogFields, handleApiError } from '../api-error.mjs';
import { countErrorCode, postgresTimeoutName } from '../identity-log.mjs';
import { handleServerError, httpErrorStatus, publicErrorCode } from '../server-error.mjs';
import { bigRowReadLimit, createBigRowGate } from '../big-row-read.mjs';
import { adminReadHeadroomMs, adminStatementBudgetMs, createStorage, identityQueryTimeoutMs, resolvePostgresTimeouts, startupParamsRejected, statementTimeoutLocalSql } from '../storage.mjs';

const root = path.resolve(import.meta.dirname, '..');

function normalize(config, params) {
  if (typeof config === 'string') return { text: config, values: params || [] };
  return { text: config.text, values: config.values || [], query_timeout: config.query_timeout };
}

function recordingPool() {
  const pools = [];
  const queries = [];
  function answer(query, poolName) {
    const text = query.text;
    if (text === 'SHOW statement_timeout') {
      return { rowCount: 1, rows: [{ statement_timeout: poolName === 'courtordered' ? '2min' : '10s' }] };
    }
    if (text === 'SHOW idle_in_transaction_session_timeout') {
      return { rowCount: 1, rows: [{ idle_in_transaction_session_timeout: poolName === 'courtordered' ? '90s' : '20s' }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)( READ ONLY)?$/.test(text) || /^SET LOCAL /.test(text)) return { rowCount: 0, rows: [] };
    if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
    if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema/.test(text)) return { rowCount: 0, rows: [] };
    if (/INSERT INTO user_profiles/.test(text)) return { rowCount: 1, rows: [] };
    if (/INSERT INTO courtordered_state/.test(text)) return { rowCount: 1, rows: [] };
    if (/jsonb_typeof\(snapshot/.test(text)) {
      return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
    }
    if (/SELECT snapshot FROM/.test(text)) {
      return { rowCount: 1, rows: [{ snapshot: { users: {}, sessions: {}, courses: {}, orders: {} } }] };
    }
    if (/SET snapshot = \$1/.test(text)) return { rowCount: 1, rows: [] };
    if (/SELECT course_library FROM/.test(text)) return { rowCount: 1, rows: [{ course_library: 'snapshot' }] };
    if (/SELECT course\.value FROM/.test(text)) return { rowCount: 1, rows: [{ value: { id: 'anger' } }] };
    if (text.includes('lessonCount') && text.includes('courtordered_state')) {
      return { rowCount: 1, rows: [{ courses: { anger: { id: 'anger', title: 'Anger', lessonCount: 1, hasSpanishLessons: false } }, orders: [], users: [] }] };
    }
    if (/snapshot #> ARRAY\['courses', \$1::text\]/.test(text)) {
      return { rowCount: 1, rows: [{ course: { id: query.values?.[0] || 'anger', lessons: [{ text: 'FULL-LESSON' }] } }] };
    }
    if (/jsonb_each\(COALESCE\(snapshot -> 'orders'/.test(text) && /->> 'user'/.test(text)) return { rowCount: 0, rows: [] };
    if (/UPDATE courtordered_state AS state/.test(text)) return { rowCount: 1, rows: [] };
    if (/snapshot #- ARRAY\['sessions'/.test(text)) return { rowCount: 1, rows: [] };
    throw new Error('unexpected query: ' + text);
  }
  class Pool {
    constructor(config) {
      this.config = config;
      this.name = config.application_name;
      pools.push(this);
    }
    on() {}
    async end() { this.ended = true; }
    query(config, params) {
      const query = normalize(config, params);
      queries.push({ pool: this.name, ...query });
      return Promise.resolve(answer(query, this.name));
    }
    async connect() {
      const pool = this;
      return {
        query(config, params) {
          const query = normalize(config, params);
          queries.push({ pool: pool.name, ...query });
          return Promise.resolve(answer(query, pool.name));
        },
        release() {},
      };
    }
  }
  return { Pool, pools, queries };
}

async function withDatabase(run) {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://courtordered:courtordered@127.0.0.1:5432/courtordered';
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
}

test('statement timeout defaults and env overrides stay in range', () => {
  assert.deepEqual(resolvePostgresTimeouts({}), {
    readStatementMs: 10_000,
    writeStatementMs: 120_000,
    readIdleInTransactionMs: 20_000,
    writeIdleInTransactionMs: 90_000,
    readCourseStatementMs: 15_000,
    narrationStatementMs: 25_000,
    legacySessionStatementMs: 10_000,
    importStatementMs: 180_000,
    adminReadTimeoutMs: 15_000,
  });
  assert.equal(adminReadHeadroomMs, 2_000);
  assert.equal(adminStatementBudgetMs(15_000), 17_000);
  assert.equal(adminStatementBudgetMs(598_000), 600_000);
  assert.equal(adminStatementBudgetMs(600_000), 600_000);
  assert.equal(statementTimeoutLocalSql(adminStatementBudgetMs(15_000)), "SET LOCAL statement_timeout = '17s'");
  assert.deepEqual(resolvePostgresTimeouts({
    PG_READ_STATEMENT_TIMEOUT_MS: '11000',
    PG_WRITE_STATEMENT_TIMEOUT_MS: '90000',
    PG_READ_IDLE_IN_TRANSACTION_TIMEOUT_MS: '15000',
    PG_WRITE_IDLE_IN_TRANSACTION_TIMEOUT_MS: '60000',
    PG_READ_COURSE_STATEMENT_TIMEOUT_MS: '16000',
    PG_NARRATION_STATEMENT_TIMEOUT_MS: '30000',
    PG_LEGACY_SESSION_STATEMENT_TIMEOUT_MS: '12000',
    PG_IMPORT_STATEMENT_TIMEOUT_MS: '240000',
    PG_ADMIN_READ_TIMEOUT_MS: '45000',
  }), {
    readStatementMs: 11_000,
    writeStatementMs: 90_000,
    readIdleInTransactionMs: 15_000,
    writeIdleInTransactionMs: 60_000,
    readCourseStatementMs: 16_000,
    narrationStatementMs: 30_000,
    legacySessionStatementMs: 12_000,
    importStatementMs: 240_000,
    adminReadTimeoutMs: 45_000,
  });
  const invalid = resolvePostgresTimeouts({
    PG_READ_STATEMENT_TIMEOUT_MS: '999',
    PG_WRITE_STATEMENT_TIMEOUT_MS: '600001',
    PG_READ_IDLE_IN_TRANSACTION_TIMEOUT_MS: '0',
    PG_WRITE_IDLE_IN_TRANSACTION_TIMEOUT_MS: '15s',
    PG_READ_COURSE_STATEMENT_TIMEOUT_MS: '015000',
    PG_NARRATION_STATEMENT_TIMEOUT_MS: '',
    PG_LEGACY_SESSION_STATEMENT_TIMEOUT_MS: '-10',
    PG_IMPORT_STATEMENT_TIMEOUT_MS: '180000',
    PG_ADMIN_READ_TIMEOUT_MS: '999',
  });
  assert.equal(invalid.readStatementMs, 10_000);
  assert.equal(invalid.writeStatementMs, 120_000);
  assert.equal(invalid.readIdleInTransactionMs, 20_000);
  assert.equal(invalid.writeIdleInTransactionMs, 90_000);
  assert.equal(invalid.readCourseStatementMs, 15_000);
  assert.equal(invalid.narrationStatementMs, 25_000);
  assert.equal(invalid.legacySessionStatementMs, 10_000);
  assert.equal(invalid.importStatementMs, 180_000);
  assert.equal(invalid.adminReadTimeoutMs, 15_000);
  assert.equal(resolvePostgresTimeouts({ PG_ADMIN_READ_TIMEOUT_MS: '600001' }).adminReadTimeoutMs, 15_000);
  assert.equal(resolvePostgresTimeouts({ PG_ADMIN_READ_TIMEOUT_MS: '1000' }).adminReadTimeoutMs, 1_000);
  assert.equal(resolvePostgresTimeouts({ PG_ADMIN_READ_TIMEOUT_MS: '600000' }).adminReadTimeoutMs, 600_000);
  assert.equal(resolvePostgresTimeouts({ PG_ADMIN_READ_TIMEOUT_MS: '30s' }).adminReadTimeoutMs, 15_000);
  assert.equal(resolvePostgresTimeouts({ PG_ADMIN_READ_TIMEOUT_MS: '0' }).adminReadTimeoutMs, 15_000);
  assert.equal(statementTimeoutLocalSql(15_000), "SET LOCAL statement_timeout = '15s'");
  assert.equal(statementTimeoutLocalSql(15_500), "SET LOCAL statement_timeout = '15500ms'");
  assert.throws(() => statementTimeoutLocalSql(0), /Invalid statement timeout/);
});

test('pools set server timeouts above client read budgets and below multi-minute runaways', async () => {
  const recorded = recordingPool();
  const logged = [];
  const original = console.log;
  console.log = (message, fields) => logged.push({ message, fields });
  let storage;
  await withDatabase(async () => {
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-statement-timeout.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool: recorded.Pool });
      await storage.logEffectiveTimeouts();
      const read = recorded.pools.find(pool => pool.name === 'courtordered-read').config;
      const write = recorded.pools.find(pool => pool.name === 'courtordered').config;
      assert.equal(read.max, 6);
      assert.equal(write.max, 4);
      assert.equal(read.connectionTimeoutMillis, 5000);
      assert.equal(write.connectionTimeoutMillis, 5000);
      assert.equal(read.statement_timeout, 10_000);
      assert.equal(read.idle_in_transaction_session_timeout, 20_000);
      assert.equal(write.statement_timeout, 120_000);
      assert.equal(write.idle_in_transaction_session_timeout, 90_000);
      assert.ok(read.statement_timeout > identityQueryTimeoutMs);
      assert.ok(read.statement_timeout - identityQueryTimeoutMs <= 2_000);
      assert.ok(write.statement_timeout > 20_000);
      assert.ok(write.idle_in_transaction_session_timeout > 21_000);
      assert.equal(read.application_name, 'courtordered-read');
      assert.equal(write.application_name, 'courtordered');
      assert.equal(recorded.queries.filter(query => query.text === 'SHOW statement_timeout' && query.pool === 'courtordered').length, 1);
      assert.equal(recorded.queries.filter(query => query.text === 'SHOW idle_in_transaction_session_timeout' && query.pool === 'courtordered').length, 1);
      assert.equal(recorded.queries.filter(query => query.text === 'SHOW statement_timeout' && query.pool === 'courtordered-read').length, 1);
      assert.equal(recorded.queries.filter(query => query.text === 'SHOW idle_in_transaction_session_timeout' && query.pool === 'courtordered-read').length, 1);
      assert.equal(recorded.queries.filter(query => query.text.startsWith('SHOW ')).every(query => query.query_timeout === 3000), true);

      const backfill = recorded.queries.find(query => /INSERT INTO user_profiles/.test(query.text) && /jsonb_each/.test(query.text));
      assert.equal(backfill.pool, 'courtordered');
      assert.equal(backfill.query_timeout, 20_000);
      assert.equal(recorded.queries.some(query => /CREATE INDEX IF NOT EXISTS user_sessions_expires_at_idx/.test(query.text)), true);
      assert.equal(recorded.queries.some(query => query.pool === 'courtordered' && /SET LOCAL statement_timeout/.test(query.text)), false);

      const beforeWrite = recorded.queries.length;
      await storage.change(snapshot => { snapshot.orders.touched = { id: 'touched' }; });
      const writeSql = recorded.queries.slice(beforeWrite).map(query => query.text);
      assert.equal(writeSql.includes("SET LOCAL lock_timeout = '5s'"), true);
      assert.equal(writeSql.includes("SET LOCAL statement_timeout = '120s'"), true);
      assert.equal(writeSql.some(text => /SET snapshot = \$1/.test(text)), true);
      assert.equal(writeSql.some(text => /FOR UPDATE/.test(text)), true);

      const beforeLegacy = recorded.queries.length;
      assert.equal(await storage.deleteLegacySession('ab'.repeat(32)), true);
      const legacySql = recorded.queries.slice(beforeLegacy);
      assert.deepEqual(legacySql.map(query => query.text).slice(0, 3), [
        'BEGIN',
        "SET LOCAL lock_timeout = '5s'",
        "SET LOCAL statement_timeout = '10s'",
      ]);
      assert.equal(legacySql.at(-2).query_timeout, identityQueryTimeoutMs);
      assert.equal(legacySql.at(-1).text, 'COMMIT');

      assert.deepEqual(await storage.readCourses([]), []);
      const beforeCourses = recorded.queries.length;
      const courses = await storage.readCourses(['anger']);
      assert.deepEqual(courses, [{ id: 'anger' }]);
      const courseSql = recorded.queries.slice(beforeCourses);
      assert.match(courseSql[0].text, /SELECT course_library FROM/);
      assert.deepEqual(courseSql.slice(1).map(query => query.text), [
        'BEGIN READ ONLY',
        "SET LOCAL statement_timeout = '15s'",
        courseSql[3].text,
        'COMMIT',
      ]);
      assert.equal(courseSql.slice(1).every(query => query.pool === 'courtordered-read'), true);
      assert.equal(courseSql[3].query_timeout, 12_000);
      assert.match(courseSql[3].text, /jsonb_each\(snapshot -> 'courses'\)/);

      const beforeNarration = recorded.queries.length;
      const saved = await storage.attachGoogleNarration({
        id: 'anger',
        lessons: [{ text: 'Hello', narration: {} }],
      }, ['wavenet-abc.mp3']);
      assert.equal(saved, true);
      const narrationSql = recorded.queries.slice(beforeNarration);
      const beginAt = narrationSql.findIndex(query => query.text === 'BEGIN');
      assert.match(narrationSql[0].text, /SELECT course_library FROM/);
      assert.equal(narrationSql[beginAt + 1].text, "SET LOCAL statement_timeout = '25s'");
      assert.equal(narrationSql[beginAt + 1].pool, 'courtordered');
      assert.equal(narrationSql[beginAt + 2].query_timeout, 20_000);
      assert.match(narrationSql[beginAt + 2].text, /UPDATE courtordered_state AS state/);
      assert.equal(narrationSql.at(-1).text, 'COMMIT');
    } finally {
      console.log = original;
      await storage?.close();
    }
  });
  assert.deepEqual(logged, [
    { message: 'PostgreSQL pool timeouts', fields: { pool: 'courtordered', statementTimeoutMs: 120_000, idleInTransactionMs: 90_000 } },
    { message: 'PostgreSQL pool timeouts', fields: { pool: 'courtordered-read', statementTimeoutMs: 10_000, idleInTransactionMs: 20_000 } },
    { message: 'Profile backfill', fields: { step: 'profile_backfill', pool: 'write', elapsedMs: logged.find(entry => entry.message === 'Profile backfill')?.fields.elapsedMs } },
    { message: 'PostgreSQL effective timeouts', fields: { pool: 'courtordered', statementTimeout: '2min', idleInTransactionTimeout: '90s' } },
    { message: 'PostgreSQL effective timeouts', fields: { pool: 'courtordered-read', statementTimeout: '10s', idleInTransactionTimeout: '20s' } },
  ]);
  assert.equal(JSON.stringify(logged).includes('postgres://'), false);
  assert.equal(JSON.stringify(logged).includes('courtordered:courtordered'), false);
});

test('an env override changes pool timeouts and the snapshot import uses a longer local budget', async () => {
  const recorded = recordingPool();
  const original = console.log;
  console.log = () => {};
  await withDatabase(async () => {
    let storage;
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-statement-timeout-env.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, {
        Pool: recorded.Pool,
        env: {
          PG_READ_STATEMENT_TIMEOUT_MS: '11000',
          PG_WRITE_STATEMENT_TIMEOUT_MS: 'nope',
          PG_READ_COURSE_STATEMENT_TIMEOUT_MS: '18000',
          PG_WRITE_IDLE_IN_TRANSACTION_TIMEOUT_MS: '75000',
        },
      });
      const read = recorded.pools.find(pool => pool.name === 'courtordered-read').config;
      const write = recorded.pools.find(pool => pool.name === 'courtordered').config;
      assert.equal(read.statement_timeout, 11_000);
      assert.equal(write.statement_timeout, 120_000);
      assert.equal(write.idle_in_transaction_session_timeout, 75_000);
      const before = recorded.queries.length;
      await storage.readCourses(['anger']);
      const courseQueries = recorded.queries.slice(before);
      const timeoutAt = courseQueries.findIndex(query => query.text === "SET LOCAL statement_timeout = '18s'");
      assert.ok(timeoutAt > 0);
      assert.match(courseQueries[0].text, /SELECT course_library FROM/);
    } finally {
      console.log = original;
      await storage?.close();
    }
  });

  const imported = recordingPool();
  console.log = () => {};
  await withDatabase(async () => {
    try {
      const storage = await createStorage(path.join(os.tmpdir(), 'co-statement-timeout-import.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, 'db:init', { Pool: imported.Pool });
      assert.equal(storage, null);
      const insertAt = imported.queries.findIndex(query => /INSERT INTO courtordered_state/.test(query.text));
      assert.ok(insertAt > 2);
      assert.deepEqual(imported.queries.slice(insertAt - 2, insertAt + 2).map(query => query.text), [
        'BEGIN',
        "SET LOCAL statement_timeout = '180s'",
        imported.queries[insertAt].text,
        'COMMIT',
      ]);
      assert.equal(imported.queries[insertAt].pool, 'courtordered');
      assert.ok(imported.queries[insertAt].values[0].users);
      assert.equal(imported.pools.length, 1);
      assert.equal(imported.pools[0].config.statement_timeout, 120_000);
      assert.equal(imported.pools[0].ended, true);
      assert.equal(imported.queries.some(query => /CREATE INDEX IF NOT EXISTS user_profiles_email_idx/.test(query.text)), true);
    } finally {
      console.log = original;
    }
  });
});

test('SQLSTATE 57014 maps to a statement timeout instead of a generic 500', async () => {
  const timeout = Object.assign(new Error('canceling statement due to statement timeout for ada@example.com'), {
    code: '57014',
  });
  assert.equal(postgresTimeoutName(timeout), 'STATEMENT_TIMEOUT');
  assert.equal(countErrorCode(timeout), 'STATEMENT_TIMEOUT');
  assert.equal(publicErrorCode(timeout), 'STATEMENT_TIMEOUT');
  assert.equal(httpErrorStatus(timeout), 503);
  const fields = apiErrorLogFields(timeout, { method: 'GET', originalUrl: '/api/me?token=' + 'ab'.repeat(32) });
  assert.equal(fields.code, 'STATEMENT_TIMEOUT');
  assert.equal(fields.pgCode, '57014');
  assert.equal(fields.sqlState, '57014');
  assert.equal(fields.route, '/api/me');
  assert.equal(JSON.stringify(fields).includes('ada@example.com'), false);
  assert.equal(JSON.stringify(fields).includes('ab'.repeat(32)), false);

  const idle = Object.assign(new Error('terminating connection due to idle-in-transaction timeout'), { code: '25P03' });
  assert.equal(postgresTimeoutName(idle), 'IDLE_IN_TRANSACTION_TIMEOUT');
  assert.equal(countErrorCode(idle), 'IDLE_IN_TRANSACTION_TIMEOUT');
  assert.equal(httpErrorStatus(idle), 503);
  const idleFields = apiErrorLogFields(idle, { method: 'POST', path: '/api/buy' });
  assert.equal(idleFields.code, 'IDLE_IN_TRANSACTION_TIMEOUT');
  assert.equal(idleFields.pgCode, '25P03');

  const locked = Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
  assert.equal(postgresTimeoutName(locked), '');
  assert.equal(countErrorCode(locked), '55P03');
  assert.equal(apiErrorLogFields(locked, { method: 'POST', path: '/api/order/1/tick' }).code, '55P03');
  assert.equal(apiErrorLogFields(new Error('Query read timeout'), { method: 'GET', path: '/api/me' }).code, 'QUERY_READ_TIMEOUT');
  assert.equal(countErrorCode(new Error('Query read timeout')), 'QUERY_READ_TIMEOUT');

  const logged = [];
  const original = console.error;
  console.error = (message, details) => logged.push({ message, details });
  const app = express();
  app.get('/api/me', (req, res, next) => next(timeout));
  app.use('/api', handleApiError);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/me');
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error, 'Service temporarily unavailable');
    assert.match(body.refId, /^[0-9a-f-]{36}$/);
    assert.equal(Object.keys(body).sort().join(), 'error,refId');
    assert.equal(logged[0].message, 'API request failed');
    assert.equal(logged[0].details.code, 'STATEMENT_TIMEOUT');
    assert.equal(logged[0].details.pgCode, '57014');
    assert.equal(JSON.stringify(body).includes('57014'), false);
  } finally {
    console.error = original;
    await new Promise(resolve => server.close(resolve));
  }

  const serverLogged = [];
  console.error = value => serverLogged.push(String(value));
  const pages = express();
  pages.get('/api/slow', (req, res, next) => next(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })));
  pages.get('/api/other', (req, res, next) => next(new Error('nope')));
  pages.use(handleServerError);
  const pageServer = await new Promise(resolve => {
    const listening = pages.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const base = 'http://127.0.0.1:' + pageServer.address().port;
    const slow = await fetch(base + '/api/slow');
    const slowBody = await slow.json();
    assert.equal(slow.status, 503);
    assert.equal(slowBody.error, 'Something went wrong');
    const record = JSON.parse(serverLogged.at(-1));
    assert.equal(record.code, 'STATEMENT_TIMEOUT');
    assert.equal(record.status, 503);
    assert.equal(record.route, '/api/slow');
    const other = await fetch(base + '/api/other');
    assert.equal(other.status, 500);
  } finally {
    console.error = original;
    await new Promise(resolve => pageServer.close(resolve));
  }
});

test('a pooler that rejects timeout startup params is retried once and the site still starts', async () => {
  assert.equal(startupParamsRejected(new Error('unsupported startup parameter: statement_timeout')), true);
  assert.equal(startupParamsRejected(new Error('unsupported startup parameter: idle_in_transaction_session_timeout postgres://courtordered:secret@db/courtordered')), true);
  assert.equal(startupParamsRejected(new Error('password authentication failed')), false);
  assert.equal(startupParamsRejected(new Error('Connection terminated unexpectedly')), false);

  const attempts = [];
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message, fields) => warnings.push({ message, fields });
  const originalLog = console.log;
  console.log = () => {};
  class Pool {
    constructor(config) {
      this.options = config;
      this.name = config.application_name;
    }
    on() {}
    async end() { this.ended = true; }
    connect(callback) {
      const rejected = this.options.statement_timeout != null || this.options.idle_in_transaction_session_timeout != null;
      attempts.push({
        pool: this.options.application_name,
        application_name: this.options.application_name,
        statement_timeout: this.options.statement_timeout,
        idle_in_transaction_session_timeout: this.options.idle_in_transaction_session_timeout,
      });
      const finish = (error, client) => {
        if (typeof callback === 'function') {
          callback(error, client);
          return;
        }
        return error ? Promise.reject(error) : Promise.resolve(client);
      };
      if (rejected) return finish(new Error('unsupported startup parameter: statement_timeout postgres://courtordered:secret@db/courtordered'));
      return finish(null, {
        query: (config, params) => Promise.resolve(startupAnswer(normalize(config, params))),
        release() {},
        on() {},
        removeListener() {},
      });
    }
    query(config, params) {
      return this.connect().then(client => client.query(config, params).finally(() => client.release()));
    }
  }

  let storage;
  await withDatabase(async () => {
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-startup-param-retry.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      assert.ok(storage.pool);
      assert.ok(storage.readPool);
      const writeAttempts = attempts.filter(attempt => attempt.pool === 'courtordered');
      const readAttempts = attempts.filter(attempt => attempt.pool === 'courtordered-read');
      assert.equal(writeAttempts[0].statement_timeout, 120_000);
      assert.equal(writeAttempts[0].idle_in_transaction_session_timeout, 90_000);
      assert.equal(writeAttempts[0].application_name, 'courtordered');
      assert.equal(writeAttempts[1].statement_timeout, undefined);
      assert.equal(writeAttempts[1].idle_in_transaction_session_timeout, undefined);
      assert.equal(writeAttempts[1].application_name, 'courtordered');
      assert.equal(readAttempts[0].application_name, 'courtordered-read');
      assert.equal(readAttempts[0].statement_timeout, 10_000);
      assert.equal(readAttempts[1].statement_timeout, undefined);
      assert.equal(readAttempts[1].application_name, 'courtordered-read');
      const before = attempts.length;
      const client = await storage.pool.connect();
      client.release();
      assert.equal(attempts.length, before + 1);
      assert.equal(attempts.at(-1).statement_timeout, undefined);
      assert.equal(attempts.at(-1).application_name, 'courtordered');
      await new Promise((resolve, reject) => {
        storage.readPool.connect((error, connected, done) => {
          if (error) reject(error);
          else {
            assert.equal(typeof done, 'function');
            assert.equal(done, connected.release);
            done();
            resolve();
          }
        });
      });
    } finally {
      console.warn = originalWarn;
      console.log = originalLog;
      await storage?.close();
    }
  });
  assert.deepEqual(warnings, [
    { message: 'PostgreSQL timeout startup params rejected', fields: { pool: 'courtordered' } },
    { message: 'PostgreSQL timeout startup params rejected', fields: { pool: 'courtordered-read' } },
  ]);
  assert.equal(JSON.stringify(warnings).includes('secret'), false);
  assert.equal(JSON.stringify(warnings).includes('postgres://'), false);
  assert.equal(warnings.length, 2);
});

test('a connection error that is not a startup-parameter rejection is not retried', async () => {
  const attempts = [];
  const warnings = [];
  const originalWarn = console.warn;
  const originalLog = console.log;
  const originalError = console.error;
  console.warn = (message, fields) => warnings.push({ message, fields });
  console.log = () => {};
  console.error = () => {};
  class Pool {
    constructor(config) { this.options = config; }
    on() {}
    async end() {}
    connect(callback) {
      attempts.push({
        statement_timeout: this.options.statement_timeout,
        idle_in_transaction_session_timeout: this.options.idle_in_transaction_session_timeout,
        application_name: this.options.application_name,
      });
      const error = new Error('password authentication failed');
      if (typeof callback === 'function') {
        callback(error);
        return;
      }
      return Promise.reject(error);
    }
    query(config, params) {
      return this.connect().then(client => client.query(config, params));
    }
  }
  await withDatabase(async () => {
    try {
      await assert.rejects(() => createStorage(path.join(os.tmpdir(), 'co-startup-auth.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool }), /password authentication failed/);
    } finally {
      console.warn = originalWarn;
      console.log = originalLog;
      console.error = originalError;
    }
  });
  assert.ok(attempts.length >= 1);
  const writes = attempts.filter(attempt => attempt.application_name === 'courtordered');
  const reads = attempts.filter(attempt => attempt.application_name === 'courtordered-read');
  assert.ok(writes.length >= 1);
  assert.equal(writes.every(attempt => attempt.statement_timeout === 120_000 && attempt.idle_in_transaction_session_timeout === 90_000), true);
  assert.equal(reads.every(attempt => attempt.statement_timeout === 10_000 && attempt.idle_in_transaction_session_timeout === 20_000), true);
  assert.deepEqual(warnings, []);
});

test('SHOW failures are logged with the pool name and do not stop startup', async () => {
  const errors = [];
  const logged = [];
  const originalError = console.error;
  const originalLog = console.log;
  console.error = (message, fields) => errors.push({ message, fields });
  console.log = (message, fields) => logged.push({ message, fields });
  class Pool {
    constructor(config) {
      this.options = config;
      this.name = config.application_name;
    }
    on() {}
    async end() {}
    query(config) {
      const text = typeof config === 'string' ? config : config.text;
      if (text === 'SHOW statement_timeout' || text === 'SHOW idle_in_transaction_session_timeout') {
        throw new Error('SHOW failed postgres://courtordered:secret@db/courtordered');
      }
      return Promise.resolve(startupAnswer(normalize(config)));
    }
    async connect() {
      return { query: config => this.query(config), release() {} };
    }
  }
  let storage;
  await withDatabase(async () => {
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-show-failed.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      assert.ok(storage.readPool);
      assert.equal(errors.length, 0);
      await storage.logEffectiveTimeouts();
      assert.deepEqual(await storage.readCourses([]), []);
    } finally {
      console.error = originalError;
      console.log = originalLog;
      await storage?.close();
    }
  });
  assert.deepEqual(errors, [
    { message: 'PostgreSQL effective timeouts failed', fields: { pool: 'courtordered' } },
    { message: 'PostgreSQL effective timeouts failed', fields: { pool: 'courtordered-read' } },
  ]);
  assert.equal(JSON.stringify(errors).includes('secret'), false);
  assert.equal(JSON.stringify(errors).includes('postgres://'), false);
  assert.equal(logged.some(entry => entry.message === 'PostgreSQL effective timeouts'), false);
  assert.equal(logged.filter(entry => entry.message === 'PostgreSQL pool timeouts').length, 2);
});

function startupAnswer(query) {
  const text = query.text;
  if (/^(BEGIN|COMMIT|ROLLBACK)( READ ONLY)?$/.test(text) || /^SET LOCAL /.test(text)) return { rowCount: 0, rows: [] };
  if (/information_schema\.columns/.test(text)) return { rowCount: 1, rows: [{ column_name: 'course_library' }] };
  if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|information_schema|INSERT INTO user_profiles/.test(text)) return { rowCount: 1, rows: [] };
  if (/jsonb_typeof\(snapshot/.test(text)) {
    return { rowCount: 1, rows: [{ users: 'object', sessions: 'object', courses: 'object', orders: 'object' }] };
  }
  if (/SELECT snapshot FROM/.test(text)) {
    return { rowCount: 1, rows: [{ snapshot: { users: {}, sessions: {}, courses: {}, orders: {} } }] };
  }
  if (text === 'SHOW statement_timeout') return { rowCount: 1, rows: [{ statement_timeout: '0' }] };
  if (text === 'SHOW idle_in_transaction_session_timeout') {
    return { rowCount: 1, rows: [{ idle_in_transaction_session_timeout: '0' }] };
  }
  throw new Error('unexpected startup query: ' + text);
}

test('advisory locks stay non-blocking and existing transaction timeouts stay in place', () => {
  const wavenet = fs.readFileSync(path.join(root, 'wavenet-batch.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  assert.equal(wavenet.includes('pg_try_advisory_lock(721514)'), true);
  assert.equal(wavenet.includes('pg_advisory_lock(721514)'), false);
  assert.equal(wavenet.includes('BEGIN'), false);
  assert.match(storage, /SET LOCAL lock_timeout = '5s'/);
  assert.match(storage, /SET LOCAL lock_timeout = '4s'/);
  assert.match(storage, /SET LOCAL statement_timeout = '8s'/);
  assert.match(storage, /SET LOCAL statement_timeout = '3s'/);
  assert.match(storage, /query_timeout: 20000/);
  assert.match(storage, /profileBackfillSql, query_timeout: 20000/);
  const snapshotWrite = storage.slice(storage.indexOf('async function withSnapshot'), storage.indexOf('function middleware'));
  assert.match(snapshotWrite, /SET LOCAL lock_timeout = '5s'/);
  assert.match(snapshotWrite, /statementTimeoutLocalSql\(timeouts\.writeStatementMs\)/);
});

test('effective timeout probes start after listen and do not stall pool creation', async () => {
  let releaseShow = () => {};
  const gate = new Promise(resolve => { releaseShow = resolve; });
  const shows = [];
  class Pool {
    constructor(config) { this.name = config.application_name; }
    on() {}
    async end() {}
    query(config) {
      const text = typeof config === 'string' ? config : config.text;
      if (text.startsWith('SHOW ')) {
        shows.push({ pool: this.name, text, query_timeout: config.query_timeout });
        return gate.then(() => ({ rowCount: 1, rows: [{ [text.slice(5)]: '1min' }] }));
      }
      return Promise.resolve(startupAnswer(normalize(config)));
    }
    async connect() {
      return { query: config => this.query(config), release() {} };
    }
  }
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const listen = server.slice(server.indexOf('app.listen'));
  const running = listen.indexOf("console.log('CourtOrdered.me running')");
  const probe = listen.indexOf('logEffectiveTimeouts');
  assert.ok(running > 0);
  assert.ok(probe > running);
  assert.match(listen, /void storage\.logEffectiveTimeouts\?\.\(\)/);

  let storage;
  const originalLog = console.log;
  const logged = [];
  console.log = (message, fields) => logged.push({ message, fields });
  await withDatabase(async () => {
    try {
      const started = Date.now();
      storage = await createStorage(path.join(os.tmpdir(), 'co-show-unawaited.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, { Pool });
      assert.ok(Date.now() - started < 500);
      assert.equal(shows.length, 0);
      const pending = storage.logEffectiveTimeouts();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(shows.length, 2);
      assert.equal(shows.every(query => query.query_timeout === 3000), true);
      const raced = await Promise.race([
        pending.then(() => 'done'),
        new Promise(resolve => setTimeout(() => resolve('waiting'), 40)),
      ]);
      assert.equal(raced, 'waiting');
      releaseShow();
      await pending;
    } finally {
      console.log = originalLog;
      await storage?.close();
    }
  });
  assert.deepEqual(logged.filter(entry => entry.message === 'PostgreSQL effective timeouts').map(entry => entry.fields.pool), [
    'courtordered',
    'courtordered-read',
  ]);
});

test('admin reads raise only their statement timeout and keep the big-row gate', async () => {
  assert.equal(bigRowReadLimit({}), 1);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '' }), 1);
  const recorded = recordingPool();
  const real = createBigRowGate({ limit: 1 });
  assert.equal(real.limit, 1);
  const waits = [];
  const bigRowGate = {
    limit: real.limit,
    stats: () => real.stats(),
    run(options) {
      waits.push(options.timeoutMs);
      return real.run(options);
    },
  };
  const original = console.log;
  console.log = () => {};
  let storage;
  await withDatabase(async () => {
    try {
      storage = await createStorage(path.join(os.tmpdir(), 'co-admin-timeout.json'), {
        users: {}, sessions: {}, courses: { anger: { id: 'anger', lessons: [{ text: 'FULL-LESSON' }] } }, orders: {},
      }, undefined, { Pool: recorded.Pool, bigRowGate, env: {} });
      const read = recorded.pools.find(pool => pool.name === 'courtordered-read').config;
      const write = recorded.pools.find(pool => pool.name === 'courtordered').config;
      assert.equal(read.statement_timeout, 10_000);
      assert.equal(read.idle_in_transaction_session_timeout, 20_000);
      assert.equal(write.statement_timeout, 120_000);
      const home = await storage.readAdminHome();
      assert.equal(home.courses[0].lessonCount, 1);
      assert.equal(home.courses[0].lessons, undefined);
      assert.equal(JSON.stringify(home).includes('FULL-LESSON'), false);
      const course = await storage.readAdminCourse('anger');
      assert.equal(course.lessons[0].text, 'FULL-LESSON');
      await storage.readUnlocked(() => null);
      await storage.readOrdersForUser('ada');
      const gated = waits.length;
      await storage.readCourses(['anger']);
      assert.equal(waits.length, gated);
      assert.deepEqual(waits, [15_000, 15_000, 8_000, 8_000]);
      const adminLocal = recorded.queries.filter(query => query.text === "SET LOCAL statement_timeout = '17s'");
      assert.equal(adminLocal.length, 2);
      assert.equal(adminLocal.every(query => query.pool === 'courtordered-read'), true);
      assert.equal(recorded.queries.find(query => query.text.includes('lessonCount')).query_timeout, 15_000);
      assert.equal(recorded.queries.find(query => /ARRAY\['courses', \$1::text\]/.test(query.text)).query_timeout, 15_000);
      const snapshot = recorded.queries.find(query => /SELECT snapshot FROM/.test(query.text) && !/FOR UPDATE/.test(query.text));
      assert.equal(snapshot.query_timeout, 8_000);
      const orders = recorded.queries.find(query => /->> 'user'/.test(query.text));
      assert.equal(orders.query_timeout, 8_000);
      assert.equal(recorded.queries.find(query => /SELECT course\.value FROM/.test(query.text)).query_timeout, 12_000);
      assert.equal(recorded.queries.some(query => query.text === "SET LOCAL statement_timeout = '15s'" && query.pool === 'courtordered-read'), true);
    } finally {
      console.log = original;
      await storage?.close();
    }
  });

  const overridden = recordingPool();
  console.log = () => {};
  await withDatabase(async () => {
    let next;
    try {
      next = await createStorage(path.join(os.tmpdir(), 'co-admin-timeout-env.json'), {
        users: {}, sessions: {}, courses: {}, orders: {},
      }, undefined, {
        Pool: overridden.Pool,
        env: { PG_ADMIN_READ_TIMEOUT_MS: '45000', PG_READ_STATEMENT_TIMEOUT_MS: '11000' },
      });
      const read = overridden.pools.find(pool => pool.name === 'courtordered-read').config;
      assert.equal(read.statement_timeout, 11_000);
      assert.equal(read.idle_in_transaction_session_timeout, 20_000);
      await next.readAdminHome();
      assert.equal(overridden.queries.find(query => query.text.includes('lessonCount')).query_timeout, 45_000);
      assert.equal(overridden.queries.some(query => query.text === "SET LOCAL statement_timeout = '47s'"), true);
      assert.equal(overridden.pools.find(pool => pool.name === 'courtordered').config.statement_timeout, 120_000);
    } finally {
      console.log = original;
      await next?.close();
    }
  });
});

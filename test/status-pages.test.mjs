import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import express from 'express';
import { createClientErrorHandler, createClientErrorLimiter, sanitizeClientReport, sanitizeRoute } from '../client-error.mjs';
import { handleServerError } from '../server-error.mjs';
import { renderRobots, renderSitemap } from '../src/public-seo.mjs';
import { catalogOutageEnabled, maintenanceEnabled, testHooksEnabled } from '../src/runtime-flags.mjs';
import { clientTestCrashRequested, maintenanceAssetPath, pathForLocale, renderStatusPage, statusModel } from '../src/status-pages.mjs';

const root = path.resolve(import.meta.dirname, '..');
const refId = '11111111-1111-4111-8111-111111111111';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitForOutput(server, pattern) {
  return new Promise(resolve => {
    const started = Date.now();
    const check = () => {
      const output = server.output();
      if (output.includes(pattern) || Date.now() - started > 2000) resolve(output);
      else setTimeout(check, 20);
    };
    check();
  });
}

function startServer(port, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-status-'));
  const dataFile = path.join(dir, 'db.json');
  fs.writeFileSync(dataFile, JSON.stringify({ users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {} }));
  const index = path.join(root, 'dist/index.html');
  if (!fs.existsSync(index)) {
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, '<!doctype html><html><head></head><body><div id="root"></div></body></html>');
  }
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_FILE: dataFile,
      DEMO: 'true',
      ...extra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(output || 'server did not start')), 15000);
    const onData = chunk => {
      output += chunk;
      if (output.includes('CourtOrdered.me running')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error('server exited ' + code + '\n' + output));
    });
  });
  return {
    dir,
    ready,
    output: () => output,
    stop: () => child.kill('SIGTERM'),
  };
}

test('maintenance and catalog-outage flags stay off unless explicitly enabled', () => {
  assert.equal(maintenanceEnabled({}), false);
  assert.equal(maintenanceEnabled({ MAINTENANCE_MODE: 'false' }), false);
  assert.equal(maintenanceEnabled({ MAINTENANCE_MODE: 'yes' }), false);
  assert.equal(maintenanceEnabled({ MAINTENANCE_MODE: ' TRUE ' }), true);
  assert.equal(maintenanceEnabled({ MAINTENANCE_MODE: '1' }), true);
  assert.equal(testHooksEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(testHooksEnabled({ NODE_ENV: 'test' }), true);
  assert.equal(catalogOutageEnabled({ NODE_ENV: 'production', SEO_CATALOG_OUTAGE: 'true' }), false);
  assert.equal(catalogOutageEnabled({ NODE_ENV: 'development', SEO_CATALOG_OUTAGE: '1' }), false);
  assert.equal(catalogOutageEnabled({ SEO_CATALOG_OUTAGE: 'true' }), false);
  assert.equal(catalogOutageEnabled({ NODE_ENV: 'test', SEO_CATALOG_OUTAGE: ' TRUE ' }), true);
  assert.equal(catalogOutageEnabled({ NODE_ENV: 'test', SEO_CATALOG_OUTAGE: 'false' }), false);
  assert.equal(catalogOutageEnabled({ NODE_ENV: 'test' }), false);
  assert.equal(maintenanceAssetPath('/assets/app.js'), true);
  assert.equal(maintenanceAssetPath('/robots.txt'), true);
  assert.equal(maintenanceAssetPath('/llms.txt'), true);
  assert.equal(maintenanceAssetPath('/llms-full.txt'), true);
  assert.equal(maintenanceAssetPath('/faq/'), false);
  assert.equal(maintenanceAssetPath('/api/order/x.js'), false);
  assert.equal(maintenanceAssetPath('/api/admin/refund-evidence/x.png'), false);
  assert.equal(pathForLocale('//evil.com/x', 'en'), '/evil.com/x');
  assert.equal(pathForLocale('/\\evil.com/x', 'en'), '/');
  assert.equal(pathForLocale('%2F%2Fevil.com/x', 'en'), '/evil.com/x');
  assert.equal(pathForLocale('%5Cevil.com/x', 'en'), '/');
  assert.equal(pathForLocale('/%09evil.com', 'en'), '/');
  assert.equal(pathForLocale('/%0Aevil.com', 'en'), '/');
  for (const sample of ['%2F%2Fevil.com/x', '%5Cevil.com', '/%09evil', '/%0Aevil']) {
    assert.doesNotMatch(renderStatusPage({ kind: 'oops', locale: 'en', path: sample, refId }), /href="\/\/|\\evil|%2F%2F|%5C|%09|%0A/i);
  }
  assert.equal(pathForLocale('//evil.com/x', 'es').includes('//evil.com'), false);
  const poisoned = renderStatusPage({ kind: 'oops', locale: 'en', path: '//evil.com/x', refId });
  const slashed = renderStatusPage({ kind: 'maintenance', locale: 'en', path: '/\\evil.com/x' });
  assert.doesNotMatch(poisoned + slashed, /href="\/\/evil\.com|\\evil/);
  assert.match(slashed, /href="\/"/);
  const spanishMissing = statusModel({ kind: 'not-found', locale: 'es', path: '/es/pagina-que-no-existe' });
  assert.equal(spanishMissing.languages.find(language => language.lang === 'en').href, '/');
  assert.equal(spanishMissing.languages.find(language => language.lang === 'es').href, '/es/');
  assert.equal(sanitizeRoute('/order/11111111-1111-4111-8111-111111111111?token=sekrit'), '/order/:id');
  assert.equal(sanitizeRoute('/reset/abcdefghijklmnopqrstuvwxyz0123456789'), '/reset/:id');
});

test('client error reports keep only safe fields and the limiter bounds memory', () => {
  const clean = sanitizeClientReport({
    code: 'CLIENT_RENDER',
    route: '/learn?email=ada@example.com&token=sekrit#paid',
    locale: 'ES',
    refId: refId.toUpperCase(),
    email: 'ada@example.com',
    name: 'Ada Learner',
    cookie: 'co=secret',
  });
  assert.deepEqual(clean, { code: 'CLIENT_RENDER', route: '/learn', locale: 'es', refId });
  assert.equal(sanitizeClientReport({ code: 'ada@example.com', route: '/learn', locale: 'en', refId }), null);
  assert.equal(sanitizeClientReport({ code: 'CLIENT_RENDER', route: '/learn?x=1', locale: 'en', refId: 'not-a-uuid' }), null);
  assert.equal(sanitizeClientReport(['CLIENT_RENDER']), null);

  const now = 1_000_000;
  const limiter = createClientErrorLimiter({ limit: 2, windowMs: 1000, maxKeys: 2, now: () => now });
  assert.equal(limiter.check('203.0.113.1', now).ok, true);
  assert.equal(limiter.check('203.0.113.1', now).ok, true);
  assert.equal(limiter.check('203.0.113.1', now).ok, false);
  assert.equal(limiter.check('203.0.113.1', now + 1000).ok, true);
  limiter.check('203.0.113.2', now);
  limiter.check('203.0.113.3', now);
  assert.ok(limiter.size() <= 2);

  const crashOn = clientTestCrashRequested({
    querySelector: () => ({ content: 'enabled' }),
  }, 'http://127.0.0.1/?clientError=1&email=ada@example.com');
  const crashOff = clientTestCrashRequested({
    querySelector: () => null,
  }, 'http://127.0.0.1/?clientError=1');
  assert.equal(crashOn, true);
  assert.equal(crashOff, false);
});

test('the 5xx handler returns sanitized HTML or JSON and never logs secrets', async () => {
  const logged = [];
  const original = console.error;
  console.error = value => logged.push(String(value));
  const app = express();
  app.get('/api/boom', (req, res, next) => {
    const error = new Error('password=super-secret-value ada@example.com SELECT * FROM users');
    error.name = 'QueryFailedError';
    error.code = '42601';
    error.status = 502;
    error.stack = 'Error\n    at /srv/server.mjs:1:1';
    next(error);
  });
  app.get('/forbidden', (req, res, next) => {
    const error = new Error('nope');
    error.status = 403;
    next(error);
  });
  app.get('/es/boom', (req, res, next) => {
    const error = new Error('password=super-secret-value');
    error.status = 500;
    error.code = 'TEST_FAILURE';
    next(error);
  });
  app.use(handleServerError);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const json = await fetch(base + '/api/boom?token=sekrit-token&email=ada@example.com');
    const body = await json.json();
    assert.equal(json.status, 502);
    assert.equal(json.headers.get('cache-control'), 'no-store');
    assert.equal(body.error, 'Something went wrong');
    assert.match(body.refId, /^[0-9a-f-]{36}$/);
    assert.equal(JSON.stringify(body).includes('super-secret-value'), false);
    assert.equal(JSON.stringify(body).includes('ada@example.com'), false);
    assert.equal(JSON.stringify(body).includes('SELECT'), false);
    const record = JSON.parse(logged.at(-1));
    assert.deepEqual(Object.keys(record).sort(), ['code', 'method', 'name', 'refId', 'route', 'status', 'timestamp']);
    assert.equal(record.route, '/api/boom');
    assert.equal(record.code, '42601');
    assert.equal(record.name, 'QueryFailedError');
    assert.equal(JSON.stringify(record).includes('super-secret-value'), false);
    assert.equal(JSON.stringify(record).includes('ada@example.com'), false);
    assert.equal(JSON.stringify(record).includes('sekrit-token'), false);
    assert.equal(JSON.stringify(record).includes('server.mjs'), false);

    const html = await fetch(base + '/es/boom?email=ada@example.com');
    const page = await html.text();
    assert.equal(html.status, 500);
    assert.equal(html.headers.get('cache-control'), 'no-store');
    assert.match(page, /<meta name="robots" content="noindex">/);
    assert.match(page, /Algo salió mal/);
    assert.match(page, /Nuestro equipo puede usar este ID de referencia para revisarlo/);
    assert.match(page, /ID de referencia:/);
    assert.match(page, /overflow-wrap:anywhere/);
    assert.doesNotMatch(page, /word-break:break-all/);
    assert.match(page, /href="tel:988"/);
    assert.match(page, /href="sms:988"/);
    assert.match(page, /href="sms:838255"/);
    assert.match(page, /mailto:support@courtordered\.me/);
    assert.match(page, /CourtOrdered/);
    assert.doesNotMatch(page, /Develup|DisabilityRecon|super-secret-value|ada@example\.com/);
    const rejected = await fetch(base + '/forbidden');
    const rejectedHtml = await rejected.text();
    assert.equal(rejected.status, 403);
    assert.match(rejectedHtml, /We couldn't complete that request/);
    assert.doesNotMatch(rejectedHtml, /We can't find that page/);
  } finally {
    console.error = original;
    await new Promise(resolve => server.close(resolve));
  }
});

test('sitemap and robots stay free of error and maintenance routes', () => {
  const xml = renderSitemap([{ id: 'anger', title: 'Anger Management', category: 'Anger Management', hours: 4, priceCents: 400, sellable: true }]);
  assert.match(xml, /https:\/\/courtordered\.me\/courses\/anger-management\//);
  assert.doesNotMatch(xml, /__test|client-error|\/oops|\/maintenance|\/404/);
  assert.match(renderRobots(), /Sitemap: https:\/\/courtordered\.me\/sitemap\.xml/);
  const page = renderStatusPage({ kind: 'maintenance', locale: 'en', path: '/' });
  assert.match(page, /Under maintenance/);
  assert.match(page, /content="noindex"/);
  assert.match(page, /CourtOrdered<span class="status-dot">\.me<\/span>/);
});

test('live 5xx, 404, client-error, and sitemap routes stay PII-free', async () => {
  const port = await freePort();
  const server = startServer(port);
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const html = await fetch(base + '/__test/error?token=sekrit-token');
    const english = await html.text();
    assert.equal(html.status, 500);
    assert.equal(html.headers.get('cache-control'), 'no-store');
    assert.match(english, /Something went wrong/);
    assert.match(english, /Our team can use this reference ID to look into it/);
    assert.match(renderStatusPage({ kind: 'oops', locale: 'en', refId, alerts: true }), /automatically sent to our team/);
    assert.match(statusModel({ kind: 'oops', locale: 'en', reportState: 'sent', alerts: true, alerted: true }).lead, /automatically sent to our team/);
    assert.match(statusModel({ kind: 'oops', locale: 'en', reportState: 'sent', alerts: true, alerted: false }).lead, /Our team can use this reference ID to look into it/);
    assert.doesNotMatch(statusModel({ kind: 'oops', locale: 'en', reportState: 'sent', alerts: true, alerted: false }).lead, /automatically sent/);
    assert.match(statusModel({ kind: 'oops', locale: 'en', reportState: 'sent', alerts: false, alerted: true }).lead, /Our team can use this reference ID to look into it/);
    assert.match(statusModel({ kind: 'oops', locale: 'es', reportState: 'sent', alerts: true, alerted: false }).lead, /Nuestro equipo puede usar este ID de referencia para revisarlo/);
    assert.match(statusModel({ kind: 'oops', locale: 'es', reportState: 'sent', alerts: true, alerted: true }).lead, /Enviamos automáticamente/);
    assert.match(statusModel({ kind: 'oops', locale: 'en', reportState: 'sent', alerts: true, alerted: false }).lead, /support@courtordered\.me/);
    assert.match(statusModel({ kind: 'oops', locale: 'es', reportState: 'sent', alerts: true, alerted: false }).lead, /support@courtordered\.me/);
    const pendingOff = statusModel({ kind: 'oops', locale: 'en', reportState: 'pending', alerts: false });
    assert.match(pendingOff.lead, /Our team can use this reference ID to look into it/);
    assert.doesNotMatch(pendingOff.lead, /sending an error report/);
    assert.match(statusModel({ kind: 'oops', locale: 'es', reportState: 'failed', alerts: false }).lead, /Nuestro equipo puede usar este ID de referencia/);
    assert.match(statusModel({ kind: 'oops', locale: 'en', reportState: 'pending', alerts: true }).lead, /sending an error report to our team now/);
    assert.match(english, /content="noindex"/);
    assert.equal((english.match(/name="co-error-alerts"/g) || []).length, 1);
    assert.doesNotMatch(english, /super-secret-value|ada@example\.com|sekrit-token/);
    const spanish = await fetch(base + '/es/__test/error');
    assert.equal(spanish.status, 500);
    assert.match(await spanish.text(), /Algo salió mal/);
    const json = await fetch(base + '/api/__test/error?email=ada@example.com');
    const failure = await json.json();
    assert.equal(json.status, 500);
    assert.equal(failure.error, 'Something went wrong');
    assert.equal(JSON.stringify(failure).includes('ada@example.com'), false);
    const log = await waitForOutput(server, '"route":"/api/__test/error"');
    assert.equal(log.includes('super-secret-value'), false);
    assert.equal(log.includes('ada@example.com'), false);
    assert.match(log, /"route":"\/api\/__test\/error"/);

    const missing = await fetch(base + '/nonexistent-xyz');
    const missingHtml = await missing.text();
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cache-control'), 'no-store');
    assert.match(missingHtml, /content="noindex"/);
    assert.equal((missingHtml.match(/name="co-error-alerts"/g) || []).length, 1);
    assert.match(missingHtml, /name="co-error-alerts" content="off"/);
    assert.match(missingHtml, /We can't find that page/);
    assert.match(missingHtml, /href="\/courses\/"/);
    assert.match(missingHtml, /href="\/faq\/"/);
    assert.match(missingHtml, /href="tel:988"/);
    assert.match(missingHtml, /mailto:support@courtordered\.me/);
    const missingEs = await fetch(base + '/es/pagina-que-no-existe');
    const missingEsHtml = await missingEs.text();
    assert.equal(missingEs.status, 404);
    assert.match(missingEsHtml, /No encontramos esa página/);
    assert.match(missingEsHtml, /Explorar cursos/);
    assert.equal((missingEsHtml.match(/name="co-error-alerts"/g) || []).length, 1);
    const privacy = await fetch(base + '/privacy');
    const privacyHtml = await privacy.text();
    assert.equal(privacy.status, 200);
    assert.match(privacyHtml, /id="root"/);
    assert.match(privacyHtml, /name="co-test-hooks" content="enabled"/);
    assert.equal((privacyHtml.match(/name="co-error-alerts"/g) || []).length, 1);

    const report = await fetch(base + '/api/client-error', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '203.0.113.80',
        'User-Agent': 'CourtOrderedTest ada@example.com',
      },
      body: JSON.stringify({
        code: 'CLIENT_RENDER',
        route: '/lesson?email=ada@example.com&token=sekrit#card',
        locale: 'en',
        refId,
        email: 'ada@example.com',
        name: 'Ada Learner',
        payment: '4242',
      }),
    });
    assert.equal(report.status, 202);
    assert.deepEqual(await report.json(), { ok: true, refId, alerted: false });
    const loggedText = await waitForOutput(server, refId);
    const logged = loggedText.split('\n').map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).find(entry => entry && entry.refId === refId);
    assert.ok(logged);
    assert.deepEqual(Object.keys(logged).sort(), ['code', 'locale', 'refId', 'route', 'timestamp', 'userAgent']);
    assert.equal(logged.route, '/lesson');
    assert.equal(logged.userAgent.includes('ada@example.com'), false);
    assert.match(logged.userAgent, /\[redacted\]/);
    assert.equal(JSON.stringify(logged).includes('4242'), false);
    assert.equal(JSON.stringify(logged).includes('Ada Learner'), false);

    const invalid = await fetch(base + '/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.81' },
      body: JSON.stringify({ code: 'nope email ada@example.com', route: '/x', locale: 'en', refId }),
    });
    assert.equal(invalid.status, 400);
    assert.equal(JSON.stringify(await invalid.json()).includes('ada@example.com'), false);
    const huge = await fetch(base + '/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.82' },
      body: JSON.stringify({ code: 'CLIENT_RENDER', route: '/', locale: 'en', refId, pad: 'x'.repeat(3000) }),
    });
    assert.equal(huge.status, 413);

    for (let i = 0; i < 10; i += 1) {
      const ok = await fetch(base + '/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.90' },
        body: JSON.stringify({ code: 'CLIENT_RENDER', route: '/', locale: 'en', refId }),
      });
      assert.equal(ok.status, 202, String(i));
    }
    const limited = await fetch(base + '/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.90' },
      body: JSON.stringify({ code: 'CLIENT_RENDER', route: '/', locale: 'en', refId }),
    });
    assert.equal(limited.status, 429);
    const other = await fetch(base + '/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.91' },
      body: JSON.stringify({ code: 'CLIENT_RENDER', route: '/', locale: 'en', refId }),
    });
    assert.equal(other.status, 202);

    const sitemap = await fetch(base + '/sitemap.xml');
    const xml = await sitemap.text();
    assert.equal(sitemap.status, 200);
    assert.doesNotMatch(xml, /__test|client-error|\/oops|\/maintenance/);
    const robots = await fetch(base + '/robots.txt');
    assert.equal(robots.status, 200);
    assert.equal(await robots.text(), renderRobots());
  } finally {
    server.stop();
  }
});

test('maintenance mode returns 503 pages, keeps health and assets available, and production ignores test hooks', async () => {
  const maintenancePort = await freePort();
  const productionPort = await freePort();
  const assetName = 'status-keep-' + crypto.randomBytes(4).toString('hex') + '.js';
  const assetPath = path.join(root, 'dist', 'assets', assetName);
  fs.mkdirSync(path.dirname(assetPath), { recursive: true });
  fs.writeFileSync(assetPath, 'console.log("asset")\n');
  const maintenance = startServer(maintenancePort, { MAINTENANCE_MODE: 'TRUE' });
  const production = startServer(productionPort, { NODE_ENV: 'production', SEO_CATALOG_OUTAGE: 'true' });
  try {
    await Promise.all([maintenance.ready, production.ready]);
    const base = 'http://127.0.0.1:' + maintenancePort;
    const health = await fetch(base + '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, maintenance: true });
    const home = await fetch(base + '/');
    const homeHtml = await home.text();
    assert.equal(home.status, 503);
    assert.equal(home.headers.get('retry-after'), '300');
    assert.equal(home.headers.get('cache-control'), 'no-store');
    assert.match(homeHtml, /content="noindex"/);
    assert.equal((homeHtml.match(/name="co-error-alerts"/g) || []).length, 1);
    assert.match(homeHtml, /Under maintenance/);
    assert.match(homeHtml, /href="tel:988"/);
    assert.match(homeHtml, /CourtOrdered/);
    assert.doesNotMatch(homeHtml, /Develup|DisabilityRecon/);
    const spanish = await fetch(base + '/es');
    assert.equal(spanish.status, 503);
    assert.match(await spanish.text(), /En mantenimiento/);
    const catalog = await fetch(base + '/api/catalog');
    assert.equal(catalog.status, 503);
    assert.equal(catalog.headers.get('retry-after'), '300');
    assert.deepEqual(await catalog.json(), { error: 'Service temporarily under maintenance', maintenance: true });
    const robots = await fetch(base + '/robots.txt');
    assert.equal(robots.status, 200);
    const asset = await fetch(base + '/assets/' + assetName);
    assert.equal(asset.status, 200);
    assert.equal(await asset.text(), 'console.log("asset")\n');
    const sitemap = await fetch(base + '/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.doesNotMatch(await sitemap.text(), /__test|client-error|\/oops|\/maintenance/);

    const live = 'http://127.0.0.1:' + productionPort;
    const faq = await fetch(live + '/faq/');
    assert.equal(faq.status, 200);
    assert.equal((await faq.text()).includes('co-test-hooks'), false);
    const hidden = await fetch(live + '/__test/error');
    assert.equal(hidden.status, 404);
    assert.equal((await hidden.text()).includes('super-secret-value'), false);
  } finally {
    maintenance.stop();
    production.stop();
    fs.rmSync(assetPath, { force: true });
  }
});

test('in-process client-error handler drops unexpected fields', async () => {
  const logged = [];
  const app = express();
  app.use(express.json({ limit: '2kb' }));
  app.post('/api/client-error', createClientErrorHandler({
    log: record => logged.push(record),
    address: () => '203.0.113.7',
  }));
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const response = await fetch(base + '/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'ua ada@example.com' },
      body: JSON.stringify({ code: 'CLIENT_RENDER', route: '/x?email=ada@example.com', locale: 'en', refId, cookie: 'secret' }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { ok: true, refId, alerted: false });
    assert.equal(logged[0].route, '/x');
    assert.equal(Object.hasOwn(logged[0], 'cookie'), false);
    const alerting = express();
    alerting.use(express.json({ limit: '2kb' }));
    alerting.post('/api/client-error', createClientErrorHandler({
      log: () => {},
      address: () => '203.0.113.8',
      onAccepted: () => ({ alerted: true }),
    }));
    const alertingServer = await new Promise(resolve => {
      const listening = alerting.listen(0, '127.0.0.1', () => resolve(listening));
    });
    try {
      const alerted = await fetch('http://127.0.0.1:' + alertingServer.address().port + '/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'CLIENT_RENDER', route: '/faq/', locale: 'es', refId }),
      });
      assert.equal(alerted.status, 202);
      assert.deepEqual(await alerted.json(), { ok: true, refId, alerted: true });
    } finally {
      await new Promise(resolve => alertingServer.close(resolve));
    }
    assert.equal(logged[0].userAgent.includes('ada@example.com'), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

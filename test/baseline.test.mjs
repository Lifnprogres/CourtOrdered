import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { clientAddress } from '../src/client-address.mjs';
import { cycleDialogFocus } from '../src/dialog-focus.js';
import { CONTENT_SECURITY_POLICY, STRICT_TRANSPORT_SECURITY } from '../src/security-headers.mjs';

const root = path.resolve(import.meta.dirname, '..');

function request(socket, forwarded, extra = {}) {
  return { socket: { remoteAddress: socket }, headers: { 'x-forwarded-for': forwarded, ...extra } };
}

test('client IP follows Cloudflare and DigitalOcean hops and ignores spoofed prefixes', () => {
  const cloudflare = clientAddress(request('10.0.0.8', '198.51.100.9, 203.0.113.20, 104.16.0.5', {
    'cf-connecting-ip': '203.0.113.20',
  }));
  const other = clientAddress(request('10.0.0.8', '198.51.100.9, 203.0.113.21, 104.16.0.5'));
  const direct = clientAddress(request('203.0.113.50', '198.51.100.9', { 'cf-connecting-ip': '198.51.100.9' }));
  const platformOnly = clientAddress(request('10.0.0.8', '203.0.113.30'));
  const stripped = clientAddress(request('10.1.0.4', '104.24.0.8', { 'cf-connecting-ip': '203.0.113.40' }));
  assert.equal(cloudflare, '203.0.113.20');
  assert.equal(other, '203.0.113.21');
  assert.notEqual(cloudflare, other);
  assert.equal(direct, '203.0.113.50');
  assert.equal(platformOnly, '203.0.113.30');
  assert.equal(stripped, '203.0.113.40');
});

test('dialog focus cycles inside the refund modal and escape is handled by the caller', () => {
  const items = ['date', 'reason', 'file', 'cancel', 'submit'];
  assert.equal(cycleDialogFocus(items, 'submit', false), 'date');
  assert.equal(cycleDialogFocus(items, 'date', true), 'submit');
  assert.equal(cycleDialogFocus(items, 'reason', false), null);
  assert.equal(cycleDialogFocus(items, 'outside', false), 'date');
  const portal = fs.readFileSync(path.join(root, 'src/design/client/ClientPortal.jsx'), 'utf8');
  assert.match(portal, /event\.key === 'Escape'/);
  assert.match(portal, /A refund request is available only after you complete the course\./);
  assert.match(portal, /cycleDialogFocus/);
});

test('FAQ describes the real timer and the Zelle discount', () => {
  const sections = fs.readFileSync(path.join(root, 'src/faq-copy.mjs'), 'utf8') + fs.readFileSync(path.join(root, 'src/hour-copy.mjs'), 'utf8') + fs.readFileSync(path.join(root, 'src/design/storefront/StorefrontSections.jsx'), 'utf8');
  assert.match(sections, /There is no daily hour limit\./);
  assert.match(sections, /No hay un límite diario de horas\./);
  assert.doesNotMatch(sections, /set number of hours per day|participas activamente|límite diario establecido/);
  assert.match(sections, /10% discount, which is \$0\.90 per hour/);
  assert.match(sections, /descuento del 10%/);
  assert.match(sections, /after you complete the course/);
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  assert.match(server, /trustProxySetting\(\)/);
  assert.doesNotMatch(server, /trust proxy', 'loopback'/);
  assert.match(CONTENT_SECURITY_POLICY, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /script-src 'self' blob:/);
  assert.match(CONTENT_SECURITY_POLICY, /worker-src 'self' blob:/);
  assert.match(CONTENT_SECURITY_POLICY, /worker-src 'self' blob:/);
  assert.match(CONTENT_SECURITY_POLICY, /media-src 'self' blob:/);
  assert.match(CONTENT_SECURITY_POLICY, /style-src 'self' 'unsafe-inline'/);
  assert.match(CONTENT_SECURITY_POLICY, /connect-src 'self'/);
  assert.match(STRICT_TRANSPORT_SECURITY, /max-age=31536000/);
});

function startServer(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-proxy-'));
  const dataFile = path.join(dir, 'db.json');
  fs.writeFileSync(dataFile, JSON.stringify({ users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {} }));
  const index = path.join(root, 'dist/index.html');
  if (!fs.existsSync(index)) {
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, '<!doctype html><html><body><div id="root"></div></body></html>');
  }
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', PORT: String(port), DATA_FILE: dataFile, DEMO: 'true' },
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
  return { child, ready, stop: () => child.kill('SIGTERM') };
}

test('security headers and per-client rate limits are enforced', async () => {
  const port = 32123;
  const server = startServer(port);
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const page = await fetch(base + '/privacy');
    assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.equal(page.headers.get('strict-transport-security'), null);
    const secure = await fetch(base + '/', { headers: { 'x-forwarded-proto': 'https' } });
    assert.equal(secure.headers.get('strict-transport-security'), STRICT_TRANSPORT_SECURITY);
    async function attempt(ip) {
      const response = await fetch(base + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
        body: JSON.stringify({ email: 'ada@example.com', password: 'incorrect-password' }),
      });
      return response.status;
    }
    const first = [];
    for (let i = 0; i < 12; i += 1) first.push(await attempt('203.0.113.10'));
    assert.equal(first.every(status => status === 401), true);
    assert.equal(await attempt('203.0.113.10'), 429);
    assert.equal(await attempt('203.0.113.10, 203.0.113.11'), 401);
  } finally {
    server.stop();
  }
});

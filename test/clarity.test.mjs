import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import {
  clarityAllowedBrowserLocation,
  clarityAllowedDocument,
  clarityAllowedPath,
  clarityDocumentTags,
  clarityEnabled,
  clarityProjectId,
  claritySensitiveLocation,
  privateClarityUrl,
} from '../src/clarity.mjs';
import { classifyDocument } from '../src/public-seo.mjs';
import { contentSecurityPolicy, CONTENT_SECURITY_POLICY } from '../src/security-headers.mjs';
import { policyCopy } from '../src/policy-copy.mjs';

const root = path.resolve(import.meta.dirname, '..');
const catalog = [
  { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira', hours: 4, category: 'Anger Management', sellable: true, demo: false, priceCents: 400 },
];

test('Clarity stays off unless production has a non-empty project id', () => {
  assert.equal(clarityProjectId({}), '');
  assert.equal(clarityProjectId({ CLARITY_PROJECT_ID: '   ' }), '');
  assert.equal(clarityProjectId({ CLARITY_PROJECT_ID: 'abc<script>' }), '');
  assert.equal(clarityProjectId({ CLARITY_PROJECT_ID: ' ab12CD ' }), 'ab12CD');
  assert.equal(clarityEnabled({}), false);
  assert.equal(clarityEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(clarityEnabled({ NODE_ENV: 'test', CLARITY_PROJECT_ID: 'abcd1234' }), false);
  assert.equal(clarityEnabled({ NODE_ENV: 'development', CLARITY_PROJECT_ID: 'abcd1234' }), false);
  assert.equal(clarityEnabled({ NODE_ENV: 'production', CLARITY_PROJECT_ID: '' }), false);
  assert.equal(clarityEnabled({ NODE_ENV: 'production', CLARITY_PROJECT_ID: 'abcd1234' }), true);
  assert.equal(clarityDocumentTags(''), '');
  assert.match(clarityDocumentTags('abcd1234'), /src="\/clarity.js"/);
  assert.doesNotMatch(clarityDocumentTags('abcd1234'), /unsafe-inline/);
});

test('Clarity allowlist covers public marketing pages and excludes private routes', () => {
  for (const pathName of ['/', '/es/', '/courses/', '/es/cursos/', '/faq/', '/es/preguntas-frecuentes/', '/about/', '/guides/', '/guides/how-to-confirm-court-acceptance/', '/privacy/', '/es/privacidad/', '/courses/anger-management/', '/es/cursos/manejo-de-la-ira/']) {
    assert.equal(clarityAllowedPath(pathName), true, pathName);
  }
  for (const pathName of ['/verify/', '/es/verificar/', '/forgot-password', '/reset-password', '/es/olvide-mi-contrasena', '/missing-page', '/courses/official-dui-dwi-school/']) {
    if (pathName.startsWith('/courses/official')) {
      assert.equal(clarityAllowedPath(pathName), true);
      assert.equal(classifyDocument(pathName, catalog).status, 404);
      assert.equal(clarityAllowedDocument(classifyDocument(pathName, catalog)), false);
    } else {
      assert.equal(clarityAllowedPath(pathName), false, pathName);
    }
  }
  assert.equal(clarityAllowedDocument(classifyDocument('/', catalog)), true);
  assert.equal(clarityAllowedDocument(classifyDocument('/faq/', catalog)), true);
  assert.equal(clarityAllowedDocument(classifyDocument('/courses/anger-management/', catalog)), true);
  assert.equal(clarityAllowedDocument(classifyDocument('/verify/', catalog)), false);
  assert.equal(clarityAllowedDocument(classifyDocument('/', catalog), { signedIn: true }), false);
  assert.equal(claritySensitiveLocation('?order=abc'), true);
  assert.equal(claritySensitiveLocation('?checkout=cancelled'), true);
  assert.equal(claritySensitiveLocation('?trial=1'), true);
  assert.equal(claritySensitiveLocation('?token=secret'), true);
  assert.equal(claritySensitiveLocation('?google=success'), true);
  assert.equal(claritySensitiveLocation('?library=1'), true);
  assert.equal(claritySensitiveLocation('', '#token=abc'), true);
  assert.equal(claritySensitiveLocation('', '#topic=Anger'), false);
  assert.equal(clarityAllowedBrowserLocation({ pathname: '/', search: '?trial=1' }), false);
  assert.equal(clarityAllowedBrowserLocation({ pathname: '/verify/' }), false);
  assert.equal(clarityAllowedDocument(classifyDocument('/', catalog), { search: '?app=signin' }), false);
  assert.match(privateClarityUrl({ pathname: '/es/', search: '' }, 'signin'), /^\/es\/\?app=signin$/);
});

test('Clarity CSP hosts are added only when requested and never use unsafe-inline scripts', () => {
  assert.equal(CONTENT_SECURITY_POLICY, contentSecurityPolicy());
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /clarity\.ms|c\.bing\.com/);
  assert.match(CONTENT_SECURITY_POLICY, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.doesNotMatch(CONTENT_SECURITY_POLICY, /script-src[^;]*unsafe-inline/);
  const enabled = contentSecurityPolicy({ allowClarity: true });
  assert.match(enabled, /script-src 'self' 'wasm-unsafe-eval' https:\/\/www\.clarity\.ms https:\/\/\*\.clarity\.ms https:\/\/c\.bing\.com/);
  assert.match(enabled, /connect-src 'self' https:\/\/www\.clarity\.ms https:\/\/\*\.clarity\.ms https:\/\/c\.bing\.com/);
  assert.match(enabled, /img-src 'self' data: blob: https:\/\/www\.clarity\.ms https:\/\/\*\.clarity\.ms https:\/\/c\.bing\.com/);
  assert.doesNotMatch(enabled, /script-src[^;]*unsafe-inline/);
});

test('privacy policy discloses optional public-page Clarity in English and Spanish', () => {
  const english = policyCopy.privacy.en.paragraphs.join('\n');
  const spanish = policyCopy.privacy.es.paragraphs.join('\n');
  assert.equal(policyCopy.privacy.en.updated, 'January 2, 2027');
  assert.equal(policyCopy.privacy.es.updated, '2 de enero de 2027');
  assert.match(english, /Microsoft Clarity/);
  assert.match(english, /public marketing pages, FAQ pages, and sellable course-information pages/);
  assert.match(english, /never runs on signed-in sessions, lessons, quizzes, certificates/);
  assert.match(english, /Global Privacy Control or Do Not Track/);
  assert.match(english, /withdraw consent/);
  assert.match(spanish, /Microsoft Clarity/);
  assert.match(spanish, /páginas públicas de marketing, preguntas frecuentes e información de cursos a la venta/);
  assert.match(spanish, /Nunca funciona en sesiones con la cuenta iniciada, lecciones, cuestionarios, certificados/);
  assert.match(spanish, /Global Privacy Control o Do Not Track/);
  assert.match(spanish, /retirar el consentimiento/);
});

test('self-hosted Clarity loader waits for consent and never identifies users', () => {
  const loader = fs.readFileSync(path.join(root, 'public/clarity.js'), 'utf8');
  assert.match(loader, /consentv2/);
  assert.match(loader, /ad_Storage: 'denied'/);
  assert.match(loader, /analytics_Storage: 'granted'/);
  assert.match(loader, /globalPrivacyControl/);
  assert.match(loader, /doNotTrack/);
  assert.match(loader, /data-clarity-mask/);
  assert.match(loader, /\/api\/me/);
  assert.doesNotMatch(loader, /clarity\(['"]identify['"]/);
  assert.doesNotMatch(loader, /unsafe-inline/);
  assert.match(loader, /location\.assign/);
  assert.match(loader, /popstate/);
});

function startServer(port, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-clarity-'));
  const dataFile = path.join(dir, 'db.json');
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      learner: {
        id: 'learner',
        name: 'Ada Learner',
        email: 'learner@example.com',
        salt: '00',
        password: '00',
      },
    },
    sessions: {},
    courses: {},
    orders: {},
    supportThreads: {},
  }));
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
  return { child, ready, stop: () => child.kill('SIGTERM') };
}

test('default server responses omit Clarity tags and hosts', async () => {
  const port = 32141;
  const server = startServer(port);
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    for (const pathName of ['/', '/faq/', '/privacy/', '/courses/anger-management/', '/verify/', '/?trial=1']) {
      const page = await fetch(base + pathName);
      const html = await page.text();
      const csp = page.headers.get('content-security-policy') || '';
      assert.doesNotMatch(html, /co-clarity-id|\/clarity\.js/);
      assert.doesNotMatch(csp, /clarity\.ms|c\.bing\.com/);
      assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    }
  } finally {
    server.stop();
  }
});

test('production Clarity injects only on allowed public pages and matching CSP', async () => {
  const port = 32142;
  const server = startServer(port, {
    NODE_ENV: 'production',
    CLARITY_PROJECT_ID: 'abcd1234',
    DEMO: 'false',
    ENABLE_SALES: 'true',
  });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const home = await fetch(base + '/');
    const homeHtml = await home.text();
    const homeCsp = home.headers.get('content-security-policy') || '';
    assert.match(homeHtml, /name="co-clarity-id" content="abcd1234"/);
    assert.match(homeHtml, /src="\/clarity\.js"/);
    assert.match(homeCsp, /https:\/\/www\.clarity\.ms/);
    assert.match(homeCsp, /https:\/\/\*\.clarity\.ms/);
    assert.match(homeCsp, /https:\/\/c\.bing\.com/);
    assert.doesNotMatch(homeCsp, /script-src[^;]*unsafe-inline/);

    const faq = await fetch(base + '/es/preguntas-frecuentes/');
    assert.match(await faq.text(), /co-clarity-id/);
    assert.match(faq.headers.get('content-security-policy') || '', /clarity\.ms/);

    for (const pathName of ['/verify/', '/reset-password?token=abc', '/?trial=1', '/?order=live', '/courses/official-dui-dwi-school/', '/forgot-password']) {
      const page = await fetch(base + pathName);
      const html = await page.text();
      const csp = page.headers.get('content-security-policy') || '';
      assert.doesNotMatch(html, /co-clarity-id|\/clarity\.js/, pathName);
      assert.doesNotMatch(csp, /clarity\.ms|c\.bing\.com/, pathName);
    }

    const privacy = await fetch(base + '/privacy/');
    const privacyHtml = await privacy.text();
    assert.match(privacyHtml, /Microsoft Clarity/);
    assert.match(privacyHtml, /Updated January 2, 2027/);
    const privacyEs = await fetch(base + '/es/privacidad/');
    assert.match(await privacyEs.text(), /La analítica opcional de Microsoft Clarity/);
  } finally {
    server.stop();
  }
});

test('production without a project id keeps Clarity off', async () => {
  const port = 32143;
  const server = startServer(port, { NODE_ENV: 'production', CLARITY_PROJECT_ID: '  ' });
  try {
    await server.ready;
    const page = await fetch('http://127.0.0.1:' + port + '/');
    assert.doesNotMatch(await page.text(), /co-clarity-id|\/clarity\.js/);
    assert.doesNotMatch(page.headers.get('content-security-policy') || '', /clarity\.ms|c\.bing\.com/);
  } finally {
    server.stop();
  }
});

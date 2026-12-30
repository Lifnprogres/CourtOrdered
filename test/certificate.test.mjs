import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { caseNumberErrors, normalizeCaseNumber } from '../src/case-number.mjs';
import { buildCertificate, certificateLookupAddress, publicCertificate, spanishCourseTitle, verifyCertificateLocale, certificateDisplayLocale } from '../src/certificate-public.mjs';
import { courseCanIssue, isSellable, legacyRegulatedTopics, orderCanIssue, regulatedDisplayLabel, regulatedTopicSet } from '../src/eligibility.mjs';
import { embedCatalog, injectDocument, classifyDocument, renderSitemap } from '../src/public-seo.mjs';
import { sellableTopics, staticRoute } from '../src/site-routes.mjs';
import { storeText } from '../src/store-language.js';

const root = path.resolve(import.meta.dirname, '..');

test('case number validation trims, caps length, and rejects other characters', () => {
  assert.deepEqual(normalizeCaseNumber('  SAMPLE-2026-0001  '), { ok: true, value: 'SAMPLE-2026-0001' });
  assert.deepEqual(normalizeCaseNumber(''), { ok: true, value: null });
  assert.deepEqual(normalizeCaseNumber('   '), { ok: true, value: null });
  assert.deepEqual(normalizeCaseNumber(null), { ok: true, value: null });
  assert.deepEqual(normalizeCaseNumber('A'.repeat(40)), { ok: true, value: 'A'.repeat(40) });
  assert.equal(normalizeCaseNumber('A'.repeat(41)).error, caseNumberErrors.length);
  assert.equal(normalizeCaseNumber('CASE<1>').error, caseNumberErrors.charset);
  assert.equal(normalizeCaseNumber('<script>alert(1)</script>').error, caseNumberErrors.charset);
  assert.equal(normalizeCaseNumber('ok_name').error, caseNumberErrors.charset);
  assert.equal(normalizeCaseNumber(12).error, caseNumberErrors.charset);
  assert.deepEqual(normalizeCaseNumber('AB-12 / 3.4 #5 (6):7'), { ok: true, value: 'AB-12 / 3.4 #5 (6):7' });
  assert.deepEqual(normalizeCaseNumber('Núñez-2026'), { ok: true, value: 'Núñez-2026' });
});

test('certificate text is escaped and case numbers stay off the public certificate', () => {
  const html = renderToStaticMarkup(React.createElement('span', null, 'A <script>alert(1)</script>'));
  assert.equal(html, '<span>A &lt;script&gt;alert(1)&lt;/script&gt;</span>');
  assert.doesNotMatch(html, /<script>/);
  const sheet = fs.readFileSync(path.join(root, 'src/design/client/CertificateSheet.jsx'), 'utf8');
  const compact = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  assert.doesNotMatch(sheet + compact, /dangerouslySetInnerHTML/);
  const leaked = publicCertificate({
    id: '00000000-0000-4000-8000-000000000000',
    name: 'Sample Client',
    title: 'Anger Management',
    hours: 4,
    demo: false,
    date: '2026-12-01',
    language: 'es',
    caseNumber: 'SAMPLE-2026-0001',
  });
  assert.equal(leaked.caseNumber, undefined);
  assert.equal(JSON.stringify(leaked).includes('SAMPLE-2026-0001'), false);
  assert.equal(leaked.language, 'es');
});

test('certificate language prefers a stored value and verify stays English without one', () => {
  const issued = buildCertificate({
    locale: 'es',
    course: { title: 'Anger Management', titleEs: 'Manejo de la ira', hours: 4, demo: false },
    acceptance: { legalName: 'Sample Client' },
  }, { id: '00000000-0000-4000-8000-000000000000', date: '2026-12-01', holderName: 'Other' });
  assert.equal(issued.language, 'es');
  assert.equal(issued.name, 'Sample Client');
  assert.equal(issued.caseNumber, undefined);
  assert.equal(verifyCertificateLocale(issued), 'es');
  assert.equal(verifyCertificateLocale({ id: 'x' }), 'en');
  assert.equal(certificateDisplayLocale({ language: 'en' }, 'es'), 'en');
  assert.equal(certificateDisplayLocale({}, 'es'), 'es');
  assert.equal(certificateDisplayLocale({}, 'en'), 'en');
  const english = buildCertificate({ locale: 'en', course: { title: 'Anger Management', hours: 4 } }, { id: 'id', date: '2026-12-01', holderName: 'Sample Client' });
  assert.equal(english.language, 'en');
  const legacy = buildCertificate({ course: { title: 'Anger Management', hours: 4 } }, { id: 'id', date: '2026-12-01', holderName: 'Sample Client' });
  assert.equal(legacy.language, undefined);
});

test('the address printed on a certificate opens the lookup page in its language', () => {
  for (const [locale, address] of [['en', 'CourtOrdered.me/verify'], ['es', 'CourtOrdered.me/es/verificar']]) {
    assert.equal(certificateLookupAddress(locale), address);
    const route = staticRoute(address.slice('CourtOrdered.me'.length));
    assert.equal(route?.id, 'verify');
    assert.equal(route?.locale, locale);
  }
});

test('regulated topics include the flag and current or legacy names', () => {
  const catalog = [
    { category: 'Anger Management', name: 'Anger Management', regulated: false },
    { category: 'DUI / DWI education', name: 'DUI / DWI education', regulated: true },
  ];
  const names = regulatedTopicSet(catalog);
  assert.equal(names.has('DUI / DWI education'), true);
  assert.equal(names.has('Anger Management'), false);
  for (const legacy of legacyRegulatedTopics) assert.equal(names.has(legacy), true);
  const moved = regulatedTopicSet([{ category: 'Substance use education', regulated: true }, { category: 'Anger Management' }]);
  assert.equal(moved.has('Substance use education'), true);
  const options = { certificatesEnabled: true, approvedIds: new Set(['course']), regulated: names, salesEnabled: true, paymentReady: true };
  assert.equal(courseCanIssue({ id: 'course', reviewed: true, category: 'Official DUI / DWI School' }, options), false);
  assert.equal(courseCanIssue({ id: 'course', reviewed: true, category: 'Anger Management' }, options), true);
  const ready = category => ({ id: 'course', published: true, reviewed: true, demo: false, category });
  const neutralized = [
    ['Official DUI / DWI School', 'DUI / DWI School'],
    ['Official Victim Impact Panels', 'Victim Impact Panels'],
    ['State-Approved Divorce Parenting Education', 'Divorce Parenting Education'],
  ];
  for (const [stored, neutral] of neutralized) {
    assert.equal(names.has(stored), true, stored);
    assert.equal(names.has(neutral), true, neutral);
    assert.equal(legacyRegulatedTopics.includes(neutral), true, neutral);
    assert.equal(legacyRegulatedTopics.includes(stored), false, stored);
    assert.equal(regulatedDisplayLabel(stored), neutral);
    assert.equal(regulatedDisplayLabel(neutral), neutral);
    assert.equal(courseCanIssue(ready(stored), options), false, stored);
    assert.equal(courseCanIssue(ready(neutral), options), false, neutral);
    assert.equal(isSellable(ready(stored), options), false, stored);
    assert.equal(isSellable(ready(neutral), options), false, neutral);
    assert.equal(orderCanIssue({ course: ready(stored), acceptance: { confirmed: true } }, options), false, stored);
    assert.equal(orderCanIssue({ course: ready(neutral), acceptance: { confirmed: true } }, options), false, neutral);
  }
  for (const kept of [
    "Certified Batterers' Intervention",
    'Licensed Substance Abuse Treatment',
    'Approved Traffic & Driver Improvement School',
    'Court-Ordered Psychological Assessments',
  ]) {
    assert.equal(names.has(kept), true, kept);
    assert.equal(legacyRegulatedTopics.includes(kept), true, kept);
    assert.equal(regulatedDisplayLabel(kept), kept);
    assert.equal(courseCanIssue(ready(kept), options), false, kept);
    assert.equal(isSellable(ready(kept), options), false, kept);
  }
});

test('stored regulated category strings render with the neutral labels', () => {
  const catalog = [
    { id: 'legacy-dui', title: 'Official DUI / DWI School', category: 'Official DUI / DWI School', hours: 4, sellable: true, priceCents: 400, description: 'Sample' },
    { id: 'legacy-victim', title: 'Official Victim Impact Panels', category: 'Official Victim Impact Panels', hours: 4, sellable: false, planned: true, description: 'Sample' },
    { id: 'legacy-parent', title: 'State-Approved Divorce Parenting Education', category: 'State-Approved Divorce Parenting Education', hours: 4, sellable: true, priceCents: 400, description: 'Sample' },
  ];
  const embedded = JSON.stringify(embedCatalog(catalog));
  assert.equal(embedded.includes('Official'), false);
  assert.equal(embedded.includes('State-Approved'), false);
  assert.equal(embedded.includes('DUI / DWI School'), true);
  assert.equal(embedded.includes('Victim Impact Panels'), true);
  assert.equal(embedded.includes('Divorce Parenting Education'), true);
  const topics = sellableTopics(catalog);
  const labels = topics.map(topic => [topic.name, topic.labelEn, topic.slug, topic.slugEs].join(' ')).join('\n');
  assert.equal(labels.includes('Official'), false);
  assert.equal(labels.includes('State-Approved'), false);
  assert.equal(topics.some(topic => topic.name === 'DUI / DWI School' && topic.labelEn === 'DUI / DWI School' && topic.slug === 'dui-dwi-school'), true);
  assert.equal(topics.some(topic => topic.name === 'Divorce Parenting Education' && topic.slug === 'divorce-parenting-education'), true);
  const shell = '<!doctype html><html><head></head><body><div id="root"></div></body></html>';
  const html = injectDocument(shell, classifyDocument('/', catalog), catalog);
  const sitemap = renderSitemap(catalog);
  assert.equal(html.includes('Official'), false);
  assert.equal(html.includes('State-Approved'), false);
  assert.equal(sitemap.includes('official'), false);
  assert.equal(sitemap.includes('state-approved'), false);
  assert.equal(html.includes('DUI / DWI School'), true);
  assert.equal(html.includes('Victim Impact Panels'), true);
  assert.equal(html.includes('Divorce Parenting Education'), true);
  assert.equal(sitemap.includes('/courses/dui-dwi-school/'), true);
  assert.equal(sitemap.includes('/courses/divorce-parenting-education/'), true);
});

test('certificate copy and focus rules stay neutral and visible', () => {
  assert.equal(storeText('es', 'View, print, or save your completion certificates.'), 'Consulta, imprime o guarda tus certificados de finalización.');
  assert.equal(storeText('es', 'has successfully completed all required coursework, instructional hours, and knowledge checkpoints for'), 'ha completado satisfactoriamente todo el trabajo requerido del curso, las horas lectivas y los controles de conocimientos de');
  assert.equal(storeText('es', '{count} Instructional Hours Completed'), '{count} horas lectivas completadas');
  assert.equal(storeText('es', 'Case number'), 'Número de caso');
  assert.equal(storeText('es', 'Try again in one minute'), 'Hay demasiadas solicitudes. Espera un minuto e inténtalo de nuevo.');
  assert.equal(storeText('es', 'The service is temporarily unavailable. Please try again.'), 'El servicio no está disponible temporalmente. Inténtalo de nuevo.');
  assert.equal(storeText('es', 'Use only letters (including accented letters), digits, spaces, and - / . # ( ) :'), 'Usa solo letras (incluidas las acentuadas), dígitos, espacios y - / . # ( ) :');
  assert.deepEqual(spanishCourseTitle({ courseTitle: 'Anger Management' }), { text: 'Manejo de la ira', lang: 'es' });
  assert.deepEqual(spanishCourseTitle({ courseTitle: 'anger-management', courseSlug: 'anger-management' }), { text: 'Manejo de la ira', lang: 'es' });
  assert.deepEqual(spanishCourseTitle({ courseTitle: 'Not a real course', courseSlug: 'sign-in' }), { text: 'Not a real course', lang: 'en' });
  assert.deepEqual(spanishCourseTitle({ courseTitle: 'Untitled sample course' }), { text: 'Untitled sample course', lang: 'en' });
  assert.equal(storeText('es', 'Sign in first'), 'Inicia sesión primero.');
  assert.equal(storeText('es', 'Order not found'), 'No se encontró el pedido.');
  assert.equal(storeText('es', 'Origin not allowed'), 'Origen no permitido.');
  assert.equal(storeText('es', 'No certificate was issued for this enrollment.'), 'No se emitió un certificado para esta inscripción.');
  const serverSource = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  assert.match(serverSource, /'No certificate was issued for this enrollment\.'/);
  assert.doesNotMatch(serverSource, /'No certificate was issued for this enrollment',/);
  const portal = fs.readFileSync(path.join(root, 'src/design/client/ClientPortal.jsx'), 'utf8');
  assert.doesNotMatch(portal, /court-ready|court-approved|official/i);
  const css = fs.readFileSync(path.join(root, 'src/design/portals.css'), 'utf8') + fs.readFileSync(path.join(root, 'src/design/store.css'), 'utf8');
  assert.match(css, /\.search-input:focus-visible\s*\{[^}]*outline:\s*2px solid #0d7377/);
  assert.match(css, /\.form-control:focus-visible\s*\{[^}]*outline:\s*2px solid #0d7377/);
  assert.doesNotMatch(css, /\.search-input:focus\s*\{[^}]*outline:\s*none/);
  assert.doesNotMatch(css, /\.form-control:focus\s*\{[^}]*outline:\s*none/);
  const integration = fs.readFileSync(path.join(root, 'src/design/integration.css'), 'utf8');
  assert.match(integration, /\.catalog-topic h1\[tabindex="-1"\]:focus-visible \{ outline: none; \}/);
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  assert.doesNotMatch(storage + server, /certificate_case_numbers|mirrorCertificateCaseNumber/);
  const sheet = fs.readFileSync(path.join(root, 'src/design/client/CertificateSheet.jsx'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  assert.match(sheet, /lang="es"/);
  assert.match(sheet, /lang="en"/);
  assert.match(main, /lang="es"/);
  assert.match(main, /lang="en"/);
  assert.match(portal, /aria-invalid=\{caseError \? 'true' : undefined\}/);
  assert.match(portal, /aria-describedby=\{caseError \? 'case-number-help case-number-error' : 'case-number-help'\}/);
  assert.match(portal, /id="case-number-error"/);
});

function startServer(env) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server did not start:\n' + output)), 15000);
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
      reject(new Error('Server exited ' + code + '\n' + output));
    });
  });
  return { child, ready, output: () => output, stop: () => child.kill('SIGTERM') };
}

test('only the certificate owner can save a case number, and verify omits it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-cert-'));
  const dataFile = path.join(dir, 'db.json');
  const salt = crypto.randomBytes(16).toString('hex');
  const password = crypto.scryptSync('correct-horse', salt, 64).toString('hex');
  const ownerSession = 'ab'.repeat(32);
  const otherSession = 'cd'.repeat(32);
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {
      owner: { id: 'owner', name: 'Sample Client', email: 'owner@example.com', salt, password, admin: false },
      other: { id: 'other', name: 'Other Client', email: 'other@example.com', salt, password, admin: false },
    },
    sessions: {
      [ownerSession]: { user: 'owner', expires: Date.now() + 86400000 },
      [otherSession]: { user: 'other', expires: Date.now() + 86400000 },
    },
    courses: {},
    orders: {
      'order-owner': {
        id: 'order-owner', user: 'owner', paid: true, method: 'stripe', amount: 400, index: 1, elapsed: 0, locale: 'es',
        course: { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira', hours: 4, demo: false, category: 'Anger Management', lessons: [{ title: 'Hour', minutes: 60 }] },
        cert: { id: '00000000-0000-4000-8000-000000000000', name: 'Sample Client', title: 'Anger Management', titleEs: 'Manejo de la ira', hours: 4, demo: false, date: '2026-12-01', language: 'es' },
      },
    },
  }));
  const shell = path.join(root, 'dist/index.html');
  if (!fs.existsSync(shell)) fs.mkdirSync(path.dirname(shell), { recursive: true });
  if (!fs.existsSync(shell)) fs.writeFileSync(shell, '<!doctype html><html><body><div id="root"></div></body></html>');
  const port = 32131;
  const server = startServer({ PORT: String(port), DATA_FILE: dataFile, DEMO: 'true' });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const denied = await fetch(base + '/api/order/order-owner/case-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'co=' + otherSession },
      body: JSON.stringify({ caseNumber: 'SAMPLE-2026-0001' }),
    });
    assert.equal(denied.status, 404);
    const bad = await fetch(base + '/api/order/order-owner/case-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'co=' + ownerSession },
      body: JSON.stringify({ caseNumber: '<script>' }),
    });
    assert.equal(bad.status, 400);
    const saved = await fetch(base + '/api/order/order-owner/case-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'co=' + ownerSession },
      body: JSON.stringify({ caseNumber: '  SAMPLE-2026-0001  ' }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { caseNumber: 'SAMPLE-2026-0001' });
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.orders['order-owner'].caseNumber, 'SAMPLE-2026-0001');
    assert.equal(stored.orders['order-owner'].cert.caseNumber, undefined);
    const verify = await fetch(base + '/api/verify/00000000-0000-4000-8000-000000000000');
    const body = await verify.json();
    assert.equal(verify.status, 200);
    assert.equal(body.caseNumber, undefined);
    assert.equal(body.language, 'es');
    assert.equal(JSON.stringify(body).includes('SAMPLE-2026-0001'), false);
    const cleared = await fetch(base + '/api/order/order-owner/case-number', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: 'co=' + ownerSession },
      body: JSON.stringify({ caseNumber: '   ' }),
    });
    assert.deepEqual(await cleared.json(), { caseNumber: null });
    const after = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(Object.hasOwn(after.orders['order-owner'], 'caseNumber'), false);
    assert.equal(JSON.stringify(after).includes('SAMPLE-2026-0001'), false);
    const order = await fetch(base + '/api/order/order-owner', { headers: { Cookie: 'co=' + ownerSession } });
    const orderBody = await order.json();
    assert.equal(orderBody.caseNumber, null);
    assert.equal(orderBody.cert.caseNumber, undefined);
    const verifyAfter = await fetch(base + '/api/verify/00000000-0000-4000-8000-000000000000');
    assert.equal(JSON.stringify(await verifyAfter.json()).includes('caseNumber'), false);
    assert.equal(server.output().includes('SAMPLE-2026-0001'), false);
  } finally {
    server.stop();
  }
});

test('certificates use the calendar day of the court order state, not the UTC day', async () => {
  const { certificateDate } = await import('../src/certificate-public.mjs');
  const evening = new Date('2026-12-22T01:30:00Z');
  for (const state of ['FL', 'TX', 'AZ', 'CA', 'HI', null]) assert.equal(certificateDate(state, evening), '2026-12-21');
  assert.equal(certificateDate('NY', new Date('2026-07-05T03:30:00Z')), '2026-07-04');
  assert.equal(certificateDate('FL', new Date('2026-12-22T05:30:00Z')), '2026-12-22');
  assert.equal(certificateDate(' fl ', evening), '2026-12-21');
});

test('in a state with two time zones the student zone picks the day, and only between that state\'s days', async () => {
  const { certificateDate } = await import('../src/certificate-public.mjs');
  const { US_STATES } = await import('../src/course-state-gate.mjs');
  for (const [state, instant, zone] of [
    ['FL', '2026-12-22T05:30:00Z', 'America/Chicago'],
    ['ID', '2026-12-22T07:30:00Z', 'America/Los_Angeles'],
    ['TX', '2026-12-22T06:30:00Z', 'America/Denver'],
    ['TN', '2026-12-22T05:30:00Z', 'America/Chicago'],
    ['OR', '2026-12-22T07:30:00Z', 'America/Los_Angeles'],
  ]) assert.equal(certificateDate(state, new Date(instant), zone), '2026-12-21', state);
  assert.equal(certificateDate('ID', new Date('2026-12-22T07:30:00Z'), 'America/Boise'), '2026-12-22');
  const noon = new Date('2026-12-21T17:00:00Z');
  for (const zone of ['Pacific/Kiritimati', 'Not/AZone', '', 7, {}, null, 'x'.repeat(500)]) {
    for (const { code } of US_STATES) assert.equal(certificateDate(code, noon, zone), '2026-12-21');
  }
  assert.equal(certificateDate('CA', new Date('2026-12-22T07:30:00Z'), 'America/New_York'), '2026-12-21');
});

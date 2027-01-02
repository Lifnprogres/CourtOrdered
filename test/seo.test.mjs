import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import planned from '../src/catalog.json' with { type: 'json' };
import { educationNotice } from '../src/education-notices.mjs';
import { faqFor } from '../src/faq-copy.mjs';
import { refundExactEn } from '../src/public-copy.mjs';
import {
  classifyDocument,
  injectDocument,
  pageMeta,
  renderRobots,
  renderSitemap,
  embedCatalog,
  jsonLdBlocks,
  SITEMAP_LASTMOD,
} from '../src/public-seo.mjs';
import { hourMatchPromptEn, hourMatchPromptEs, topicOverview, topicOverviews } from '../src/topic-overviews.mjs';
import { isPurchasable, notOfferedEn, notOfferedEs, plannedPurchaseFields, publicPlannedStub } from '../src/catalog-display.mjs';
import { textMatchesQuery } from '../src/search-text.mjs';
import { STRICT_TRANSPORT_SECURITY } from '../src/security-headers.mjs';
import { siblingUrl, slugify } from '../src/site-routes.mjs';

import { trailingSlashLocation } from '../src/trailing-slash.mjs';
import { storeText as translate } from '../src/store-language.js';

const root = path.resolve(import.meta.dirname, '..');
const forbidden = /court-approved|accepted by all courts|guaranteed acceptance|money-back guarantee/i;
const shell = '<!doctype html><html lang="en" translate="no"><head><meta name="google" content="notranslate"><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';

const catalog = [
  { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 4, category: 'Anger Management', sellable: true, demo: false, priceCents: 400 },
  { id: 'anger-8', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 8, category: 'Anger Management', sellable: true, demo: false, priceCents: 800 },
  { id: 'anger-1', title: '1-Hour Anger Management', hours: 1, category: 'Anger Management', sellable: false, planned: true, priceCents: 100 },
  { id: 'dv-4', title: 'Domestic Violence Awareness', titleEs: 'Concientización sobre la violencia doméstica', hours: 4, category: 'Domestic Violence Awareness (Education Only)', sellable: true, demo: false, priceCents: 400 },
  { id: 'dui-8', title: 'DUI/DWI Awareness', titleEs: 'Concientización sobre DUI/DWI', hours: 8, category: 'DUI/DWI Awareness (Education Only)', sellable: true, demo: false, priceCents: 800 },
  { id: 'substance-4', title: 'Substance Abuse Education', titleEs: 'Educación sobre el consumo de sustancias', hours: 4, category: 'Substance Abuse Education', sellable: true, demo: false, priceCents: 400 },
  { id: 'plan-dui', title: 'DUI / DWI education', category: 'DUI / DWI education', hours: 0, sellable: false, planned: true, priceCents: null, regulated: true, description: 'Not offered yet.', descriptionEs: 'Aún no se ofrece.' },
  { id: 'demo-course', title: 'Effective Communication', hours: 1, category: 'Effective Communication', sellable: true, demo: true, priceCents: 100 },
  { id: 'parent-4', title: '4-Hour Parenting Education', hours: 4, category: 'Parenting Education', sellable: false, planned: true, priceCents: 400 },
  { id: 'course-parenting-education-4h', title: 'Parenting Education', hours: 4, category: 'Parenting Education', sellable: true, demo: false, priceCents: 400 },
  { id: 'course-dui-awareness-8h', title: 'DUI/DWI Awareness', hours: 8, category: 'DUI/DWI Awareness (Education Only)', sellable: true, demo: false, priceCents: 800 },
];

function blocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
}

function rootHtml(html) {
  const match = html.match(/<div id="root">([\s\S]*?)<\/div>/);
  assert.ok(match, 'root html');
  return match[1];
}

function meta(html, name) {
  const match = html.match(new RegExp(`<meta name="${name}" content="([^"]*)"`));
  return match ? match[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'") : '';
}

function titleOf(html) {
  return html.match(/<title>([^<]*)<\/title>/)[1];
}

test('embedded catalog keeps planned courses searchable and not purchasable', () => {
  const embedded = embedCatalog(catalog);
  const plans = embedded.filter(course => course.planned === true || course.status === 'planned' || String(course.id).startsWith('plan-'));
  assert.ok(plans.length > 0);
  assert.equal(plans.length, new Set(plans.map(course => course.category)).size);
  for (const course of plans) {
    assert.equal(course.status, 'planned');
    assert.equal(course.planned, true);
    assert.equal(course.sellable, false);
    assert.equal(isPurchasable(course), false);
    for (const field of ['priceCents', 'hours', 'cardEnabled', 'zelleEnabled', 'paypalEnabled', 'checkout', 'amount', 'price']) {
      assert.equal(Object.hasOwn(course, field), false, course.id + ' ' + field);
    }
  }
  const dui = plans.find(course => course.category === 'DUI / DWI education');
  assert.equal(dui.description, 'Not offered yet.');
  assert.equal(dui.descriptionEs, 'Aún no se ofrece.');
  assert.equal(dui.regulated, true);
  assert.equal(textMatchesQuery([dui.title, dui.category, dui.description, dui.descriptionEs, translate('es', dui.category)], 'DUI education'), true);
  const anger = embedded.find(course => course.id === 'anger-4');
  assert.equal(isPurchasable(anger), true);
  assert.equal(anger.priceCents, 400);
  assert.equal(textMatchesQuery([anger.title, anger.titleEs, anger.category], 'Manejo de la ira'), true);
  assert.equal(isPurchasable({ id: 'plan-148', sellable: true }), true);
  assert.equal(isPurchasable({ id: 'plan-148', sellable: true, status: 'available' }), true);
  assert.equal(isPurchasable({ id: 'plan-148', sellable: true, status: 'planned' }), false);
  assert.equal(isPurchasable({ id: 'plan-148', sellable: true, planned: true }), false);
  assert.equal(isPurchasable({ id: 'plan-148', sellable: false, status: 'planned' }), false);
  const html = injectDocument(shell, classifyDocument('/', catalog), catalog);
  const embeddedHtml = JSON.parse(html.match(/id="initial-catalog" type="application\/json">([^<]*)<\/script>/)[1]);
  const htmlPlans = embeddedHtml.filter(course => course.planned === true || course.status === 'planned');
  assert.deepEqual(htmlPlans.map(course => course.id), plans.map(course => course.id));
  assert.equal(html.includes('"priceCents"'), true);
  assert.equal(JSON.stringify(htmlPlans).includes('priceCents'), false);
  assert.equal(JSON.stringify(htmlPlans).includes('"hours"'), false);
});

test('regulated stubs use neutral copy and planned catalog rows omit purchase fields', () => {
  const banned = /State-authorized program|State-authorized course|provider authorization required|provider authorization and delivery|Not yet available|Official DUI \/ DWI School|Certified Batterers|Licensed Substance Abuse Treatment|Approved Traffic & Driver Improvement School|Official Victim Impact Panels|State-Approved Divorce|Court-Ordered Psychological Assessments|Escuela oficial|Escuela aprobada|Intervenci[oó]n certificada|Tratamiento autorizado por consumo|Paneles oficiales|aprobada por el estado|autorizaci[oó]n del proveedor|programa autorizado por el estado/i;
  for (const file of ['src/catalog.json', 'src/store-language.js', 'src/Storefront.jsx', 'src/public-seo.mjs', 'src/catalog-display.mjs', 'server.mjs']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), banned, file);
  }
  const regulatedPlans = planned.filter(item => item.regulated);
  assert.equal(regulatedPlans.length, 7);
  for (const plan of regulatedPlans) {
    const stub = publicPlannedStub(plan, { titleEs: translate('es', plan.category) });
    assert.equal(stub.description, notOfferedEn);
    assert.equal(stub.descriptionEs, notOfferedEs);
    assert.equal(stub.status, 'planned');
    assert.equal(stub.sellable, false);
    assert.equal(stub.regulated, true);
    assert.equal(isPurchasable(stub), false);
    for (const field of plannedPurchaseFields) assert.equal(Object.hasOwn(stub, field), false, plan.category + ' ' + field);
    const visible = [stub.title, stub.titleEs, stub.description, stub.descriptionEs].join(' ');
    assert.doesNotMatch(visible, /\bofficial\b|state-approved|\bcertified\b|\bschool\b|\bprogram\b|oficial|aprobad|certificad|\bescuela\b|\bprograma\b/i, plan.category);
    assert.doesNotMatch(visible, /coming soon|pr[oó]ximamente|not yet available/i, plan.category);
    if (plan.category === 'Batterer intervention education') {
      assert.equal(stub.title, 'Batterer intervention education');
      assert.equal(stub.titleEs, 'Educación sobre intervención para agresores');
    }
  }
  const certificateClaim = /official court-ready|court-ready|court-approved|guaranteed certificate|certificado listo para el tribunal/i;
  for (const file of ['src/design/client/ClientPortal.jsx', 'src/store-language.js', 'src/Storefront.jsx', 'src/public-seo.mjs', 'server.mjs', 'email.mjs']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), certificateClaim, file);
  }
  assert.equal(translate('es', 'View, print, or save your completion certificates.'), 'Consulta, imprime o guarda tus certificados de finalización.');
  const open = publicPlannedStub(planned.find(item => item.category === 'E-Bike & E-Scooter Safety'));
  assert.equal(open.regulated, undefined);
  assert.equal(open.description.includes('Proposed educational course'), true);
  assert.equal(open.descriptionEs.includes('Curso educativo propuesto'), true);
  for (const field of plannedPurchaseFields) assert.equal(Object.hasOwn(open, field), false);
  assert.equal(open.sellable, false);
});

test('trailing slashes canonicalize public pages and leave everything else alone', () => {
  assert.equal(trailingSlashLocation('/guides', '?keep=1'), '/guides/?keep=1');
  assert.equal(trailingSlashLocation('/es/guias', ''), '/es/guias/');
  assert.equal(trailingSlashLocation('/guides/how-to-confirm-court-acceptance', ''), '/guides/how-to-confirm-court-acceptance/');
  assert.equal(trailingSlashLocation('/guides/online-conflict-resolution-class-guide', ''), '/guides/online-conflict-resolution-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-control-de-impulsos', ''), '/es/guias/clase-en-linea-de-control-de-impulsos/');
  assert.equal(trailingSlashLocation('/guides/online-victim-impact-awareness-class-guide', ''), '/guides/online-victim-impact-awareness-class-guide/');
  assert.equal(trailingSlashLocation('/guides/online-life-skills-class-guide', ''), '/guides/online-life-skills-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-manejo-del-estres', ''), '/es/guias/clase-en-linea-de-manejo-del-estres/');
  assert.equal(trailingSlashLocation('/guides/online-effective-communication-class-guide', ''), '/guides/online-effective-communication-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones', ''), '/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/');
  assert.equal(trailingSlashLocation('/guides/online-emotional-regulation-class-guide', ''), '/guides/online-emotional-regulation-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-regulacion-emocional', ''), '/es/guias/clase-en-linea-de-regulacion-emocional/');
  assert.equal(trailingSlashLocation('/guides/online-accountability-class-guide', ''), '/guides/online-accountability-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables', ''), '/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/');
  assert.equal(trailingSlashLocation('/guides/online-bullying-cyberbullying-class-guide', ''), '/guides/online-bullying-cyberbullying-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso', ''), '/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/');
  assert.equal(trailingSlashLocation('/guides/online-vandalism-class-guide', ''), '/guides/online-vandalism-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad', ''), '/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/');
  assert.equal(trailingSlashLocation('/guides/online-gambling-awareness-class-guide', ''), '/guides/online-gambling-awareness-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar', ''), '/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/');
  assert.equal(trailingSlashLocation('/guides/online-social-media-digital-responsibility-class-guide', ''), '/guides/online-social-media-digital-responsibility-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital', ''), '/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/');
  assert.equal(trailingSlashLocation('/guides/online-truancy-school-attendance-class-guide', ''), '/guides/online-truancy-school-attendance-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar', ''), '/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/');
  assert.equal(trailingSlashLocation('/guides/online-child-abuse-prevention-class-guide', ''), '/guides/online-child-abuse-prevention-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil', ''), '/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/');
  assert.equal(trailingSlashLocation('/guides/online-e-bike-e-scooter-safety-class-guide', ''), '/guides/online-e-bike-e-scooter-safety-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos', ''), '/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/');
  assert.equal(trailingSlashLocation('/guides/online-financial-responsibility-class-guide', ''), '/guides/online-financial-responsibility-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-responsabilidad-financiera', ''), '/es/guias/clase-en-linea-de-responsabilidad-financiera/');
  assert.equal(trailingSlashLocation('/guides/online-healthy-relationships-boundaries-class-guide', ''), '/guides/online-healthy-relationships-boundaries-class-guide/');
  assert.equal(trailingSlashLocation('/es/guias/clase-en-linea-de-relaciones-saludables-y-limites', ''), '/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/');
  assert.equal(trailingSlashLocation('/faq', '?keep=1'), '/faq/?keep=1');
  assert.equal(trailingSlashLocation('/es/preguntas-frecuentes', '?x=1'), '/es/preguntas-frecuentes/?x=1');
  assert.equal(trailingSlashLocation('/courses/anger-management', '?trial=1', catalog), '/courses/anger-management/?trial=1');
  assert.equal(trailingSlashLocation('/es', ''), '/es/');
  assert.equal(trailingSlashLocation('/faq/', ''), null);
  assert.equal(trailingSlashLocation('/', '?order=1'), null);
  assert.equal(trailingSlashLocation('/forgot-password', ''), null);
  assert.equal(trailingSlashLocation('/reset-password', '?token=abc'), null);
  assert.equal(trailingSlashLocation('/courses/official-dui-dwi-school', '', catalog), null);
  assert.equal(trailingSlashLocation('/courses/does-not-exist', '', catalog), null);
  assert.equal(trailingSlashLocation('/nonexistent-xyz', ''), null);
  assert.equal(trailingSlashLocation('/api/catalog', '?x=1'), null);
  assert.equal(trailingSlashLocation('/api/order/x.js', ''), null);
  assert.equal(trailingSlashLocation('/assets/app.js', ''), null);
  assert.equal(trailingSlashLocation('/robots.txt', ''), null);
  assert.equal(trailingSlashLocation('/sitemap.xml', ''), null);
  assert.equal(trailingSlashLocation('//evil.com', ''), null);
  assert.equal(trailingSlashLocation('//evil.com/faq', '?x=1'), null);
  assert.equal(trailingSlashLocation('/%2F%2Fevil.com', ''), null);
  assert.equal(trailingSlashLocation('/\\evil.com', ''), null);
  assert.equal(trailingSlashLocation('/faq', '?a=1\r\nLocation: https://evil.com'), null);
  assert.equal(trailingSlashLocation('/courses/anger-management', '', [], { catalogReady: false }), null);
});

test('spanish topic slugs come from category translations and skip regulated names', () => {
  const regulated = new Set(planned.filter(item => item.regulated).map(item => item.category));
  const open = [...new Set(planned.map(item => item.category))].filter(category => !regulated.has(category));
  assert.equal(open.length, 31);
  assert.equal(slugify('Anger Management'), 'anger-management');
  assert.equal(slugify(translate('es', 'Anger Management')), 'manejo-de-la-ira');
  assert.equal(slugify('Co-Parenting'), 'co-parenting');
  assert.equal(slugify(translate('es', 'Co-Parenting')), 'crianza-compartida');
  assert.equal(slugify('DUI / DWI education'), 'dui-dwi-education');
  assert.equal(slugify(translate('es', 'DUI / DWI education')), 'educacion-sobre-dui-dwi');
  assert.equal(slugify('Official DUI / DWI School'), 'official-dui-dwi-school');
  const english = open.map(slugify);
  const spanish = open.map(category => slugify(translate('es', category)));
  assert.equal(new Set(english).size, 31);
  assert.equal(new Set(spanish).size, 31);
});

test('public HTML, hreflang, and JSON-LD include only sellable courses', () => {
  const paths = ['/', '/es/', '/courses/anger-management/', '/es/cursos/manejo-de-la-ira/', '/faq/', '/es/preguntas-frecuentes/', '/about/', '/refunds/', '/terms', '/privacy/'];
  for (const pathname of paths) {
    const route = classifyDocument(pathname, catalog);
    const html = injectDocument(shell, route, catalog);
    assert.equal(route.status, 200, pathname);
    assert.match(html, new RegExp(`<html lang="${route.locale}"`));
    assert.equal((rootHtml(html).match(/<h1[\s>]/g) || []).length, 1, pathname);
    assert.doesNotMatch(html, /translate="no"|notranslate/);
    assert.match(html, /<link rel="canonical" href="https:\/\/courtordered\.me\//);
    if (route.pair) {
      assert.match(html, /hreflang="en"/);
      assert.match(html, /hreflang="es"/);
      assert.match(html, /hreflang="x-default"/);
      assert.match(html, new RegExp(`hreflang="x-default" href="${route.pair.en === '/' ? 'https://courtordered.me/' : 'https://courtordered.me' + route.pair.en}"`));
    }
    const metaInfo = pageMeta(route);
    assert.equal(titleOf(html), metaInfo.title);
    assert.equal(meta(html, 'description'), metaInfo.description);
    const linked = blocks(html);
    const flat = JSON.stringify(linked);
    assert.doesNotMatch(titleOf(html) + meta(html, 'description') + flat, forbidden);
    assert.doesNotMatch(flat, /Official DUI|1-Hour Anger|Parenting Education|planned/);
    const shareFile = route.locale === 'es' ? 'og-share-es.png' : 'og-share.png';
    assert.ok(html.includes(`property="og:image" content="https://courtordered.me/${shareFile}"`), pathname);
    assert.match(html, /property="og:image:width" content="1200"/);
    assert.match(html, /property="og:image:height" content="630"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /name="twitter:title"/);
    assert.match(html, /name="twitter:description"/);
    assert.ok(html.includes(`name="twitter:image" content="https://courtordered.me/${shareFile}"`), pathname);
    assert.match(html, /rel="icon" href="\/favicon\.svg"/);
    assert.match(html, /rel="icon" href="\/favicon\.ico"/);
    assert.match(html, /rel="describedby" href="https:\/\/courtordered\.me\/llms\.txt"/);
    assert.match(html, /name="robots" content="index,follow"/);
  }

  const anger = classifyDocument('/courses/anger-management', catalog);
  assert.equal(anger.canonicalPath, '/courses/anger-management/');
  const angerHtml = injectDocument(shell, anger, catalog);
  assert.match(titleOf(angerHtml), /^Anger Management Online Course — \$1\/Hour \| CourtOrdered\.me$/);
  assert.match(meta(angerHtml, 'description'), /Choose a listed length \(4\u20138 hours\)/);
  assert.match(rootHtml(angerHtml), /<td>4 hours<\/td><td>\$4\.00<\/td>/);
  assert.match(rootHtml(angerHtml), /<td>8 hours<\/td><td>\$8\.00<\/td>/);
  assert.match(rootHtml(angerHtml), /recognizing triggers/);
  assert.match(rootHtml(angerHtml), /\$1 per hour/);
  assert.match(rootHtml(angerHtml), /probation officer/);
  assert.match(rootHtml(angerHtml), /client portal within 30 days/);
  assert.match(rootHtml(angerHtml), new RegExp(hourMatchPromptEn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(rootHtml(angerHtml), /recognizing triggers/);
  const angerEsHtml = injectDocument(shell, classifyDocument('/es/cursos/manejo-de-la-ira/', catalog), catalog);
  assert.match(rootHtml(angerEsHtml), /reconocer desencadenantes/);
  assert.match(rootHtml(angerEsHtml), /\$1 por hora/);
  assert.match(rootHtml(angerEsHtml), /oficial de libertad condicional/);
  assert.match(rootHtml(angerEsHtml), /portal de cliente dentro de 30 días de recibir el rechazo/);
  assert.match(rootHtml(angerEsHtml), new RegExp(hourMatchPromptEs.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(rootHtml(angerHtml), /1 hour|1-Hour|Official DUI/);
  const angerLd = blocks(angerHtml);
  const courseLd = angerLd.find(block => block['@type'] === 'Course');
  const faqLd = angerLd.find(block => block['@type'] === 'FAQPage');
  assert.equal(courseLd.name, 'Anger Management');
  assert.equal(courseLd.description, topicOverview('Anger Management', 'en'));
  assert.deepEqual(courseLd.provider, { '@type': 'Organization', name: 'CourtOrdered.me', url: 'https://courtordered.me/' });
  assert.deepEqual(courseLd.inLanguage, ['en', 'es']);
  assert.deepEqual(courseLd.hasCourseInstance.map(item => item.courseWorkload), ['PT4H', 'PT8H']);
  assert.equal(courseLd.hasCourseInstance.every(item => item.courseMode === 'online'), true);
  assert.equal(courseLd.offers['@type'], 'AggregateOffer');
  assert.equal(courseLd.offers.priceCurrency, 'USD');
  assert.equal(courseLd.offers.lowPrice, '4.00');
  assert.equal(courseLd.offers.highPrice, '8.00');
  assert.equal(courseLd.offers.url, 'https://courtordered.me/courses/anger-management/');
  assert.equal(courseLd['@id'], 'https://courtordered.me/courses/anger-management/#course');
  assert.equal(faqLd.mainEntity.length, 4);
  assert.match(rootHtml(angerHtml), /Questions about this course/);
  for (const item of faqLd.mainEntity) {
    assert.match(rootHtml(angerHtml), new RegExp(item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(rootHtml(angerHtml), new RegExp(item.acceptedAnswer.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.ok(angerLd.some(block => block['@type'] === 'BreadcrumbList'));
  assert.equal(angerLd.filter(block => block['@type'] === 'Course').length, 1);
  assert.doesNotMatch(JSON.stringify(angerLd), /legal defense|defensa legal/i);

  const spanish = classifyDocument('/es/cursos/manejo-de-la-ira/', catalog);
  const spanishLd = jsonLdBlocks(spanish, catalog);
  assert.equal(spanishLd[0].name, 'Manejo de la ira');
  assert.equal(spanishLd[0].description, topicOverview('Anger Management', 'es'));
  assert.deepEqual(spanishLd[0].inLanguage, ['en', 'es']);
  assert.match(rootHtml(angerEsHtml), /Preguntas sobre este curso/);
  assert.match(injectDocument(shell, spanish, catalog), /hreflang="en" href="https:\/\/courtordered\.me\/courses\/anger-management\/"/);
  assert.match(injectDocument(shell, anger, catalog), /hreflang="es" href="https:\/\/courtordered\.me\/es\/cursos\/manejo-de-la-ira\/"/);

  for (const [category, slug] of [
    ['Domestic Violence Awareness (Education Only)', 'domestic-violence-awareness-education-only'],
    ['DUI/DWI Awareness (Education Only)', 'dui-dwi-awareness-education-only'],
    ['Substance Abuse Education', 'substance-abuse-education'],
  ]) {
    const route = classifyDocument('/courses/' + slug + '/', catalog);
    const body = rootHtml(injectDocument(shell, route, catalog));
    assert.equal(body.includes(educationNotice(category, 'en')), true, category);
    assert.match(body, /education-notice/);
  }

  const home = blocks(injectDocument(shell, classifyDocument('/', catalog), catalog));
  const org = home.find(block => block['@type'] === 'EducationalOrganization');
  assert.equal(org['@id'], 'https://courtordered.me/#organization');
  assert.equal(org.name, 'CourtOrdered.me');
  assert.equal(org.email, 'support@courtordered.me');
  assert.deepEqual(org.knowsLanguage, ['en', 'es']);
  assert.equal(org.parentOrganization.name, 'Develup Consulting LLC');
  assert.equal(org.parentOrganization.url, 'https://wedevelup.com/');
  assert.equal(org.logo, 'https://courtordered.me/icon-512.png');
  assert.match(org.description, /100% veteran-owned/);
  assert.match(org.description, /Develup Consulting LLC/);
  assert.equal(org.contactPoint.email, 'support@courtordered.me');
  assert.equal(home.find(block => block['@type'] === 'WebSite')['@id'], 'https://courtordered.me/#website');
  assert.equal(home.find(block => block['@type'] === 'WebSite').inLanguage, 'en');
  assert.equal(home.find(block => block['@type'] === 'ItemList').itemListElement.some(item => /anger-management/.test(item.url)), true);
  assert.equal(JSON.stringify(home).includes('aggregateRating'), false);
  const aboutLd = blocks(injectDocument(shell, classifyDocument('/about/', catalog), catalog));
  assert.equal(aboutLd.some(block => block['@type'] === 'EducationalOrganization'), true);
  assert.equal(aboutLd.some(block => block['@type'] === 'BreadcrumbList'), true);
  const coursesLd = blocks(injectDocument(shell, classifyDocument('/courses/', catalog), catalog));
  assert.equal(coursesLd.find(block => block['@type'] === 'ItemList').itemListElement.some(item => /parenting-education/i.test(item.url)), false);
  assert.ok(coursesLd.some(block => block['@type'] === 'BreadcrumbList'));

  const faqHtml = injectDocument(shell, classifyDocument('/faq/', catalog), catalog);
  const faqEsHtml = injectDocument(shell, classifyDocument('/es/preguntas-frecuentes/', catalog), catalog);
  const faq = blocks(faqHtml)[0];
  assert.equal(faq['@type'], 'FAQPage');
  assert.deepEqual(faq.mainEntity.map(item => [item.name, item.acceptedAnswer.text]), faqFor('en', catalog));
  const faqEsLd = blocks(faqEsHtml)[0];
  assert.deepEqual(faqEsLd.mainEntity.map(item => [item.name, item.acceptedAnswer.text]), faqFor('es', catalog));
  const quietFaq = rootHtml(faqHtml) + JSON.stringify(faq) + rootHtml(faqEsHtml) + JSON.stringify(faqEsLd);
  assert.doesNotMatch(quietFaq, /Zelle|10%|0\.90/);
  assert.doesNotMatch(quietFaq, /\b1 hour\b|\b1 hora\b/);
  assert.match(quietFaq, /4 hours, or 8 hours/);
  assert.match(quietFaq, /full refund of the amount paid/);
  assert.match(quietFaq, /monto total pagado/);
  const zelleCatalog = catalog.map(course => course.sellable && !course.demo ? { ...course, zelleEnabled: true } : course);
  const zelleFaq = rootHtml(injectDocument(shell, classifyDocument('/faq/', catalog), zelleCatalog)) + JSON.stringify(blocks(injectDocument(shell, classifyDocument('/faq/', catalog), zelleCatalog)));
  const zelleFaqEs = rootHtml(injectDocument(shell, classifyDocument('/es/preguntas-frecuentes/', catalog), zelleCatalog));
  assert.match(zelleFaq, /10% discount, which is \$0\.90 per hour/);
  assert.match(zelleFaqEs, /descuento del 10%/);
  assert.match(rootHtml(faqHtml), /There is no daily hour limit/);
  assert.match(injectDocument(shell, classifyDocument('/', catalog), catalog), /Call or text 988/);
  assert.match(injectDocument(shell, classifyDocument('/es/', catalog), catalog), /838255/);

  const about = rootHtml(injectDocument(shell, classifyDocument('/about/', catalog), catalog));
  assert.match(about, /100% veteran-owned/);
  assert.match(about, /employs people who have been through the legal system/);
  assert.match(about, /donates a portion of profits to legal defense funds/);
  assert.match(about, /independent provider not affiliated with any court system/);
  const refunds = rootHtml(injectDocument(shell, classifyDocument('/refunds/', catalog), catalog));
  assert.match(refunds, new RegExp(refundExactEn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

  assert.equal(classifyDocument('/courses/official-dui-dwi-school/', catalog).status, 404);
  assert.equal(classifyDocument('/courses/does-not-exist/', catalog).status, 404);
  assert.equal(classifyDocument('/nonexistent-xyz', catalog).status, 404);
  assert.match(injectDocument(shell, classifyDocument('/courses/official-dui-dwi-school/', catalog), catalog), /noindex/);
  assert.equal(classifyDocument('/forgot-password', catalog).robots, 'noindex,nofollow');
  assert.equal(classifyDocument('/reset-password/', catalog).robots, 'noindex,nofollow');
  for (const [en, es, heading] of [['/forgot-password', '/es/olvide-mi-contrasena', 'Restablece tu contraseña'], ['/reset-password', '/es/restablecer-contrasena', 'Elige una contraseña nueva']]) {
    const route = classifyDocument(es, catalog);
    assert.equal(route.status, 200);
    assert.equal(route.locale, 'es');
    assert.equal(route.robots, 'noindex,nofollow');
    const html = injectDocument(shell, route, catalog);
    assert.match(html, /<html lang="es">/);
    assert.ok(html.includes(`<h1>${heading}</h1>`), es);
    assert.doesNotMatch(html, /rel="alternate" hreflang/);
    assert.equal(siblingUrl(es, '?token=abc', '', 'en'), en + '?token=abc');
    assert.equal(siblingUrl(en, '?token=abc', '', 'es'), es + '?token=abc');
  }
  const verify = classifyDocument('/verify/', catalog);
  assert.equal(verify.status, 200);
  assert.deepEqual(verify.pair, { en: '/verify/', es: '/es/verificar/' });
  const verifyEs = classifyDocument('/es/verificar/', catalog);
  assert.equal(verifyEs.status, 200);
  assert.equal(verifyEs.locale, 'es');
  const verifyEsHtml = injectDocument(shell, verifyEs, catalog);
  assert.match(verifyEsHtml, /<html lang="es">/);
  assert.match(verifyEsHtml, /<h1>Verificar un certificado<\/h1>/);
  assert.match(verifyEsHtml, /<link rel="canonical" href="https:\/\/courtordered\.me\/es\/verificar\/"/);
  assert.match(injectDocument(shell, classifyDocument('/es/', catalog), catalog), /<a href="\/es\/verificar\/">Verificar<\/a>/);
  assert.match(injectDocument(shell, classifyDocument('/', catalog), catalog), /<a href="\/verify\/">Verify<\/a>/);

  const sitemap = renderSitemap(catalog);
  assert.match(sitemap, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
  assert.match(sitemap, /hreflang="en"/);
  assert.match(sitemap, /hreflang="es"/);
  assert.match(sitemap, /hreflang="x-default"/);
  assert.match(sitemap, /https:\/\/courtordered\.me\/courses\/anger-management\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/cursos\/manejo-de-la-ira\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/how-to-confirm-court-acceptance\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-anger-management-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-theft-shoplifting-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-conflict-resolution-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-resolucion-de-conflictos\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-impulse-control-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-control-de-impulsos\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-victim-impact-awareness-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-life-skills-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-habilidades-para-la-vida\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-stress-management-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-manejo-del-estres\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-effective-communication-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-comunicacion-eficaz\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-cognitive-thinking-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-pensamiento-y-toma-de-decisiones\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-emotional-regulation-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-regulacion-emocional\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-accountability-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-bullying-cyberbullying-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-vandalism-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-gambling-awareness-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-social-media-digital-responsibility-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-redes-sociales-y-responsabilidad-digital\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-truancy-school-attendance-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-ausentismo-y-asistencia-escolar\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-child-abuse-prevention-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-e-bike-e-scooter-safety-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-financial-responsibility-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-responsabilidad-financiera\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/guides\/online-healthy-relationships-boundaries-class-guide\//);
  assert.match(sitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-relaciones-saludables-y-limites\//);
  assert.match(sitemap, new RegExp(`<lastmod>${SITEMAP_LASTMOD}</lastmod>`));
  assert.equal(SITEMAP_LASTMOD, '2026-12-28');
  assert.equal((sitemap.match(/<lastmod>/g) || []).length, (sitemap.match(/<url>/g) || []).length);
  assert.doesNotMatch(sitemap, /official-dui|parenting-education|\/verify\/|\/verificar\/|contrasena|password|sellable":false|1-hour/);
  assert.equal(classifyDocument('/courses/parenting-education/', catalog).status, 404);
  const robots = renderRobots();
  assert.match(robots, /^User-agent: \*\nAllow: \/\n/);
  for (const agent of ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'anthropic-ai', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended']) {
    assert.match(robots, new RegExp(`User-agent: ${agent}\\nAllow: /`));
  }
  assert.match(robots, /Disallow: \/api\n/);
  assert.match(robots, /Disallow: \/api\/\n/);
  assert.match(robots, /Disallow: \/forgot-password\n/);
  assert.match(robots, /Disallow: \/reset-password\n/);
  assert.match(robots, /Disallow: \/es\/olvide-mi-contrasena\n/);
  assert.match(robots, /Disallow: \/es\/restablecer-contrasena\n/);
  assert.match(robots, /Disallow: \/\*\?\*order=\n/);
  assert.match(robots, /Sitemap: https:\/\/courtordered\.me\/sitemap\.xml\n$/);
  assert.equal((robots.match(/Sitemap:/g) || []).length, 1);
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /<html lang="en">/);
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /rel="icon" href="\/favicon\.svg"/);
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /rel="icon" href="\/favicon\.ico"/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /translate="no"|notranslate/);
  assert.equal(fs.existsSync(path.join(root, 'public/favicon.ico')), true);
  assert.equal(fs.existsSync(path.join(root, 'public/favicon.svg')), true);
  assert.equal(fs.existsSync(path.join(root, 'public/og-share.png')), true);
});

test('sellable topic overviews stay bilingual, honest, and off withdrawn topics', () => {
  const live = [
    'Accountability & Responsible Choices',
    'Anger Management',
    'Bullying & Cyberbullying Prevention',
    'Child Abuse Prevention & Awareness',
    'Cognitive Thinking & Decision Making',
    'Conflict Resolution',
    'E-Bike & E-Scooter Safety',
    'Effective Communication',
    'Emotional Regulation',
    'Financial Responsibility',
    'Gambling Awareness',
    'Healthy Relationships & Boundaries',
    'Impulse Control',
    'Life Skills',
    'Social Media & Digital Responsibility',
    'Stress Management',
    'Theft & Shoplifting Awareness',
    'Truancy & School Attendance',
    'Vandalism & Property Responsibility',
    'Victim Impact Awareness',
  ];
  assert.deepEqual(Object.keys(topicOverviews).sort(), [...live].sort());
  const withdrawn = [
    'Parenting Education',
    'Co-Parenting',
    'Substance Abuse Education',
    'Domestic Violence Awareness (Education Only)',
    'DUI/DWI Awareness (Education Only)',
    'Alcohol Awareness',
    'Marijuana & THC Awareness',
    'Vaping & Tobacco Awareness',
    'Road Safety & Responsible Driving',
    'High-Conflict Co-Parenting',
    'Minor in Possession Awareness',
  ];
  for (const topic of live) {
    const en = topicOverview(topic, 'en');
    const es = topicOverview(topic, 'es');
    assert.match(en, /\$1 per hour/);
    assert.match(en, /self-paced/i);
    assert.match(en, /probation officer/);
    assert.match(en, /client portal within 30 days/);
    assert.match(en, /Court acceptance is not guaranteed/);
    assert.match(es, /\$1 por hora/);
    assert.match(es, /propio ritmo/);
    assert.match(es, /oficial de libertad condicional/);
    assert.match(es, /portal de cliente dentro de 30 días de recibir el rechazo/);
    assert.match(es, /aceptación del tribunal no está garantizada/);
    assert.doesNotMatch(en + es, /guaranteed acceptance|court-approved|accepted by all courts|legal defense|defensa legal/i);
    assert.doesNotMatch(es, /\busted\b|\bsu orden\b/i);
    const slug = slugify(topic);
    const html = injectDocument(shell, classifyDocument('/courses/' + slug + '/', [
      { id: 'live-' + slug, title: topic, category: topic, hours: 4, sellable: true, demo: false, priceCents: 400 },
    ]), [
      { id: 'live-' + slug, title: topic, category: topic, hours: 4, sellable: true, demo: false, priceCents: 400 },
    ]);
    assert.match(rootHtml(html), new RegExp(en.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  for (const topic of withdrawn) {
    assert.equal(topicOverview(topic, 'en'), '');
    assert.equal(topicOverview(topic, 'es'), '');
  }
  const theft = [
    { id: 'theft-4', title: 'Theft & Shoplifting Awareness', category: 'Theft & Shoplifting Awareness', hours: 4, sellable: true, demo: false, priceCents: 400 },
  ];
  const theftHtml = injectDocument(shell, classifyDocument('/courses/theft-and-shoplifting-awareness/', theft), theft);
  assert.match(rootHtml(theftHtml), /why theft harms people and businesses/);
  const theftEs = injectDocument(shell, classifyDocument('/es/cursos/concientizacion-sobre-el-hurto/', theft), theft);
  assert.match(rootHtml(theftEs), /el daño que el hurto causa/);
  const storefront = fs.readFileSync(path.join(root, 'src/Storefront.jsx'), 'utf8');
  assert.match(storefront, /hourMatchPrompt/);
  assert.match(storefront, /topicOverview/);
  assert.match(storefront, /hour-match-prompt/);
  assert.match(storefront, /aria-describedby="hour-match-prompt"/);
  const css = fs.readFileSync(path.join(root, 'src/design/integration.css'), 'utf8');
  assert.match(css, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /catalog-topic \.duration-header \.carousel-arrows \{ display: none; \}/);
});

function startServer(port, dataFile, extra = {}) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_FILE: dataFile,
      DEMO: 'false',
      ENABLE_SALES: 'true',
      ENABLE_STRIPE: 'true',
      STRIPE_SECRET_KEY: 'sk_test_51234567890',
      STRIPE_WEBHOOK_SECRET: 'whsec_test',
      ENABLE_OFFICIAL_CERTIFICATES: 'true',
      APPROVED_CERTIFICATE_COURSES: 'anger-4,anger-8,dv-4',
      ENABLE_ZELLE: 'true',
      ENABLE_ZELLE_CHECKOUT: 'false',
      ZELLE_RECIPIENT: 'payee@example.com',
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

test('robots, sitemap, 404s, and www redirect are real HTTP responses', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-seo-'));
  const dataFile = path.join(dir, 'db.json');
  const lesson = { title: 'Hour', text: 'Read.', question: 'Ready?', options: ['No', 'Yes'], correct: 1, minutes: 60 };
  const course = (id, hours, category, titleEs) => ({
    id, title: category, titleEs, hours, category, description: 'Educational course.',
    published: true, reviewed: true, demo: false, priceCents: hours * 100,
    lessons: Array.from({ length: hours }, () => lesson),
  });
  fs.writeFileSync(dataFile, JSON.stringify({
    users: {}, sessions: {}, orders: {}, supportThreads: {},
    courses: {
      'anger-4': course('anger-4', 4, 'Anger Management', 'Manejo de la ira: reconocer, hacer una pausa y planear'),
      'anger-8': course('anger-8', 8, 'Anger Management', 'Manejo de la ira: reconocer, hacer una pausa y planear'),
      'dv-4': course('dv-4', 4, 'Domestic Violence Awareness (Education Only)', 'Concientización sobre la violencia doméstica'),
    },
  }));
  const index = path.join(root, 'dist/index.html');
  if (!fs.existsSync(index)) {
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, shell);
  }
  for (const asset of ['favicon.ico', 'favicon.svg', 'og-share.png', 'icon-192.png', 'icon-512.png']) {
    fs.copyFileSync(path.join(root, 'public', asset), path.join(root, 'dist', asset));
  }
  const port = 32140;
  const server = startServer(port, dataFile);
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const robots = await fetch(base + '/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type') || '', /^text\/plain; charset=utf-8/i);
    assert.equal(await robots.text(), renderRobots());
    const llms = await fetch(base + '/llms.txt');
    assert.equal(llms.status, 200);
    assert.match(llms.headers.get('content-type') || '', /^text\/plain; charset=utf-8/i);
    const llmsText = await llms.text();
    assert.match(llmsText, /^# CourtOrdered\.me/m);
    assert.match(llmsText, /child company of Develup Consulting LLC/);
    assert.match(llmsText, /https:\/\/courtordered\.me\/courses\/anger-management\//);
    assert.doesNotMatch(llmsText, /parenting-education|dui-dwi-awareness|substance-abuse-education/);
    const llmsFull = await fetch(base + '/llms-full.txt');
    assert.equal(llmsFull.status, 200);
    assert.match(await llmsFull.text(), /Will my court accept this certificate\?/);
    const sitemap = await fetch(base + '/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type') || '', /^application\/xml; charset=utf-8/i);
    const xml = await sitemap.text();
    assert.match(xml, /xhtml:link/);
    assert.match(xml, /anger-management/);
    assert.match(xml, /<lastmod>2026-12-28<\/lastmod>/);
    assert.doesNotMatch(xml, /official-dui-dwi-school|certified-batterers|parenting-education|dui-dwi-awareness|substance-abuse-education/);
    const favicon = await fetch(base + '/favicon.ico');
    assert.equal(favicon.status, 200);
    assert.match(favicon.headers.get('content-type') || '', /image\/|octet-stream|icon/i);
    const faviconSvg = await fetch(base + '/favicon.svg');
    assert.equal(faviconSvg.status, 200);
    const og = await fetch(base + '/og-share.png');
    assert.equal(og.status, 200);
    assert.match(og.headers.get('content-type') || '', /image\/png/);
    const missing = await fetch(base + '/nonexistent-xyz');
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /noindex/);
    const plannedPage = await fetch(base + '/courses/official-dui-dwi-school/');
    assert.equal(plannedPage.status, 404);
    assert.match(await plannedPage.text(), /noindex/);
    const anger = await fetch(base + '/courses/anger-management/');
    assert.equal(anger.status, 200);
    const angerHtml = await anger.text();
    assert.match(rootHtml(angerHtml), /<h1>Anger Management<\/h1>/);
    assert.match(angerHtml, /<html lang="en"/);
    assert.doesNotMatch(blocks(angerHtml).flatMap(block => JSON.stringify(block)).join(''), /1-Hour Anger|Official DUI/);
    for (const path of ['/faq/', '/es/preguntas-frecuentes/']) {
      const faq = await fetch(base + path);
      assert.equal(faq.status, 200, path);
      const html = await faq.text();
      const visible = rootHtml(html) + JSON.stringify(blocks(html).filter(block => block['@type'] === 'FAQPage'));
      assert.doesNotMatch(visible, /Zelle|10%|0\.90/, path);
      assert.doesNotMatch(visible, /\b1 hour\b|\b1 hora\b/, path);
      assert.match(html, /Call or text 988|838255/);
    }
    const notice = await fetch(base + '/courses/domestic-violence-awareness-education-only/');
    assert.match(rootHtml(await notice.text()), /not a certified batterer intervention program/);
    const privacy = await fetch(base + '/privacy');
    assert.equal(privacy.status, 200);
    const privacyHtml = await privacy.text();
    assert.match(privacyHtml, /rel="canonical" href="https:\/\/courtordered\.me\/privacy\/"/);
    assert.match(privacyHtml, /If you choose to enter a case number for your certificate/);
    assert.match(privacyHtml, /Updated January 2, 2027/);
    assert.match(privacyHtml, /Microsoft Clarity/);
    const privacyEs = await fetch(base + '/es/privacidad/');
    assert.equal(privacyEs.status, 200);
    const privacyEsHtml = await privacyEs.text();
    assert.match(privacyEsHtml, /Si decides escribir un número de caso para tu certificado/);
    assert.match(privacyEsHtml, /Actualizado 2 de enero de 2027/);
    assert.match(privacyEsHtml, /Microsoft Clarity/);
    for (const host of ['www.courtordered.me', 'WWW.CourtOrdered.me:444']) {
      const redirected = await new Promise((resolve, reject) => {
        const req = http.request({
          hostname: '127.0.0.1', port, method: 'GET', path: '/courses/anger-management/?trial=1',
          headers: { Host: host },
        }, response => {
          response.resume();
          resolve({
            status: response.statusCode,
            location: response.headers.location,
            hsts: response.headers['strict-transport-security'],
          });
        });
        req.on('error', reject);
        req.end();
      });
      assert.equal(redirected.status, 301, host);
      assert.equal(redirected.location, 'https://courtordered.me/courses/anger-management/?trial=1');
      assert.equal(redirected.hsts, STRICT_TRANSPORT_SECURITY);
      assert.equal(redirected.hsts.includes('preload'), false);
    }
    async function manual(path) {
      const response = await fetch(base + path, { redirect: 'manual' });
      return { status: response.status, location: response.headers.get('location'), type: response.headers.get('content-type') || '' };
    }
    const faq = await manual('/faq?keep=1');
    assert.equal(faq.status, 301);
    const faqTarget = new URL(faq.location, base);
    assert.equal(faqTarget.pathname, '/faq/');
    assert.equal(faqTarget.search, '?keep=1');
    assert.equal(faqTarget.host, '127.0.0.1:' + port);
    const spanishFaq = await manual('/es/preguntas-frecuentes?x=1');
    assert.equal(new URL(spanishFaq.location, base).pathname + new URL(spanishFaq.location, base).search, '/es/preguntas-frecuentes/?x=1');
    const topic = await manual('/courses/anger-management?trial=1');
    assert.equal(new URL(topic.location, base).pathname, '/courses/anger-management/');
    assert.equal(new URL(topic.location, base).search, '?trial=1');
    assert.equal((await manual('/faq/')).status, 200);
    assert.equal((await manual('/forgot-password')).status, 200);
    assert.equal((await manual('/courses/official-dui-dwi-school')).status, 404);
    assert.equal((await manual('/nonexistent-xyz')).status, 404);
    assert.equal((await manual('/api/catalog')).status, 200);
    assert.match((await manual('/robots.txt')).type, /text\/plain/);
    assert.equal((await manual('/robots.txt')).status, 200);
    assert.equal((await manual('/sitemap.xml')).status, 200);
    const indexHtml = await manual('/index.html');
    assert.equal(indexHtml.status, 301);
    assert.equal(new URL(indexHtml.location, base).pathname, '/');
    assert.equal(new URL(indexHtml.location, base).search, '');
    const indexQuery = await manual('/index.html?utm=1');
    assert.equal(indexQuery.status, 301);
    assert.equal(new URL(indexQuery.location, base).pathname + new URL(indexQuery.location, base).search, '/?utm=1');
    const homeHtml = await (await fetch(base + '/')).text();
    const embedded = JSON.parse(homeHtml.match(/id="initial-catalog" type="application\/json">([^<]*)<\/script>/)[1]);
    const plans = embedded.filter(course => String(course.id).startsWith('plan-'));
    const duiPlan = plans.find(course => course.category === 'DUI / DWI education');
    assert.ok(duiPlan);
    assert.equal(duiPlan.description, 'Not offered yet.');
    assert.equal(duiPlan.descriptionEs, 'Aún no se ofrece.');
    assert.equal(duiPlan.regulated, true);
    for (const course of plans) {
      assert.equal(course.sellable, false);
      assert.equal(course.status, 'planned');
      for (const field of plannedPurchaseFields) assert.equal(Object.hasOwn(course, field), false, course.id + ' ' + field);
    }
    const catalogApi = await (await fetch(base + '/api/catalog')).json();
    const apiPlans = catalogApi.filter(course => course.planned === true || course.status === 'planned');
    assert.ok(apiPlans.some(course => course.category === 'DUI / DWI education' && course.description === 'Not offered yet.'));
    assert.ok(apiPlans.some(course => course.category === 'E-Bike & E-Scooter Safety' && course.description.includes('Proposed educational course')));
    for (const course of apiPlans) {
      for (const field of plannedPurchaseFields) assert.equal(Object.hasOwn(course, field), false, course.id + ' ' + field);
    }
    const angerApi = catalogApi.find(course => course.id === 'anger-4');
    assert.equal(angerApi.priceCents, 400);
    assert.equal(angerApi.hours, 4);
    assert.equal(angerApi.sellable, true);
    assert.equal((await fetch(base + '/courses/dui-dwi-education/')).status, 404);
    assert.equal((await fetch(base + '/courses/official-dui-dwi-school/')).status, 404);
    assert.match(xml, /anger-management/);
    assert.doesNotMatch(xml, /dui-dwi-education|official-dui-dwi-school|batterer-intervention-education/);
    assert.equal(textMatchesQuery([
      plans.find(course => course.category === 'Stress Management').category,
      translate('es', 'Stress Management'),
    ], 'Estres'), true);
    assert.equal((homeHtml.match(/name="co-error-alerts"/g) || []).length, 1);
    const missingHtml = await (await fetch(base + '/nonexistent-xyz')).text();
    assert.equal((missingHtml.match(/name="co-error-alerts"/g) || []).length, 1);
    const evil = await new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path: '//evil.com/faq?x=1' }, response => {
        response.resume();
        resolve({ status: response.statusCode, location: response.headers.location || '' });
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(evil.location.includes('evil.com'), false);
    if (evil.status === 301) {
      const landed = new URL(evil.location, base);
      assert.equal(landed.host, '127.0.0.1:' + port);
      assert.equal(landed.pathname.startsWith('//'), false);
    }
  } finally {
    server.stop();
  }
});

test('a catalog outage returns 503 instead of empty SEO pages', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-seo-outage-'));
  const dataFile = path.join(dir, 'db.json');
  fs.writeFileSync(dataFile, JSON.stringify({ users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {} }));
  const index = path.join(root, 'dist/index.html');
  if (!fs.existsSync(index)) {
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, shell);
  }
  const port = 32141;
  const server = startServer(port, dataFile, { SEO_CATALOG_OUTAGE: 'true' });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    for (const path of ['/faq/', '/courses/anger-management/', '/sitemap.xml']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 503, path);
      assert.equal(response.headers.get('retry-after'), '60', path);
    }
    const missing = await fetch(base + '/nonexistent-xyz', { redirect: 'manual' });
    assert.equal(missing.status, 404);
    const slash = await fetch(base + '/faq?keep=1', { redirect: 'manual' });
    assert.equal(slash.status, 301);
    assert.equal(new URL(slash.headers.get('location'), base).pathname, '/faq/');
    assert.equal(new URL(slash.headers.get('location'), base).search, '?keep=1');
    const hiddenTopic = await fetch(base + '/courses/anger-management', { redirect: 'manual' });
    assert.notEqual(hiddenTopic.status, 301);
    assert.equal(hiddenTopic.status, 503);
    const reset = await fetch(base + '/forgot-password');
    assert.equal(reset.status, 200);
    const robots = await fetch(base + '/robots.txt');
    assert.equal(robots.status, 200);
    const llms = await fetch(base + '/llms.txt');
    assert.equal(llms.status, 200);
    assert.match(await llms.text(), /Court acceptance is not guaranteed/);
  } finally {
    server.stop();
  }
});

test('trailing-slash redirects work during maintenance without looping or skipping it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'co-seo-maint-'));
  const dataFile = path.join(dir, 'db.json');
  fs.writeFileSync(dataFile, JSON.stringify({ users: {}, sessions: {}, courses: {}, orders: {}, supportThreads: {} }));
  const index = path.join(root, 'dist/index.html');
  if (!fs.existsSync(index)) {
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, shell);
  }
  const port = 32142;
  const server = startServer(port, dataFile, { MAINTENANCE_MODE: 'true' });
  try {
    await server.ready;
    const base = 'http://127.0.0.1:' + port;
    const faq = await fetch(base + '/faq?keep=1', { redirect: 'manual' });
    assert.equal(faq.status, 301);
    assert.equal(new URL(faq.headers.get('location'), base).pathname, '/faq/');
    assert.equal(new URL(faq.headers.get('location'), base).search, '?keep=1');
    const followed = await fetch(base + '/faq?keep=1');
    assert.equal(followed.status, 503);
    const slashed = await fetch(base + '/faq/', { redirect: 'manual' });
    assert.equal(slashed.status, 503);
    assert.equal(slashed.headers.get('location'), null);
    const health = await fetch(base + '/api/health', { redirect: 'manual' });
    assert.equal(health.status, 200);
    const catalogApi = await fetch(base + '/api/catalog', { redirect: 'manual' });
    assert.equal(catalogApi.status, 503);
    assert.equal(catalogApi.headers.get('location'), null);
    const robots = await fetch(base + '/robots.txt', { redirect: 'manual' });
    assert.equal(robots.status, 200);
    const llms = await fetch(base + '/llms.txt', { redirect: 'manual' });
    assert.equal(llms.status, 200);
    const sitemap = await fetch(base + '/sitemap.xml', { redirect: 'manual' });
    assert.equal(sitemap.status, 200);
    const missing = await fetch(base + '/nonexistent-xyz', { redirect: 'manual' });
    assert.notEqual(missing.status, 301);
    assert.equal(missing.status, 503);
    const asset = await fetch(base + '/assets/missing.js', { redirect: 'manual' });
    assert.notEqual(asset.status, 301);
  } finally {
    server.stop();
  }
});

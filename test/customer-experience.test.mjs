import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { angerCourseTitleEs, isRawUuid, isUnsellableCourseUuid } from '../src/catalog-display.mjs';
import { hourListPhrase, listedRange, liveHoursAnswer, sellableHourValues } from '../src/hour-copy.mjs';
import { policyCopy } from '../src/policy-copy.mjs';
import { coursePriceCents } from '../src/pricing.mjs';
import { heroRefundSummaryEn, heroRefundSummaryEs, refundBulletEn, refundBulletEs, refundExactEn, refundParagraphEn, refundParagraphEs, refundSummaryEn, refundSummaryEs } from '../src/public-copy.mjs';
import { storeText } from '../src/store-language.js';
import { foldSearchText, searchAliasesForTopic, textMatchesQuery } from '../src/search-text.mjs';
import { e2eServerEnv } from './e2e-env.mjs';

const root = path.resolve(import.meta.dirname, '..');

test('Spanish refund deadlines count from receiving the rejection, as in English', () => {
  const files = ['src/Storefront.jsx', 'src/course-faq.mjs', 'src/enrollment-next.mjs', 'src/faq-copy.mjs', 'src/guide-copy.mjs', 'src/llms-txt.mjs', 'src/policy-copy.mjs', 'src/public-copy.mjs', 'src/public-seo.mjs', 'src/store-language.js', 'src/topic-overviews.mjs'];
  for (const file of files.filter(name => fs.existsSync(path.join(root, name)))) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /posteriores al rechazo/, file);
  }
  const start = /30 días de recibir el rechazo/;
  assert.match(refundParagraphEs, start);
  assert.match(refundSummaryEs, start);
  assert.match(policyCopy.accessibility.es.paragraphs[0], start);
  assert.match(storeText('es', 'Submit within 30 days of receiving the rejection'), start);
  const consent = [...fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8').matchAll(/"(I verified that my court[^"]+)"/g)].map(match => match[1]);
  assert.equal(consent.length, 1);
  assert.match(storeText('es', consent[0]), start);
});

test('search folds accents and matches every token', () => {
  assert.equal(foldSearchText('Estres'), 'estres');
  assert.equal(foldSearchText('Manejo del estrés'), 'manejo del estres');
  const anger = ['Anger Management', 'Manejo de la ira', angerCourseTitleEs, 'Practical skills', ...searchAliasesForTopic('Anger Management')];
  const stress = ['Stress Management', 'Manejo del estrés', 'Proposed course', ...searchAliasesForTopic('Stress Management')];
  assert.equal(textMatchesQuery(stress, 'Estres'), true);
  assert.equal(textMatchesQuery(anger, 'Estres'), false);
  assert.equal(textMatchesQuery(anger, 'Manejo de la ira: reconocer, hacer una pausa y planear'), true);
  assert.equal(textMatchesQuery(anger, 'Manejo de la ira'), true);
  assert.equal(textMatchesQuery(anger, 'Manejo del enojo'), true);
  assert.equal(textMatchesQuery(anger, 'coraje'), true);
  assert.equal(textMatchesQuery(anger, 'rabia'), true);
  assert.equal(textMatchesQuery(stress, 'Manejo de la ira: reconocer, hacer una pausa y planear'), false);
  assert.equal(textMatchesQuery(stress, 'Manejo del enojo'), false);
  assert.equal(isRawUuid('11111111-1111-4111-8111-111111111111'), true);
  assert.equal(isRawUuid('anger-4'), false);
  assert.equal(isUnsellableCourseUuid('course-4e659669-1111-4111-8111-111111111111', false), true);
  assert.equal(isUnsellableCourseUuid('course-6db8a82d-2222-4222-8222-222222222222', false), true);
  assert.equal(isUnsellableCourseUuid('course-967ee702-3333-4333-8333-333333333333', false), true);
  assert.equal(isUnsellableCourseUuid('course-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true), false);
  assert.equal(isUnsellableCourseUuid('anger-4', false), false);
  assert.equal(isUnsellableCourseUuid('11111111-1111-4111-8111-111111111111', false), false);
});

test('advertised hour ranges follow sellable courses', () => {
  const courses = [
    { hours: 1, sellable: false, demo: false },
    { hours: 4, sellable: true, demo: false },
    { hours: 8, sellable: true, demo: false },
    { hours: 1, sellable: true, demo: true },
  ];
  assert.deepEqual(sellableHourValues(courses), [4, 8]);
  assert.equal(listedRange(sellableHourValues(courses), 'en'), 'Listed lengths, from 4 hours to 8 hours');
  assert.doesNotMatch(listedRange(sellableHourValues(courses), 'en'), /1 hour/);
  assert.match(liveHoursAnswer(sellableHourValues(courses), 'en'), /4 hours, or 8 hours/);
  assert.doesNotMatch(liveHoursAnswer(sellableHourValues(courses), 'en'), /1 hour/);
  assert.equal(hourListPhrase([], 'en'), 'the lengths listed for each topic');
  assert.equal(coursePriceCents({ priceCents: 400, hours: 4 }, 'zelle'), 360);
  assert.equal(coursePriceCents({ priceCents: 400, hours: 4 }, 'stripe'), 400);
  const mixed = [
    { category: 'Anger Management', hours: 4, sellable: true, demo: false },
    { category: 'Anger Management', hours: 8, sellable: true, demo: false },
    { category: 'Stress Management', hours: 16, sellable: true, demo: false },
    { category: 'Anger Management', hours: 1, sellable: false, demo: false },
  ];
  assert.deepEqual(sellableHourValues(mixed.filter(course => course.category === 'Anger Management')), [4, 8]);
  assert.deepEqual(sellableHourValues(mixed), [4, 8, 16]);
});

test('checkout flag, refund anchor, and post-commit refresh are wired', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  const terms = fs.readFileSync(path.join(root, 'src/policy-copy.mjs'), 'utf8');
  assert.match(server, /ENABLE_ZELLE_CHECKOUT==='true'/);
  assert.match(server, /zelleEnabled:zelleCheckoutEnabled/);
  assert.match(server, /method==='zelle'&&!zelleCheckoutEnabled/);
  const returns = fs.readFileSync(path.join(root, 'src/storefront-return.mjs'), 'utf8');
  assert.match(server, /stripeReturnUrls\(base,req\.body\.locale/);
  assert.match(returns, /checkout: 'cancelled'/);
  assert.match(server, /deferUntilCommit/);
  assert.match(storage, /client\.release\(failure \?\? client\.__coConnectionError\)/);
  assert.match(storage, /SET LOCAL statement_timeout = '8s'/);
  assert.match(storage, /context\.afterCommit/);
  assert.match(main, /courtordered-checkout/);
  assert.match(main, /courtordered-trial/);
  assert.match(main, /params\.set\('order', id\)/);
  assert.match(terms, /Zelle, when offered/);
  assert.match(terms, /Zelle, cuando se ofrece/);
  assert.match(terms, /full amount paid/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/lesson-language.mjs'), 'utf8'), /enojo/);
  assert.match(returns, /course: courseId/);
  assert.match(returns, /method: 'stripe'/);
  assert.match(main, /function browse\(\) \{\s*clearStoredCheckout\(\)/);
  const buy = main.slice(main.indexOf('async function buy'), main.indexOf('async function checkout'));
  assert.match(buy, /await api\('buy'/);
  assert.match(buy, /clearStoredCheckout\(\)/);
  assert.ok(buy.indexOf('clearStoredCheckout()') < buy.indexOf('result.url'));
  assert.match(main, /await api\('logout', \{\}\); clearStoredCheckout\(\)/);
  const sections = fs.readFileSync(path.join(root, 'src/design/storefront/StorefrontSections.jsx'), 'utf8');
  const storefront = fs.readFileSync(path.join(root, 'src/Storefront.jsx'), 'utf8');
  const policies = fs.readFileSync(path.join(root, 'src/Policies.jsx'), 'utf8');
  const portal = fs.readFileSync(path.join(root, 'src/design/client/ClientPortal.jsx'), 'utf8');
  const e2eServer = fs.readFileSync(path.join(root, 'test/e2e-server.mjs'), 'utf8');
  assert.match(sections, /sellableHourValues\(catalog\.filter\(course => course\.category === 'Anger Management'\)\)/);
  assert.match(sections, /listedRange\(angerExampleHours/);
  assert.match(storefront, /searchAliasesForTopic\(topic\.name\)/);
  assert.match(storefront, /refundSummaryEn/);
  assert.match(fs.readFileSync(path.join(root, 'src/public-copy.mjs'), 'utf8'), /within 30 days of receiving the rejection/);
  assert.match(policies, /id="refunds" tabIndex=\{-1\}/);
  assert.match(policies, /target\.focus\(\{ preventScroll: true \}\)/);
  assert.match(portal, /full refund of the amount paid/);
  assert.doesNotMatch(portal, /course price/);
  assert.match(policyCopy.privacy.en.paragraphs.join('\n'), /amount paid/);
  assert.doesNotMatch(policyCopy.privacy.en.paragraphs.join('\n'), /course price/);
  assert.match(e2eServer, /e2eServerEnv\(process\.env/);
  assert.doesNotMatch(e2eServer, /\.\.\.process\.env/);
});

test('e2e server env cannot inherit production database or mail settings', () => {
  const source = {
    PATH: '/usr/bin',
    HOME: '/home/ci',
    DATABASE_URL: 'postgres://prod.example/courtordered',
    REQUIRE_POSTGRES: 'true',
    RESEND_API_KEY: 're_live_key',
    RESEND_WEBHOOK_SECRET: 'whsec_live',
    ENABLE_EMAIL: 'true',
    EMAIL_FROM: 'CourtOrdered <noreply@courtordered.me>',
    PAYPAL_CLIENT_ID: 'live-paypal',
    PAYPAL_CLIENT_SECRET: 'live-paypal-secret',
    PAYPAL_MODE: 'live',
    STRIPE_SECRET_KEY: 'sk_live_secret',
    STRIPE_WEBHOOK_SECRET: 'whsec_live',
    GOOGLE_CLIENT_ID: 'google-live',
    GOOGLE_CLIENT_SECRET: 'google-live-secret',
    ADMIN_EMAIL: 'admin@courtordered.me',
    DATABASE_CA_CERT: '-----BEGIN CERTIFICATE-----',
    NODE_ENV: 'production',
  };
  const env = e2eServerEnv(source, { DATA_FILE: '/tmp/co-e2e.json' });
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.HOME, '/home/ci');
  assert.equal(env.DATA_FILE, '/tmp/co-e2e.json');
  assert.equal(env.PORT, '3011');
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(env.STRIPE_SECRET_KEY, 'sk_test_51234567890');
  assert.equal(env.STRIPE_WEBHOOK_SECRET, 'whsec_test');
  assert.equal(env.ENABLE_STRIPE, 'true');
  for (const key of [
    'DATABASE_URL', 'REQUIRE_POSTGRES', 'RESEND_API_KEY', 'RESEND_WEBHOOK_SECRET',
    'ENABLE_EMAIL', 'EMAIL_FROM', 'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MODE',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ADMIN_EMAIL', 'DATABASE_CA_CERT',
  ]) {
    assert.equal(env[key], undefined, key);
  }
  assert.equal(Object.keys(env).some(key => /^(RESEND|PAYPAL|GOOGLE)_/.test(key)), false);
  assert.equal(Object.values(env).includes('sk_live_secret'), false);
  assert.equal(Object.values(env).includes('re_live_key'), false);
});

test('refund wording follows the terms conditions', () => {
  assert.equal(refundParagraphEn, policyCopy.terms.en.paragraphs.find(item => item.includes('Apply for Refund')));
  assert.equal(refundParagraphEs, policyCopy.terms.es.paragraphs.find(item => item.includes('Solicitar un reembolso')));
  assert.equal(refundParagraphEn.includes(refundExactEn), true);
  const requiredEn = [/full amount paid/, /authority that ordered the course/, /after you complete|completed course|after completion/, /rejection letter/, /client portal|your account/, /30 days/, /Staff review|staff review/, /not guaranteed/];
  const requiredEs = [/monto total pagado/, /autoridad que ordenó el curso/, /después de completar/, /carta de rechazo/, /portal de cliente|tu cuenta/, /30 días/, /equipo revisa/, /no está garantizada/];
  for (const pattern of requiredEn) {
    assert.match(refundSummaryEn, pattern);
    assert.match(refundBulletEn, pattern);
    assert.match(policyCopy.accessibility.en.paragraphs[0], pattern);
  }
  for (const pattern of requiredEs) {
    assert.match(refundSummaryEs, pattern);
    assert.match(refundBulletEs, pattern);
    assert.match(policyCopy.accessibility.es.paragraphs[0], pattern);
  }
  assert.match(heroRefundSummaryEn, /Court acceptance varies/);
  assert.match(heroRefundSummaryEn, /refund of the full amount paid/);
  assert.match(heroRefundSummaryEs, /aceptación del tribunal varía/);
  assert.match(heroRefundSummaryEs, /reembolso del monto total pagado/);
  const storefront = fs.readFileSync(path.join(root, 'src/Storefront.jsx'), 'utf8');
  assert.match(storefront, /availableTopics = ordered\.filter\(topicIsOffered\)/);
  assert.match(storefront, /recommendations = availableTopics\.filter\(topic =>\s*topic\.courses\.some\(course => course\.sellable === true && !course\.demo && !isWithdrawnCourse\(course\.id\)\)/);
  assert.match(storefront, /Scroll course lengths left/);
  assert.match(storefront, /hourMatchPrompt/);
  assert.match(storefront, /topicOverview/);
  assert.match(fs.readFileSync(path.join(root, 'src/topic-overviews.mjs'), 'utf8'), /Theft & Shoplifting Awareness/);
  assert.match(fs.readFileSync(path.join(root, 'src/public-seo.mjs'), 'utf8'), /og-share\.png/);
  assert.match(fs.readFileSync(path.join(root, 'src/public-seo.mjs'), 'utf8'), /summary_large_image/);
  assert.match(fs.readFileSync(path.join(root, 'src/public-seo.mjs'), 'utf8'), /SITEMAP_LASTMOD/);
  assert.match(storefront, /100% veteran-owned/);
  assert.match(storefront, /donate a portion of profits to legal defense for people in need/);
  assert.match(storefront, /refundSummaryEn/);
  assert.match(storefront, /Object\.hasOwn\(covers, topic\.name\)/);
  assert.match(storefront, /View .* future topics/);
  assert.match(storefront, /Read the full refund policy\./);
  const checkbox = 'I verified that my court or supervising authority accepts this specific course and certificate. Acceptance is not guaranteed. If the authority that ordered the course rejects my certificate after I complete the course, I can request a refund of the full amount paid by uploading the rejection letter in my client portal within 30 days of receiving the rejection. Staff review the request. This does not waive my refund or legal rights.';
  assert.match(storeText('es', checkbox), /monto total pagado/);
  assert.doesNotMatch(storeText('es', checkbox), /precio del curso|su orden|usted/);
  assert.doesNotMatch(policyCopy.accessibility.en.paragraphs.join('\n'), /course price|money-back guarantee|court-approved|court-ready/i);
  assert.doesNotMatch(policyCopy.accessibility.es.paragraphs.join('\n'), /precio del curso/);
  assert.equal(storeText('es', 'State where your court order was issued'), 'Estado donde se emitió tu orden judicial');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/design/shared/Icons.jsx'), 'utf8'), /Official CourtOrdered/);
  assert.match(fs.readFileSync(path.join(root, 'src/design/shared/Icons.jsx'), 'utf8'), /CourtOrdered\.me certificate mark/);
  assert.match(fs.readFileSync(path.join(root, 'src/design/shared/Icons.jsx'), 'utf8'), /Marca de certificado de CourtOrdered\.me/);
  assert.match(policyCopy.terms.en.paragraphs.join('\n'), /\$1 per hour/);
  assert.match(policyCopy.terms.en.paragraphs.join('\n'), /10% discount/);
});

test('every fixed label in the student portal has a Spanish text', () => {
  const portal = fs.readFileSync(path.join(root, 'src/design/client/ClientPortal.jsx'), 'utf8');
  const labels = [...portal.replace(/label\(\w+ \? ('[^'\n]+') : ('[^'\n]+')\)/g, 'label($1) label($2)').matchAll(/\blabel\((['"])((?:\\.|(?!\1).)*)\1\)/g)].map(match => match[2].replace(/\\(.)/g, (_all, char) => char === 'n' ? '\n' : char));
  assert.ok(labels.length > 40, String(labels.length));
  assert.ok(labels.includes('Date you received the rejection'));
  assert.ok(labels.includes('Submit refund request'));
  assert.deepEqual([...new Set(labels.filter(text => storeText('es', text) === text))], []);
});

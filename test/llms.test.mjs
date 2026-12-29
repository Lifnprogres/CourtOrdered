import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDocument } from '../src/public-seo.mjs';
import { llmsLinkedPaths, renderLlmsFullTxt, renderLlmsTxt } from '../src/llms-txt.mjs';
import { sellableOverviewTopics } from '../src/topic-overviews.mjs';
import { storeText } from '../src/store-language.js';

const liveTopics = sellableOverviewTopics();

function liveCatalog() {
  return liveTopics.flatMap((topic, index) => ([
    { id: `live-${index}-4`, title: topic, titleEs: storeText('es', topic), hours: 4, category: topic, sellable: true, demo: false, priceCents: 400 },
    { id: `live-${index}-8`, title: topic, titleEs: storeText('es', topic), hours: 8, category: topic, sellable: true, demo: false, priceCents: 800 },
  ]));
}

const heldCatalog = [
  { id: 'course-parenting-education-4h', title: 'Parenting Education', category: 'Parenting Education', hours: 4, sellable: true, demo: false, priceCents: 400 },
  { id: 'course-coparenting-8h', title: 'Co-Parenting', category: 'Co-Parenting', hours: 8, sellable: true, demo: false, priceCents: 800 },
  { id: 'course-substance-education-4h', title: 'Substance Abuse Education', category: 'Substance Abuse Education', hours: 4, sellable: true, demo: false, priceCents: 400 },
  { id: 'course-dv-awareness-4h', title: 'Domestic Violence Awareness', category: 'Domestic Violence Awareness (Education Only)', hours: 4, sellable: true, demo: false, priceCents: 400 },
  { id: 'course-dui-awareness-8h', title: 'DUI/DWI Awareness', category: 'DUI/DWI Awareness (Education Only)', hours: 8, sellable: true, demo: false, priceCents: 800 },
  { id: 'course-alcohol-awareness-4h', title: 'Alcohol Awareness', category: 'Alcohol Awareness', hours: 4, sellable: true, demo: false, priceCents: 400 },
  { id: 'course-thc-awareness-4h', title: 'Marijuana & THC Awareness', category: 'Marijuana & THC Awareness', hours: 4, sellable: true, demo: false, priceCents: 400 },
  { id: 'course-vaping-tobacco-4h', title: 'Vaping & Tobacco Awareness', category: 'Vaping & Tobacco Awareness', hours: 4, sellable: true, demo: false, priceCents: 400 },
  { id: 'course-road-safety-4h', title: 'Road Safety & Responsible Driving', category: 'Road Safety & Responsible Driving', hours: 4, sellable: true, demo: false, priceCents: 400 },
];

const held = /parenting-education|co-parenting|substance-abuse-education|domestic-violence|dui-dwi-awareness|alcohol-awareness|marijuana-and-thc|vaping-and-tobacco|road-safety|educacion-para-padres|crianza-compartida/i;
const forbidden = /court-approved|accepted by all courts|guaranteed acceptance|money-back guarantee/i;

function markdownLinks(text) {
  return [...text.matchAll(/\]\((https:\/\/courtordered\.me[^)]+)\)/g)].map(match => match[1]);
}

test('llms.txt follows the markdown summary format and lists only live public pages', () => {
  const catalog = [...liveCatalog(), ...heldCatalog];
  const text = renderLlmsTxt(catalog);
  assert.match(text, /^# CourtOrdered\.me\n/);
  assert.match(text, /^> CourtOrdered\.me is a child company of Develup Consulting LLC/m);
  assert.match(text, /\$1 per hour/);
  assert.match(text, /100% veteran-owned/);
  assert.match(text, /employs people who have been through the legal system/);
  assert.match(text, /donates a portion of profits to legal defense for people in need/);
  assert.match(text, /uploading the rejection letter in the client portal/);
  assert.match(text, /never claims that a court, agency, or institution guarantees acceptance/);
  assert.match(text, /court, probation officer, or attorney/);
  assert.match(text, /https:\/\/courtordered\.me\/faq\//);
  assert.match(text, /https:\/\/courtordered\.me\/es\/preguntas-frecuentes\//);
  assert.match(text, /https:\/\/courtordered\.me\/guides\/how-to-confirm-court-acceptance\//);
  assert.match(text, /https:\/\/courtordered\.me\/courses\/anger-management\//);
  assert.match(text, /https:\/\/courtordered\.me\/es\/cursos\/manejo-de-la-ira\//);
  assert.doesNotMatch(text, held);
  assert.doesNotMatch(text, forbidden);
  assert.doesNotMatch(text, /\/api\/|forgot-password|reset-password/);

  const htmlPaths = llmsLinkedPaths(catalog);
  assert.equal(htmlPaths.includes('/courses/parenting-education/'), false);
  for (const path of htmlPaths) {
    const route = classifyDocument(path, catalog);
    assert.equal(route.status, 200, path);
  }
  for (const url of markdownLinks(text)) {
    if (url.endsWith('/llms-full.txt') || url.endsWith('/sitemap.xml')) continue;
    const path = url.replace('https://courtordered.me', '') || '/';
    assert.equal(classifyDocument(path, catalog).status, 200, url);
  }
});

test('llms-full.txt adds FAQ, refund, and course overviews without held courses', () => {
  const catalog = [...liveCatalog(), ...heldCatalog];
  const text = renderLlmsFullTxt(catalog);
  assert.match(text, /## Frequently asked questions/);
  assert.match(text, /## Preguntas frecuentes/);
  assert.match(text, /Will my court accept this certificate\?/);
  assert.match(text, /Court acceptance is not guaranteed/);
  assert.match(text, /This course covers practical skills for recognizing triggers/);
  assert.match(text, /https:\/\/courtordered\.me\/about\//);
  assert.match(text, /https:\/\/courtordered\.me\/es\/acerca-de\//);
  assert.doesNotMatch(text, held);
  assert.doesNotMatch(text, forbidden);
  for (const url of markdownLinks(text)) {
    if (url.endsWith('/llms-full.txt') || url.endsWith('/sitemap.xml')) continue;
    const path = url.replace('https://courtordered.me', '') || '/';
    assert.equal(classifyDocument(path, catalog).status, 200, url);
  }
});

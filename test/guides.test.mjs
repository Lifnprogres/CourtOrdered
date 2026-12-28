import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  guideCards,
  guideCopy,
  guideIds,
  guidePathForTopic,
  guidesIndexCopy,
  visibleGuideText,
} from '../src/guide-copy.mjs';
import { classifyDocument, injectDocument, jsonLdBlocks, pageMeta, renderSitemap, SITEMAP_LASTMOD } from '../src/public-seo.mjs';
import { pairFor, siblingUrl } from '../src/site-routes.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shell = '<!doctype html><html lang="en"><head><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';
const catalog = [
  { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 4, category: 'Anger Management', sellable: true, demo: false, priceCents: 400 },
  { id: 'anger-8', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 8, category: 'Anger Management', sellable: true, demo: false, priceCents: 800 },
  { id: 'theft-4', title: 'Theft & Shoplifting Awareness', titleEs: 'Concientización sobre el hurto', hours: 4, category: 'Theft & Shoplifting Awareness', sellable: true, demo: false, priceCents: 400 },
  { id: 'course-parenting-education-4h', title: 'Parenting Education', hours: 4, category: 'Parenting Education', sellable: true, demo: false, priceCents: 400 },
  { id: 'course-dui-awareness-8h', title: 'DUI/DWI Awareness', hours: 8, category: 'DUI/DWI Awareness (Education Only)', sellable: true, demo: false, priceCents: 800 },
];

const held = /parenting|co-parenting|crianza compartida|educaci[oó]n para padres|substance abuse|abuso de sustancias|domestic violence|violencia dom[eé]stica|\bDUI\b|\bDWI\b|alcohol awareness|marijuana|\bTHC\b|vaping|road safety|seguridad vial|responsible driving/i;
const forbidden = /court-approved|accepted by all courts|guaranteed acceptance|money-back guarantee|legal defense|defensa legal|hire a lawyer|contrata un abogado|the judge will|the DA will/i;

const guidePaths = [
  ['/guides/', 'guides', 'en'],
  ['/es/guias/', 'guides', 'es'],
  ['/guides/how-to-confirm-court-acceptance/', 'guide-confirm', 'en'],
  ['/es/guias/como-confirmar-aceptacion-del-tribunal/', 'guide-confirm', 'es'],
  ['/guides/online-anger-management-class-guide/', 'guide-anger', 'en'],
  ['/es/guias/clase-en-linea-de-manejo-de-la-ira/', 'guide-anger', 'es'],
  ['/guides/online-theft-shoplifting-class-guide/', 'guide-theft', 'en'],
  ['/es/guias/clase-en-linea-de-hurto-y-robo-en-tiendas/', 'guide-theft', 'es'],
];

function blocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
}

function rootHtml(html) {
  const match = html.match(/<div id="root">([\s\S]*?)<\/div>/);
  assert.ok(match, 'root html');
  return match[1];
}

function visibleText(html) {
  return rootHtml(html).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

test('guide routes prerender bilingual pages with Article and FAQPage JSON-LD', () => {
  const titles = new Set();
  for (const [pathname, id, locale] of guidePaths) {
    const route = classifyDocument(pathname, catalog);
    assert.equal(route.status, 200, pathname);
    assert.equal(route.id, id, pathname);
    assert.equal(route.locale, locale, pathname);
    assert.equal(route.canonicalPath, pathname, pathname);
    assert.deepEqual(route.pair, pairFor(id), pathname);
    const html = injectDocument(shell, route, catalog);
    const visible = visibleText(html);
    const meta = pageMeta(route);
    titles.add(meta.title);
    assert.match(html, new RegExp(`<html lang="${locale}"`));
    assert.match(html, /<link rel="canonical" href="https:\/\/courtordered\.me/);
    assert.match(html, /hreflang="en"/);
    assert.match(html, /hreflang="es"/);
    assert.match(html, /hreflang="x-default"/);
    assert.match(html, /property="og:image" content="https:\/\/courtordered\.me\/og-share\.png"/);
    assert.match(html, /<main id="main-content" tabindex="-1">/);
    assert.match(html, /href="#main-content"/);
    assert.equal((visible.match(/<h1[\s>]/g) || []).length, 1, pathname);
    assert.doesNotMatch(visible + JSON.stringify(blocks(html)) + meta.title + meta.description, held, pathname);
    assert.doesNotMatch(visible + meta.title + meta.description, forbidden, pathname);
    if (id === 'guides') {
      const copy = guidesIndexCopy(locale);
      assert.equal(meta.title, copy.title);
      assert.match(visible, new RegExp(copy.heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(visible, /\/courses\/anger-management\/|\/es\/cursos\/manejo-de-la-ira\//);
      assert.match(visible, /theft-and-shoplifting-awareness|concientizacion-sobre-el-hurto/);
      for (const card of guideCards(locale)) assert.match(visible, new RegExp(card.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      continue;
    }
    const copy = guideCopy(id, locale);
    const ld = blocks(html);
    const article = ld.find(block => block['@type'] === 'Article');
    const faq = ld.find(block => block['@type'] === 'FAQPage');
    assert.ok(article, pathname);
    assert.ok(faq, pathname);
    assert.equal(article.headline, copy.heading);
    assert.equal(article.description, copy.description);
    assert.equal(article.inLanguage, locale);
    assert.equal(article.image, 'https://courtordered.me/og-share.png');
    assert.match(visible, new RegExp(copy.heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(visible, new RegExp(copy.description.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(faq.mainEntity.length, copy.faqs.length);
    for (const [question, answer] of copy.faqs) {
      assert.equal(visible.includes(question), true, pathname + ' ' + question);
      assert.equal(visible.includes(answer), true, pathname + ' ' + answer);
    }
    assert.deepEqual(faq.mainEntity.map(item => [item.name, item.acceptedAnswer.text]), copy.faqs);
    assert.match(visible, /\$1/);
    assert.match(visible, locale === 'es' ? /aceptaci[oó]n/i : /Court acceptance varies/);
    assert.doesNotMatch(visibleGuideText(id, locale), held);
    assert.doesNotMatch(JSON.stringify(ld), held);
  }
  assert.equal(titles.size, guidePaths.length);
});

test('guides appear in the sitemap and held course routes stay 404', () => {
  const sitemap = renderSitemap(catalog);
  for (const [pathname] of guidePaths) {
    assert.match(sitemap, new RegExp(`https://courtordered\\.me${pathname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  }
  assert.match(sitemap, new RegExp(`<lastmod>${SITEMAP_LASTMOD}</lastmod>`));
  assert.equal((sitemap.match(/<lastmod>/g) || []).length, (sitemap.match(/<url>/g) || []).length);
  assert.doesNotMatch(sitemap, held);
  assert.doesNotMatch(sitemap, /parenting-education|dui-dwi-awareness|substance-abuse-education|co-parenting|alcohol-awareness|marijuana-and-thc|vaping-and-tobacco|road-safety/);
  for (const path of [
    '/courses/parenting-education/',
    '/courses/co-parenting/',
    '/courses/substance-abuse-education/',
    '/courses/domestic-violence-awareness-education-only/',
    '/courses/dui-dwi-awareness-education-only/',
    '/courses/alcohol-awareness/',
    '/courses/marijuana-and-thc-awareness/',
    '/courses/vaping-and-tobacco-awareness/',
    '/courses/road-safety-and-responsible-driving/',
  ]) {
    assert.equal(classifyDocument(path, catalog).status, 404, path);
  }
  assert.equal(siblingUrl('/guides/online-anger-management-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-manejo-de-la-ira/');
  assert.equal(siblingUrl('/es/guias/', '', '', 'en', catalog), '/guides/');
  assert.equal(guidePathForTopic('Anger Management', 'en'), '/guides/online-anger-management-class-guide/');
  assert.equal(guidePathForTopic('Theft & Shoplifting Awareness', 'es'), '/es/guias/clase-en-linea-de-hurto-y-robo-en-tiendas/');
  assert.equal(guidePathForTopic('Life Skills', 'en'), null);
});

test('anger and theft course pages link to the matching guides', () => {
  const anger = visibleText(injectDocument(shell, classifyDocument('/courses/anger-management/', catalog), catalog));
  const theft = visibleText(injectDocument(shell, classifyDocument('/courses/theft-and-shoplifting-awareness/', catalog), catalog));
  const angerEs = visibleText(injectDocument(shell, classifyDocument('/es/cursos/manejo-de-la-ira/', catalog), catalog));
  assert.match(anger, /href="\/guides\/online-anger-management-class-guide\/"/);
  assert.match(anger, /Before you enroll: read our guide/);
  assert.match(theft, /href="\/guides\/online-theft-shoplifting-class-guide\/"/);
  assert.match(angerEs, /href="\/es\/guias\/clase-en-linea-de-manejo-de-la-ira\/"/);
  assert.match(angerEs, /Antes de inscribirte: lee nuestra guía/);
  const home = injectDocument(shell, classifyDocument('/', catalog), catalog);
  assert.match(home, /href="\/guides\/"/);
  const storefront = fs.readFileSync(path.join(root, 'src/Storefront.jsx'), 'utf8');
  const footer = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  assert.match(storefront, /guidePathForTopic/);
  assert.match(footer, /\/guides\//);
  assert.match(footer, /\/es\/guias\//);
  assert.equal(guideIds.length, 3);
  const confirmLd = jsonLdBlocks(classifyDocument('/guides/how-to-confirm-court-acceptance/', catalog), catalog);
  assert.equal(confirmLd.some(block => block['@type'] === 'Article'), true);
  assert.equal(confirmLd.some(block => block['@type'] === 'FAQPage'), true);
});

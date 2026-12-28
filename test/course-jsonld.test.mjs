import assert from 'node:assert/strict';
import test from 'node:test';
import { courseFaqPairs } from '../src/course-faq.mjs';
import { classifyDocument, injectDocument, jsonLdBlocks, renderSitemap } from '../src/public-seo.mjs';
import { sellableTopics, slugify } from '../src/site-routes.mjs';
import { sellableOverviewTopics, topicOverview } from '../src/topic-overviews.mjs';
import { storeText } from '../src/store-language.js';

const shell = '<!doctype html><html lang="en"><head><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';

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
  { id: 'demo-life', title: 'Life Skills', category: 'Life Skills', hours: 1, sellable: true, demo: true, priceCents: 100 },
];

function jsonLdScripts(html) {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
}

function parsedJsonLd(html) {
  return jsonLdScripts(html).map(raw => JSON.parse(raw));
}

function rootHtml(html) {
  const match = html.match(/<div id="root">([\s\S]*?)<\/div>/);
  assert.ok(match, 'root html');
  return match[1];
}

test('all 20 live sellable course pages emit parseable Course and FAQPage JSON-LD', () => {
  assert.equal(liveTopics.length, 20);
  const catalog = liveCatalog();
  const topics = sellableTopics(catalog);
  assert.equal(topics.length, 20);
  for (const topic of topics) {
    for (const [locale, path] of [['en', `/courses/${topic.slug}/`], ['es', `/es/cursos/${topic.slugEs}/`]]) {
      const route = classifyDocument(path, catalog);
      assert.equal(route.status, 200, path);
      const html = injectDocument(shell, route, catalog);
      const rawBlocks = jsonLdScripts(html);
      assert.ok(rawBlocks.length >= 2, path);
      for (const raw of rawBlocks) {
        assert.equal(raw.includes('</script>'), false, path);
        assert.equal(raw.includes('<'), false, path);
        JSON.parse(raw);
      }
      const blocks = parsedJsonLd(html);
      const course = blocks.find(block => block['@type'] === 'Course');
      const faq = blocks.find(block => block['@type'] === 'FAQPage');
      assert.ok(course, path);
      assert.ok(faq, path);
      assert.equal(course.name, locale === 'es' ? topic.labelEs : topic.labelEn);
      assert.equal(course.description, topicOverview(topic.name, locale));
      assert.deepEqual(course.provider, { '@type': 'Organization', name: 'CourtOrdered.me', url: 'https://courtordered.me/' });
      assert.deepEqual(course.inLanguage, ['en', 'es']);
      const instances = Array.isArray(course.hasCourseInstance) ? course.hasCourseInstance : [course.hasCourseInstance];
      assert.deepEqual(instances.map(item => item.courseWorkload), ['PT4H', 'PT8H']);
      assert.equal(instances.every(item => item['@type'] === 'CourseInstance' && item.courseMode === 'online'), true);
      assert.equal(course.offers['@type'], 'AggregateOffer');
      assert.equal(course.offers.priceCurrency, 'USD');
      assert.equal(course.offers.lowPrice, '4.00');
      assert.equal(course.offers.highPrice, '8.00');
      const visible = rootHtml(html);
      const pairs = courseFaqPairs(topic, locale);
      assert.equal(faq.mainEntity.length, 4);
      assert.deepEqual(faq.mainEntity.map(item => [item.name, item.acceptedAnswer.text]), pairs);
      for (const [question, answer] of pairs) {
        assert.equal(visible.includes(question), true, path + ' ' + question);
        assert.equal(visible.includes(answer), true, path + ' ' + answer);
      }
      assert.match(visible, /recognizing triggers|practical|self-paced|propio ritmo|habilidades|curso/i);
      assert.match(visible, locale === 'es' ? /Selecciona exactamente la cantidad de horas/ : /Select the exact number of hours/);
      assert.doesNotMatch(visible + JSON.stringify(blocks), /legal defense|defensa legal|guaranteed acceptance|accepted by all courts/i);
      assert.doesNotMatch(JSON.stringify(faq), /guaranteed court acceptance|aceptación garantizada/i);
    }
  }
});

test('held, regulated, demo-only, and unknown course URLs stay 404 without Course JSON-LD', () => {
  const catalog = [...liveCatalog(), ...heldCatalog];
  const heldPaths = [
    '/courses/parenting-education/',
    '/courses/co-parenting/',
    '/courses/substance-abuse-education/',
    '/courses/domestic-violence-awareness-education-only/',
    '/courses/dui-dwi-awareness-education-only/',
    '/courses/alcohol-awareness/',
    '/courses/marijuana-and-thc-awareness/',
    '/courses/vaping-and-tobacco-awareness/',
    '/courses/road-safety-and-responsible-driving/',
    '/es/cursos/educacion-para-padres/',
    '/es/cursos/crianza-compartida/',
  ];
  for (const path of heldPaths) {
    const route = classifyDocument(path, catalog);
    assert.equal(route.status, 404, path);
    const html = injectDocument(shell, route, catalog);
    assert.match(html, /noindex/);
    assert.equal(parsedJsonLd(html).some(block => block['@type'] === 'Course' || block['@type'] === 'FAQPage'), false, path);
  }
  const sitemap = renderSitemap(catalog);
  assert.doesNotMatch(sitemap, /parenting-education|co-parenting|substance-abuse-education|domestic-violence|dui-dwi-awareness|alcohol-awareness|marijuana-and-thc|vaping-and-tobacco|road-safety/);
  assert.equal(classifyDocument('/courses/life-skills/', heldCatalog).status, 404);
});

test('JSON-LD escapes script-closing payloads on sellable topic pages', () => {
  const payload = 'Life Skills</script><script>alert(1)</script>';
  const catalog = [{
    id: 'xss-4',
    title: payload,
    titleEs: payload,
    category: payload,
    hours: 4,
    sellable: true,
    demo: false,
    priceCents: 400,
  }];
  const slug = slugify(payload);
  const route = classifyDocument('/courses/' + slug + '/', catalog);
  assert.equal(route.status, 200);
  const html = injectDocument(shell, route, catalog);
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  const rawBlocks = jsonLdScripts(html);
  assert.ok(rawBlocks.length > 0);
  for (const raw of rawBlocks) {
    assert.equal(raw.includes('</script>'), false);
    assert.equal(raw.includes('<'), false);
    const parsed = JSON.parse(raw);
    if (parsed['@type'] === 'Course') {
      assert.equal(parsed.name.includes('</script>'), true);
      assert.equal(parsed.name.includes('<script>alert(1)</script>'), true);
    }
  }
  const blocks = jsonLdBlocks(route, catalog);
  assert.equal(blocks.some(block => block['@type'] === 'Course'), true);
  assert.equal(blocks.some(block => block['@type'] === 'FAQPage'), true);
});

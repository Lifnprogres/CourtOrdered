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
import { sellableOverviewTopics } from '../src/topic-overviews.mjs';

const root = path.resolve(import.meta.dirname, '..');
const shell = '<!doctype html><html lang="en"><head><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';
const catalog = [
  { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 4, category: 'Anger Management', sellable: true, demo: false, priceCents: 400 },
  { id: 'anger-8', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 8, category: 'Anger Management', sellable: true, demo: false, priceCents: 800 },
  { id: 'theft-4', title: 'Theft & Shoplifting Awareness', titleEs: 'Concientización sobre el hurto', hours: 4, category: 'Theft & Shoplifting Awareness', sellable: true, demo: false, priceCents: 400 },
  { id: 'conflict-4', title: 'Conflict Resolution', titleEs: 'Resolución de conflictos', hours: 4, category: 'Conflict Resolution', sellable: true, demo: false, priceCents: 400 },
  { id: 'impulse-4', title: 'Impulse Control', titleEs: 'Control de impulsos', hours: 4, category: 'Impulse Control', sellable: true, demo: false, priceCents: 400 },
  { id: 'victim-4', title: 'Victim Impact Awareness', titleEs: 'Concientización sobre el impacto en las víctimas', hours: 4, category: 'Victim Impact Awareness', sellable: true, demo: false, priceCents: 400 },
  { id: 'life-4', title: 'Life Skills', titleEs: 'Habilidades para la vida', hours: 4, category: 'Life Skills', sellable: true, demo: false, priceCents: 400 },
  { id: 'stress-4', title: 'Stress Management', titleEs: 'Manejo del estrés', hours: 4, category: 'Stress Management', sellable: true, demo: false, priceCents: 400 },
  { id: 'communication-4', title: 'Effective Communication', titleEs: 'Comunicación eficaz', hours: 4, category: 'Effective Communication', sellable: true, demo: false, priceCents: 400 },
  { id: 'cognitive-4', title: 'Cognitive Thinking & Decision Making', titleEs: 'Pensamiento y toma de decisiones', hours: 4, category: 'Cognitive Thinking & Decision Making', sellable: true, demo: false, priceCents: 400 },
  { id: 'emotional-4', title: 'Emotional Regulation', titleEs: 'Regulación emocional', hours: 4, category: 'Emotional Regulation', sellable: true, demo: false, priceCents: 400 },
  { id: 'accountability-4', title: 'Accountability & Responsible Choices', titleEs: 'Responsabilidad personal y decisiones responsables', hours: 4, category: 'Accountability & Responsible Choices', sellable: true, demo: false, priceCents: 400 },
  { id: 'bullying-4', title: 'Bullying & Cyberbullying Prevention', titleEs: 'Prevención del acoso y ciberacoso', hours: 4, category: 'Bullying & Cyberbullying Prevention', sellable: true, demo: false, priceCents: 400 },
  { id: 'vandalism-4', title: 'Vandalism & Property Responsibility', titleEs: 'Vandalismo y cuidado de la propiedad', hours: 4, category: 'Vandalism & Property Responsibility', sellable: true, demo: false, priceCents: 400 },
  { id: 'gambling-4', title: 'Gambling Awareness', titleEs: 'Concientización sobre los juegos de azar', hours: 4, category: 'Gambling Awareness', sellable: true, demo: false, priceCents: 400 },
  { id: 'social-media-4', title: 'Social Media & Digital Responsibility', titleEs: 'Redes sociales y responsabilidad digital', hours: 4, category: 'Social Media & Digital Responsibility', sellable: true, demo: false, priceCents: 400 },
  { id: 'truancy-4', title: 'Truancy & School Attendance', titleEs: 'Ausentismo y asistencia escolar', hours: 4, category: 'Truancy & School Attendance', sellable: true, demo: false, priceCents: 400 },
  { id: 'child-abuse-4', title: 'Child Abuse Prevention & Awareness', titleEs: 'Prevención y concientización sobre el maltrato infantil', hours: 4, category: 'Child Abuse Prevention & Awareness', sellable: true, demo: false, priceCents: 400 },
  { id: 'ebike-4', title: 'E-Bike & E-Scooter Safety', titleEs: 'Seguridad en bicicletas y patinetes eléctricos', hours: 4, category: 'E-Bike & E-Scooter Safety', sellable: true, demo: false, priceCents: 400 },
  { id: 'financial-4', title: 'Financial Responsibility', titleEs: 'Responsabilidad financiera', hours: 4, category: 'Financial Responsibility', sellable: true, demo: false, priceCents: 400 },
  { id: 'relationships-4', title: 'Healthy Relationships & Boundaries', titleEs: 'Relaciones saludables y límites', hours: 4, category: 'Healthy Relationships & Boundaries', sellable: true, demo: false, priceCents: 400 },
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
  ['/guides/online-conflict-resolution-class-guide/', 'guide-conflict', 'en'],
  ['/es/guias/clase-en-linea-de-resolucion-de-conflictos/', 'guide-conflict', 'es'],
  ['/guides/online-impulse-control-class-guide/', 'guide-impulse', 'en'],
  ['/es/guias/clase-en-linea-de-control-de-impulsos/', 'guide-impulse', 'es'],
  ['/guides/online-victim-impact-awareness-class-guide/', 'guide-victim', 'en'],
  ['/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas/', 'guide-victim', 'es'],
  ['/guides/online-life-skills-class-guide/', 'guide-life', 'en'],
  ['/es/guias/clase-en-linea-de-habilidades-para-la-vida/', 'guide-life', 'es'],
  ['/guides/online-stress-management-class-guide/', 'guide-stress', 'en'],
  ['/es/guias/clase-en-linea-de-manejo-del-estres/', 'guide-stress', 'es'],
  ['/guides/online-effective-communication-class-guide/', 'guide-communication', 'en'],
  ['/es/guias/clase-en-linea-de-comunicacion-eficaz/', 'guide-communication', 'es'],
  ['/guides/online-cognitive-thinking-class-guide/', 'guide-cognitive', 'en'],
  ['/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/', 'guide-cognitive', 'es'],
  ['/guides/online-emotional-regulation-class-guide/', 'guide-emotional', 'en'],
  ['/es/guias/clase-en-linea-de-regulacion-emocional/', 'guide-emotional', 'es'],
  ['/guides/online-accountability-class-guide/', 'guide-accountability', 'en'],
  ['/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/', 'guide-accountability', 'es'],
  ['/guides/online-bullying-cyberbullying-class-guide/', 'guide-bullying', 'en'],
  ['/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/', 'guide-bullying', 'es'],
  ['/guides/online-vandalism-class-guide/', 'guide-vandalism', 'en'],
  ['/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/', 'guide-vandalism', 'es'],
  ['/guides/online-gambling-awareness-class-guide/', 'guide-gambling', 'en'],
  ['/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/', 'guide-gambling', 'es'],
  ['/guides/online-social-media-digital-responsibility-class-guide/', 'guide-social-media', 'en'],
  ['/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/', 'guide-social-media', 'es'],
  ['/guides/online-truancy-school-attendance-class-guide/', 'guide-truancy', 'en'],
  ['/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/', 'guide-truancy', 'es'],
  ['/guides/online-child-abuse-prevention-class-guide/', 'guide-child-abuse', 'en'],
  ['/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/', 'guide-child-abuse', 'es'],
  ['/guides/online-e-bike-e-scooter-safety-class-guide/', 'guide-ebike', 'en'],
  ['/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/', 'guide-ebike', 'es'],
  ['/guides/online-financial-responsibility-class-guide/', 'guide-financial', 'en'],
  ['/es/guias/clase-en-linea-de-responsabilidad-financiera/', 'guide-financial', 'es'],
  ['/guides/online-healthy-relationships-boundaries-class-guide/', 'guide-relationships', 'en'],
  ['/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/', 'guide-relationships', 'es'],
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
    assert.ok(html.includes(`property="og:image" content="https://courtordered.me/${locale === 'es' ? 'og-share-es' : 'og-share'}.png"`), pathname);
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
      assert.match(visible, /conflict-resolution|resolucion-de-conflictos/);
      assert.match(visible, /impulse-control|control-de-impulsos/);
      assert.match(visible, /victim-impact-awareness|concientizacion-sobre-el-impacto-en-las-victimas/);
      assert.match(visible, /life-skills|habilidades-para-la-vida/);
      assert.match(visible, /stress-management|manejo-del-estres/);
      assert.match(visible, /effective-communication|comunicacion-eficaz/);
      assert.match(visible, /cognitive-thinking-and-decision-making|pensamiento-y-toma-de-decisiones/);
      assert.match(visible, /emotional-regulation|regulacion-emocional/);
      assert.match(visible, /accountability-and-responsible-choices|responsabilidad-personal-y-decisiones-responsables/);
      assert.match(visible, /bullying-and-cyberbullying-prevention|prevencion-del-acoso-y-ciberacoso/);
      assert.match(visible, /vandalism-and-property-responsibility|vandalismo-y-cuidado-de-la-propiedad/);
      assert.match(visible, /gambling-awareness|concientizacion-sobre-los-juegos-de-azar/);
      assert.match(visible, /social-media-and-digital-responsibility|redes-sociales-y-responsabilidad-digital/);
      assert.match(visible, /truancy-and-school-attendance|ausentismo-y-asistencia-escolar/);
      assert.match(visible, /child-abuse-prevention-and-awareness|prevencion-y-concientizacion-sobre-el-maltrato-infantil/);
      assert.match(visible, /e-bike-and-e-scooter-safety|seguridad-en-bicicletas-y-patinetes-electricos/);
      assert.match(visible, /financial-responsibility|responsabilidad-financiera/);
      assert.match(visible, /healthy-relationships-and-boundaries|relaciones-saludables-y-limites/);
      for (const card of guideCards(locale)) assert.match(visible, new RegExp(card.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      continue;
    }
    const copy = guideCopy(id, locale);
    const ld = blocks(html);
    const article = ld.find(block => block['@type'] === 'Article');
    const faq = ld.find(block => block['@type'] === 'FAQPage');
    const crumbs = ld.find(block => block['@type'] === 'BreadcrumbList');
    assert.ok(article, pathname);
    assert.ok(faq, pathname);
    assert.ok(crumbs, pathname);
    assert.equal(article.headline, copy.heading);
    assert.equal(article.description, copy.description);
    assert.equal(article.inLanguage, locale);
    assert.equal(article.image, `https://courtordered.me/${locale === 'es' ? 'og-share-es' : 'og-share'}.png`);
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
    if (['guide-child-abuse', 'guide-ebike', 'guide-financial', 'guide-relationships'].includes(id)) {
      assert.ok(copy.description.length >= 140 && copy.description.length <= 158, pathname + ' description length ' + copy.description.length);
    }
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
  assert.equal(siblingUrl('/guides/online-conflict-resolution-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-resolucion-de-conflictos/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-control-de-impulsos/', '', '', 'en', catalog), '/guides/online-impulse-control-class-guide/');
  assert.equal(siblingUrl('/guides/online-life-skills-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-habilidades-para-la-vida/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-manejo-del-estres/', '', '', 'en', catalog), '/guides/online-stress-management-class-guide/');
  assert.equal(siblingUrl('/guides/online-effective-communication-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-comunicacion-eficaz/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/', '', '', 'en', catalog), '/guides/online-cognitive-thinking-class-guide/');
  assert.equal(siblingUrl('/guides/online-emotional-regulation-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-regulacion-emocional/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/', '', '', 'en', catalog), '/guides/online-accountability-class-guide/');
  assert.equal(siblingUrl('/guides/online-bullying-cyberbullying-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/', '', '', 'en', catalog), '/guides/online-vandalism-class-guide/');
  assert.equal(siblingUrl('/guides/online-gambling-awareness-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/', '', '', 'en', catalog), '/guides/online-social-media-digital-responsibility-class-guide/');
  assert.equal(siblingUrl('/guides/online-truancy-school-attendance-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/');
  assert.equal(siblingUrl('/guides/online-child-abuse-prevention-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/', '', '', 'en', catalog), '/guides/online-e-bike-e-scooter-safety-class-guide/');
  assert.equal(siblingUrl('/guides/online-financial-responsibility-class-guide/', '', '', 'es', catalog), '/es/guias/clase-en-linea-de-responsabilidad-financiera/');
  assert.equal(siblingUrl('/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/', '', '', 'en', catalog), '/guides/online-healthy-relationships-boundaries-class-guide/');
  assert.equal(siblingUrl('/es/guias/', '', '', 'en', catalog), '/guides/');
  assert.equal(guidePathForTopic('Anger Management', 'en'), '/guides/online-anger-management-class-guide/');
  assert.equal(guidePathForTopic('Theft & Shoplifting Awareness', 'es'), '/es/guias/clase-en-linea-de-hurto-y-robo-en-tiendas/');
  assert.equal(guidePathForTopic('Conflict Resolution', 'en'), '/guides/online-conflict-resolution-class-guide/');
  assert.equal(guidePathForTopic('Impulse Control', 'es'), '/es/guias/clase-en-linea-de-control-de-impulsos/');
  assert.equal(guidePathForTopic('Victim Impact Awareness', 'en'), '/guides/online-victim-impact-awareness-class-guide/');
  assert.equal(guidePathForTopic('Life Skills', 'en'), '/guides/online-life-skills-class-guide/');
  assert.equal(guidePathForTopic('Stress Management', 'es'), '/es/guias/clase-en-linea-de-manejo-del-estres/');
  assert.equal(guidePathForTopic('Effective Communication', 'en'), '/guides/online-effective-communication-class-guide/');
  assert.equal(guidePathForTopic('Cognitive Thinking & Decision Making', 'es'), '/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/');
  assert.equal(guidePathForTopic('Emotional Regulation', 'en'), '/guides/online-emotional-regulation-class-guide/');
  assert.equal(guidePathForTopic('Accountability & Responsible Choices', 'es'), '/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/');
  assert.equal(guidePathForTopic('Bullying & Cyberbullying Prevention', 'en'), '/guides/online-bullying-cyberbullying-class-guide/');
  assert.equal(guidePathForTopic('Vandalism & Property Responsibility', 'es'), '/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/');
  assert.equal(guidePathForTopic('Gambling Awareness', 'en'), '/guides/online-gambling-awareness-class-guide/');
  assert.equal(guidePathForTopic('Social Media & Digital Responsibility', 'es'), '/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/');
  assert.equal(guidePathForTopic('Truancy & School Attendance', 'en'), '/guides/online-truancy-school-attendance-class-guide/');
  assert.equal(guidePathForTopic('Child Abuse Prevention & Awareness', 'en'), '/guides/online-child-abuse-prevention-class-guide/');
  assert.equal(guidePathForTopic('E-Bike & E-Scooter Safety', 'es'), '/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/');
  assert.equal(guidePathForTopic('Financial Responsibility', 'en'), '/guides/online-financial-responsibility-class-guide/');
  assert.equal(guidePathForTopic('Healthy Relationships & Boundaries', 'es'), '/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/');
  const liveCatalog = sellableOverviewTopics().flatMap((topic, index) => ([
    { id: `live-${index}-4`, title: topic, hours: 4, category: topic, sellable: true, demo: false, priceCents: 400 },
  ]));
  const liveSitemap = renderSitemap(liveCatalog);
  assert.equal((liveSitemap.match(/<url>/g) || []).length, 102);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-conflict-resolution-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-resolucion-de-conflictos\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-impulse-control-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-control-de-impulsos\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-victim-impact-awareness-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-life-skills-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-habilidades-para-la-vida\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-stress-management-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-manejo-del-estres\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-effective-communication-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-comunicacion-eficaz\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-cognitive-thinking-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-pensamiento-y-toma-de-decisiones\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-emotional-regulation-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-regulacion-emocional\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-accountability-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-bullying-cyberbullying-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-vandalism-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-gambling-awareness-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-social-media-digital-responsibility-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-redes-sociales-y-responsabilidad-digital\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-truancy-school-attendance-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-ausentismo-y-asistencia-escolar\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-child-abuse-prevention-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-e-bike-e-scooter-safety-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-financial-responsibility-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-responsabilidad-financiera\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/guides\/online-healthy-relationships-boundaries-class-guide\//);
  assert.match(liveSitemap, /https:\/\/courtordered\.me\/es\/guias\/clase-en-linea-de-relaciones-saludables-y-limites\//);
  assert.match(liveSitemap, /hreflang="en"/);
  assert.match(liveSitemap, /hreflang="es"/);
  assert.match(liveSitemap, /hreflang="x-default"/);
});

test('guide-backed course pages link to the matching guides', () => {
  const pages = [
    ['/courses/anger-management/', '/guides/online-anger-management-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/manejo-de-la-ira/', '/es/guias/clase-en-linea-de-manejo-de-la-ira/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/theft-and-shoplifting-awareness/', '/guides/online-theft-shoplifting-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/concientizacion-sobre-el-hurto/', '/es/guias/clase-en-linea-de-hurto-y-robo-en-tiendas/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/conflict-resolution/', '/guides/online-conflict-resolution-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/resolucion-de-conflictos/', '/es/guias/clase-en-linea-de-resolucion-de-conflictos/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/impulse-control/', '/guides/online-impulse-control-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/control-de-impulsos/', '/es/guias/clase-en-linea-de-control-de-impulsos/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/victim-impact-awareness/', '/guides/online-victim-impact-awareness-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/concientizacion-sobre-el-impacto-en-las-victimas/', '/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/life-skills/', '/guides/online-life-skills-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/habilidades-para-la-vida/', '/es/guias/clase-en-linea-de-habilidades-para-la-vida/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/stress-management/', '/guides/online-stress-management-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/manejo-del-estres/', '/es/guias/clase-en-linea-de-manejo-del-estres/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/effective-communication/', '/guides/online-effective-communication-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/comunicacion-eficaz/', '/es/guias/clase-en-linea-de-comunicacion-eficaz/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/cognitive-thinking-and-decision-making/', '/guides/online-cognitive-thinking-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/pensamiento-y-toma-de-decisiones/', '/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/emotional-regulation/', '/guides/online-emotional-regulation-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/regulacion-emocional/', '/es/guias/clase-en-linea-de-regulacion-emocional/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/accountability-and-responsible-choices/', '/guides/online-accountability-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/responsabilidad-personal-y-decisiones-responsables/', '/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/bullying-and-cyberbullying-prevention/', '/guides/online-bullying-cyberbullying-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/prevencion-del-acoso-y-ciberacoso/', '/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/vandalism-and-property-responsibility/', '/guides/online-vandalism-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/vandalismo-y-cuidado-de-la-propiedad/', '/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/gambling-awareness/', '/guides/online-gambling-awareness-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/concientizacion-sobre-los-juegos-de-azar/', '/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/social-media-and-digital-responsibility/', '/guides/online-social-media-digital-responsibility-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/redes-sociales-y-responsabilidad-digital/', '/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/truancy-and-school-attendance/', '/guides/online-truancy-school-attendance-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/ausentismo-y-asistencia-escolar/', '/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/child-abuse-prevention-and-awareness/', '/guides/online-child-abuse-prevention-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/prevencion-y-concientizacion-sobre-el-maltrato-infantil/', '/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/e-bike-and-e-scooter-safety/', '/guides/online-e-bike-e-scooter-safety-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/seguridad-en-bicicletas-y-patinetes-electricos/', '/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/financial-responsibility/', '/guides/online-financial-responsibility-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/responsabilidad-financiera/', '/es/guias/clase-en-linea-de-responsabilidad-financiera/', 'Antes de inscribirte: lee nuestra guía'],
    ['/courses/healthy-relationships-and-boundaries/', '/guides/online-healthy-relationships-boundaries-class-guide/', 'Before you enroll: read our guide'],
    ['/es/cursos/relaciones-saludables-y-limites/', '/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/', 'Antes de inscribirte: lee nuestra guía'],
  ];
  for (const [coursePath, guidePath, label] of pages) {
    const html = visibleText(injectDocument(shell, classifyDocument(coursePath, catalog), catalog));
    assert.match(html, new RegExp(`href="${guidePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`), coursePath);
    assert.match(html, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), coursePath);
  }
  const home = injectDocument(shell, classifyDocument('/', catalog), catalog);
  assert.match(home, /href="\/guides\/"/);
  const storefront = fs.readFileSync(path.join(root, 'src/Storefront.jsx'), 'utf8');
  const footer = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  assert.match(storefront, /guidePathForTopic/);
  assert.match(footer, /\/guides\//);
  assert.match(footer, /\/es\/guias\//);
  assert.match(footer, /guide-conflict/);
  assert.match(footer, /guide-impulse/);
  assert.match(footer, /guide-victim/);
  assert.match(footer, /guide-life/);
  assert.match(footer, /guide-stress/);
  assert.match(footer, /guide-communication/);
  assert.match(footer, /guide-cognitive/);
  assert.match(footer, /guide-emotional/);
  assert.match(footer, /guide-accountability/);
  assert.match(footer, /guide-bullying/);
  assert.match(footer, /guide-vandalism/);
  assert.match(footer, /guide-gambling/);
  assert.match(footer, /guide-social-media/);
  assert.match(footer, /guide-truancy/);
  assert.match(footer, /guide-child-abuse/);
  assert.match(footer, /guide-ebike/);
  assert.match(footer, /guide-financial/);
  assert.match(footer, /guide-relationships/);
  assert.equal(guideIds.length, 21);
  const confirmLd = jsonLdBlocks(classifyDocument('/guides/how-to-confirm-court-acceptance/', catalog), catalog);
  assert.equal(confirmLd.some(block => block['@type'] === 'Article'), true);
  assert.equal(confirmLd.some(block => block['@type'] === 'FAQPage'), true);
  assert.equal(confirmLd.some(block => block['@type'] === 'BreadcrumbList'), true);
});

test('the cognitive thinking guide only uses lengths that class is sold in (8 hours and up)', () => {
  for (const locale of ['en', 'es']) {
    const copy = guideCopy('guide-cognitive', locale);
    const text = [copy.hoursBody, ...copy.faqs.flat()].join(' ');
    assert.doesNotMatch(text, /\b4 (hours|horas)\b/);
    assert.match(text, /8 (hours|horas) = \$8/);
  }
});

test('guide and course titles fit in search results and stay unique', () => {
  const seen = new Set();
  for (const match of renderSitemap(catalog).matchAll(/<loc>(.*?)<\/loc>/g)) {
    const { pathname } = new URL(match[1]);
    const route = classifyDocument(pathname, catalog);
    const { title } = pageMeta(route);
    assert.ok(!seen.has(title), title);
    seen.add(title);
    if (route.id.startsWith('guide')) assert.ok(title.length <= 65, title);
    if (route.id !== 'topic') continue;
    // Two Spanish course names are too long for the limit. The name itself must still fit.
    const name = route.locale === 'es' ? route.topic.labelEs : route.topic.labelEn;
    const end = title.toLowerCase().indexOf(name.toLowerCase()) + name.length;
    assert.ok(end >= name.length && end <= 65, title);
    if (route.locale === 'es') assert.match(title, /^Curso de [a-záéíóúñ]/);
  }
  assert.ok(seen.size > 80);
});

test('search descriptions fit, stay unique, and keep the acceptance warning', () => {
  const seen = new Set();
  // The refund policy description states the refund terms, so it is not shortened here.
  const longOnPurpose = ['refunds'];
  for (const match of renderSitemap(catalog).matchAll(/<loc>(.*?)<\/loc>/g)) {
    const { pathname } = new URL(match[1]);
    const route = classifyDocument(pathname, catalog);
    const { description } = pageMeta(route);
    assert.ok(!seen.has(description), description);
    seen.add(description);
    assert.match(description, /acceptance (varies|is not guaranteed)|aceptación (varía|del tribunal no está garantizada)/i, pathname);
    if (!longOnPurpose.includes(route.id)) assert.ok(description.length <= 160, `${pathname} ${description.length}`);
  }
  assert.ok(seen.size > 80);
});

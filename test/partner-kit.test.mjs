import assert from 'node:assert/strict';
import test from 'node:test';
import { partnerCopy, partnerRow, sampleCertificate } from '../src/partner-copy.mjs';
import { classifyDocument, injectDocument, renderSitemap } from '../src/public-seo.mjs';
import { sellableTopics } from '../src/site-routes.mjs';

const shell = '<!doctype html><html lang="en"><head><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';
const course = (id, hours, extra = {}) => ({ id, title: 'Anger Management', hours, category: 'Anger Management', sellable: true, demo: false, priceCents: hours * 100, ...extra });
const catalog = [course('a4', 4), course('a8', 8), course('a52', 52, { sellable: false })];
const page = path => injectDocument(shell, classifyDocument(path, catalog), catalog);

test('the partner kit lists only courses on sale, with their real lengths and prices', () => {
  assert.deepEqual(partnerRow(sellableTopics(catalog)[0], 'en'), { name: 'Anger Management', href: '/courses/anger-management/', hours: '4, 8', price: '$4\u2013$8' });
  for (const path of ['/partners/', '/es/aliados/']) {
    const html = page(path);
    assert.match(html, /<td>4, 8<\/td><td>\$4\u2013\$8<\/td>/);
    assert.doesNotMatch(html, /<td>[^<]*52/);
  }
});

test('the partner kit is served in both languages and says acceptance is not guaranteed', () => {
  const sitemap = renderSitemap(catalog);
  for (const [path, locale, words] of [['/partners/', 'en', /Court acceptance is not guaranteed/], ['/es/aliados/', 'es', /La aceptación del tribunal no está garantizada/]]) {
    const route = classifyDocument(path, catalog);
    assert.equal(route.status, 200);
    assert.equal(route.locale, locale);
    assert.match(page(path), words);
    assert.ok(sitemap.includes(`https://courtordered.me${path}`));
  }
  assert.deepEqual(Object.keys(partnerCopy.en), Object.keys(partnerCopy.es));
  for (const key of ['steps', 'certificateFacts', 'know', 'columns']) assert.equal(partnerCopy.en[key].length, partnerCopy.es[key].length);
});

test('the example certificate cannot pass for a real one', () => {
  assert.equal(sampleCertificate.demo, true);
  assert.equal(sampleCertificate.id, 'SAMPLE-ONLY');
  assert.match(page('/partners/'), /This example is fictional/);
  assert.match(page('/es/aliados/'), /Este ejemplo es ficticio/);
});

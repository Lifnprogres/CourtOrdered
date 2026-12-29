import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyDocument, injectDocument, jsonLdBlocks, renderSitemap } from '../src/public-seo.mjs';

const shell = '<!doctype html><html lang="en"><head><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';
const catalog = [
  { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira', hours: 4, category: 'Anger Management', sellable: true, demo: false, priceCents: 400 },
];
const languageLink = (pathname, options) => {
  const route = classifyDocument(pathname, catalog, options);
  const html = injectDocument(shell, route, catalog);
  return html.match(/<a href="([^"]*)" lang="(en|es)"[^>]*>(?:English|Español)<\/a>/);
};

test('the served language link opens the same page in the other language', () => {
  const paths = [...renderSitemap(catalog).matchAll(/<loc>(.*?)<\/loc>/g)].map(match => new URL(match[1]).pathname);
  assert.ok(paths.includes('/courses/anger-management/'));
  assert.ok(paths.includes('/es/guias/clase-en-linea-de-manejo-de-la-ira/'));
  for (const pathname of paths) {
    const route = classifyDocument(pathname, catalog);
    if (!route.pair) continue;
    const target = route.locale === 'es' ? 'en' : 'es';
    const link = languageLink(pathname);
    assert.ok(link, pathname);
    assert.equal(link[1], route.pair[target], pathname);
    assert.equal(link[2], target, pathname);
    const back = languageLink(link[1]);
    assert.equal(back[1], pathname, `${pathname} round trip`);
  }
});

test('the certificate lookup links to itself in the other language', () => {
  assert.equal(languageLink('/verify/')[1], '/es/verificar/');
  assert.equal(languageLink('/es/verificar/')[1], '/verify/');
  assert.match(JSON.stringify(jsonLdBlocks(classifyDocument('/es/verificar/', catalog), catalog)), /Verificar un certificado/);
});

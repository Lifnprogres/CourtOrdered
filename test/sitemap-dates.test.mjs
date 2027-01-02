import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSitemap, SITEMAP_LASTMOD } from '../src/public-seo.mjs';

const catalog = [{ id: 'anger-4', name: 'Anger Management 4 Hours', category: 'Anger Management', hours: 4, price: 4, sellable: true }];

test('the sitemap gives each page the date its content last changed', () => {
  const xml = renderSitemap(catalog);
  const dates = Object.fromEntries([...xml.matchAll(/<loc>https:\/\/courtordered\.me([^<]*)<\/loc>\s*<lastmod>([^<]*)<\/lastmod>/g)].map(match => [match[1], match[2]]));
  assert.equal(Object.keys(dates).length, (xml.match(/<url>/g) || []).length);
  for (const date of Object.values(dates)) {
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), date);
    assert.ok(date >= SITEMAP_LASTMOD);
  }
  assert.equal(dates['/refunds/'], '2026-12-30');
  assert.equal(dates['/es/reembolsos/'], '2026-12-30');
  assert.equal(dates['/courses/anger-management/'], '2026-12-30');
  assert.equal(dates['/es/cursos/manejo-de-la-ira/'], '2026-12-30');
  assert.equal(dates['/es/accesibilidad/'], '2026-12-31');
  assert.equal(dates['/courses/'], SITEMAP_LASTMOD);
  assert.equal(dates['/privacy/'], '2027-01-02');
  assert.equal(dates['/es/privacidad/'], '2027-01-02');
});

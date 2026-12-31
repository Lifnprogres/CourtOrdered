import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { policyCopy } from '../src/policy-copy.mjs';
import { classifyDocument, injectDocument } from '../src/public-seo.mjs';
import { statusModel } from '../src/status-pages.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const catalog = JSON.parse(read('src/catalog.json'));
const shell = '<!doctype html><html lang="en"><head><title>x</title></head><body><div id="root"></div></body></html>';
const page = pathname => injectDocument(shell, classifyDocument(pathname, catalog), catalog);
const spanishHelp = 'Llama al 988 y marca 2 para español, o envía la palabra AYUDA al 988';

test('every Spanish crisis line says how to reach help in Spanish, and English stays the same', () => {
  for (const pathname of ['/es/', '/es/cursos/', '/es/accesibilidad/']) assert.ok(page(pathname).includes(spanishHelp), pathname);
  assert.ok(policyCopy.accessibility.es.paragraphs.join(' ').includes(spanishHelp));
  assert.ok(read('src/main.jsx').includes(spanishHelp));
  assert.ok(JSON.stringify(statusModel({ kind: 'oops', locale: 'es', path: '/es/' })).includes(spanishHelp));
  for (const file of ['src/main.jsx', 'src/policy-copy.mjs', 'src/public-seo.mjs', 'src/status-pages.mjs']) {
    assert.doesNotMatch(read(file), /Llama o envía un mensaje al 988/, file);
    assert.match(read(file), /Call or text 988 — Veterans: call 988 and press 1, or text 838255/, file);
  }
  assert.ok(!page('/').includes('AYUDA'));
});

test('a shared Spanish link shows the Spanish picture and description', () => {
  const es = page('/es/');
  const en = page('/');
  assert.match(es, /og:image" content="https:\/\/courtordered\.me\/og-share-es\.png"/);
  assert.match(es, /og:image:alt" content="CourtOrdered\.me — Cursos en línea a tu ritmo/);
  assert.match(es, /twitter:image" content="https:\/\/courtordered\.me\/og-share-es\.png"/);
  assert.match(en, /og:image" content="https:\/\/courtordered\.me\/og-share\.png"/);
  assert.match(en, /og:image:alt" content="CourtOrdered\.me — Self-Paced Online Courses/);
  for (const file of ['og-share.png', 'og-share-es.png']) {
    const png = fs.readFileSync(path.join(root, 'public', file));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], file);
  }
});

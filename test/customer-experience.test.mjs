import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { angerCourseTitleEs, isRawUuid } from '../src/catalog-display.mjs';
import { hourListPhrase, listedRange, liveHoursAnswer, sellableHourValues } from '../src/hour-copy.mjs';
import { coursePriceCents } from '../src/pricing.mjs';
import { foldSearchText, textMatchesQuery } from '../src/search-text.mjs';

const root = path.resolve(import.meta.dirname, '..');

test('search folds accents and matches every token', () => {
  assert.equal(foldSearchText('Estres'), 'estres');
  assert.equal(foldSearchText('Manejo del estrés'), 'manejo del estres');
  const anger = ['Anger Management', 'Manejo de la ira', angerCourseTitleEs, 'Practical skills'];
  const stress = ['Stress Management', 'Manejo del estrés', 'Proposed course'];
  assert.equal(textMatchesQuery(stress, 'Estres'), true);
  assert.equal(textMatchesQuery(anger, 'Estres'), false);
  assert.equal(textMatchesQuery(anger, 'Manejo de la ira: reconocer, hacer una pausa y planear'), true);
  assert.equal(textMatchesQuery(stress, 'Manejo de la ira: reconocer, hacer una pausa y planear'), false);
  assert.equal(isRawUuid('11111111-1111-4111-8111-111111111111'), true);
  assert.equal(isRawUuid('anger-4'), false);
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
});

test('checkout flag, refund anchor, and post-commit refresh are wired', () => {
  const server = fs.readFileSync(path.join(root, 'server.mjs'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'storage.mjs'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  const terms = fs.readFileSync(path.join(root, 'src/policy-copy.mjs'), 'utf8');
  assert.match(server, /ENABLE_ZELLE_CHECKOUT==='true'/);
  assert.match(server, /zelleEnabled:zelleCheckoutEnabled/);
  assert.match(server, /method==='zelle'&&!zelleCheckoutEnabled/);
  assert.match(server, /checkout=cancelled/);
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
});

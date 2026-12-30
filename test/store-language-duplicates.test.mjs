import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { storeText } from '../src/store-language.js';

// In an object literal a repeated key silently wins over the earlier one, so an approved
// Spanish text can be replaced by an older one without any error.
test('no Spanish store text is defined twice', () => {
  const source = fs.readFileSync(new URL('../src/store-language.js', import.meta.url), 'utf8');
  const seen = new Set(), repeated = [];
  const block = source.slice(source.indexOf('const spanish = {'));
  for (const [, key] of block.slice(0, block.indexOf('\n};')).matchAll(/^  ("(?:[^"\\]|\\.)*"):/gm)) {
    if (seen.has(key)) repeated.push(key);
    seen.add(key);
  }
  assert.ok(seen.size > 100);
  assert.deepEqual(repeated, []);
});

test('the Spanish balance text says lessons open once the payment is confirmed', () => {
  assert.equal(storeText('es', 'Balance due ({amount}) before lesson access unlocks.'),
    'Saldo pendiente ({amount}). Las lecciones se abren cuando se confirme el pago.');
});

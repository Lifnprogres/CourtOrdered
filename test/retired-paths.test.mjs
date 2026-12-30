import test from 'node:test';
import assert from 'node:assert/strict';
import { retiredLocation } from '../src/retired-paths.mjs';

test('two retired addresses point to pages that exist, and nothing else is redirected', () => {
  assert.equal(retiredLocation('/our-teachers/'), '/about/');
  assert.equal(retiredLocation('/our-teachers'), '/about/');
  assert.equal(retiredLocation('/courses/marijuana-and-thc-awareness/'), '/courses/');
  assert.equal(retiredLocation('/courses/marijuana-and-thc-awareness', '?utm_source=x'), '/courses/?utm_source=x');
  for (const path of ['/', '/about/', '/courses/', '/courses/anger-management/', '/courses/alcohol-awareness/', '/our-teachers/jane/', '/es/our-teachers/', '//our-teachers/', '/no-such-page/']) {
    assert.equal(retiredLocation(path), null, path);
  }
  assert.equal(retiredLocation('/our-teachers/', '?a=1\r\nLocation: https://evil.example'), '/about/');
});

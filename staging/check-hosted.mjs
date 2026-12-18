// After deployment, check both hosts without sending any login material.
import assert from 'node:assert/strict';
import {stageHost} from './private.mjs';

const generated = process.argv[2] || '';
assert.match(generated, /^courtordered-staging-[a-z0-9-]+\.ondigitalocean\.app$/);
for (const host of [stageHost, generated]) {
  for (const path of ['/', '/es/', '/api/catalog', '/__stage', '/terms', '/api/health']) {
    const result = await fetch('https://' + host + path, {
      redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    assert.equal(result.status, 401, host + path + ' must require authentication');
    assert.match(result.headers.get('www-authenticate') || '', /^Basic /);
    assert.match(result.headers.get('x-robots-tag') || '', /noindex/);
    await result.body?.cancel();
  }
  console.log(host, 'six unauthenticated checks passed');
}

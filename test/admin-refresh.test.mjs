import assert from 'node:assert/strict';
import test from 'node:test';
import { commitRevisionRefresh, revisionSavedWhileRefreshing } from '../src/design/adapters.js';
import { storeText } from '../src/store-language.js';

test('a saved revision stays saved when the admin refresh fails', async () => {
  const saved = { courses: [{ id: 'anger', lessons: 4 }] };
  const pending = await commitRevisionRefresh(saved, async () => {
    throw new Error('The service is temporarily unavailable. Please try again.');
  });
  assert.equal(pending.refreshPending, true);
  assert.equal(pending.courses[0].id, 'anger');
  assert.equal(pending.courses, saved.courses);
  assert.equal(/try again/i.test(revisionSavedWhileRefreshing), false);
  assert.equal(storeText('en', revisionSavedWhileRefreshing), revisionSavedWhileRefreshing);
  const spanish = storeText('es', revisionSavedWhileRefreshing);
  assert.equal(spanish, 'Guardado. El panel de administración se está actualizando; vuelve a cargar en un minuto.');
  assert.equal(/int[eé]ntalo de nuevo/i.test(spanish), false);
  assert.equal(storeText('es', '{count} lessons'), '{count} lecciones');
  assert.equal(storeText('es', 'Opening course…'), 'Abriendo el curso…');
  assert.equal(storeText('es', 'The course could not be opened. Reload and try again.'), 'No se pudo abrir el curso. Vuelve a cargar e inténtalo de nuevo.');

  let refreshed = false;
  const ok = await commitRevisionRefresh(saved, async () => { refreshed = true; });
  assert.equal(refreshed, true);
  assert.equal(ok, saved);
  assert.equal(ok.refreshPending, undefined);
});

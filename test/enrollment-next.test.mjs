import test from 'node:test';
import assert from 'node:assert/strict';
import { enrollmentNextSteps, enrollmentNextStepsHtml } from '../src/enrollment-next.mjs';
import { classifyDocument, renderBody } from '../src/public-seo.mjs';

const catalog = [
  { id: 'anger-8', title: 'Anger Management', category: 'Anger Management', hours: 8, sellable: true, priceCents: 800 },
  { id: 'theft-4', title: 'Theft', category: 'Theft & Shoplifting Awareness', hours: 4, sellable: true, priceCents: 400 },
  { id: 'parenting-8', title: 'Parenting', category: 'Parenting', hours: 8, sellable: false, priceCents: 800 },
];

const held = /parenting|co-parenting|substance|domestic violence|\bdui\b|alcohol|marijuana|vaping|road safety/i;

test('enrollment next steps link only to live public pages', () => {
  const en = enrollmentNextSteps('en', { includeCourses: true });
  const es = enrollmentNextSteps('es', { includeCourses: true });
  assert.deepEqual(en.links.map(item => item.href), [
    '/courses/',
    '/guides/how-to-confirm-court-acceptance/',
    '/verify/',
    '/refunds/',
  ]);
  assert.deepEqual(es.links.map(item => item.href), [
    '/es/cursos/',
    '/es/guias/como-confirmar-aceptacion-del-tribunal/',
    '/es/verificar/',
    '/es/reembolsos/',
  ]);
  assert.match(en.intro, /Court acceptance is not guaranteed/);
  assert.match(en.refund, /rejection letter in your client portal within 30 days/);
  assert.match(es.intro, /no está garantizada/);
  assert.match(es.refund, /carta de rechazo en tu portal de cliente/);
  assert.match(es.refund, /dentro de 30 días de recibir el rechazo/);
  assert.equal(held.test(JSON.stringify(en) + JSON.stringify(es)), false);
  const course = enrollmentNextSteps('en');
  assert.equal(course.links.some(item => item.href === '/courses/'), false);
});

test('FAQ and sellable course HTML include the next-steps links', () => {
  const faq = renderBody(classifyDocument('/faq/', catalog), catalog);
  const faqEs = renderBody(classifyDocument('/es/preguntas-frecuentes/', catalog), catalog);
  const anger = renderBody(classifyDocument('/courses/anger-management/', catalog), catalog);
  const angerEs = renderBody(classifyDocument('/es/cursos/manejo-de-la-ira/', catalog), catalog);
  for (const html of [faq, anger]) {
    assert.match(html, /Next steps before you enroll/);
    assert.match(html, /href="\/guides\/how-to-confirm-court-acceptance\/"/);
    assert.match(html, /href="\/verify\/"/);
    assert.match(html, /href="\/refunds\/"/);
    assert.match(html, /Court acceptance is not guaranteed/);
  }
  assert.match(faq, /href="\/courses\/"/);
  for (const html of [faqEs, angerEs]) {
    assert.match(html, /Siguientes pasos antes de inscribirte/);
    assert.match(html, /href="\/es\/guias\/como-confirmar-aceptacion-del-tribunal\/"/);
    assert.match(html, /href="\/es\/verificar\/"/);
    assert.match(html, /href="\/es\/reembolsos\/"/);
  }
  assert.match(faqEs, /href="\/es\/cursos\/"/);
  assert.equal(held.test(enrollmentNextStepsHtml('en', { includeCourses: true })), false);
});

test('held course pages stay unavailable', () => {
  for (const path of ['/courses/parenting/', '/courses/substance-abuse/', '/courses/domestic-violence/']) {
    const route = classifyDocument(path, catalog);
    assert.equal(route.status, 404, path);
  }
});

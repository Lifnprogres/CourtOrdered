import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { classifyDocument, injectDocument, renderBody } from '../src/public-seo.mjs';
import { renderStatusPage } from '../src/status-pages.mjs';
import { storeText } from '../src/store-language.js';

const root = path.resolve(import.meta.dirname, '..');
const shell = '<!doctype html><html lang="en"><head><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';
const catalog = [
  { id: 'anger-4', title: 'Anger Management', titleEs: 'Manejo de la ira: reconocer, hacer una pausa y planear', hours: 4, category: 'Anger Management', sellable: true, demo: false, priceCents: 400 },
];

test('skip-link copy stays bilingual and points at the main landmark', () => {
  assert.equal(storeText('en', 'Skip to main content'), 'Skip to main content');
  assert.equal(storeText('es', 'Skip to main content'), 'Saltar al contenido principal');
  const main = fs.readFileSync(path.join(root, 'src/main.jsx'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/design/integration.css'), 'utf8');
  assert.match(main, /className="skip-link" href="#main-content"/);
  assert.match(main, /id="main-content"/);
  assert.match(css, /\.skip-link:focus/);
  assert.match(css, /\.skip-link:focus-visible/);
  assert.match(css, /#main-content:focus/);
  assert.match(css, /#main-content \{ scroll-margin-top: 96px; \}/);
});

test('server-rendered English and Spanish pages include a skip link and main landmark', () => {
  for (const [pathname, label] of [['/', 'Skip to main content'], ['/es/', 'Saltar al contenido principal'], ['/faq/', 'Skip to main content'], ['/es/preguntas-frecuentes/', 'Saltar al contenido principal'], ['/guides/', 'Skip to main content'], ['/es/guias/', 'Saltar al contenido principal'], ['/guides/how-to-confirm-court-acceptance/', 'Skip to main content'], ['/guides/online-conflict-resolution-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-control-de-impulsos/', 'Saltar al contenido principal'], ['/guides/online-victim-impact-awareness-class-guide/', 'Skip to main content'], ['/guides/online-life-skills-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-manejo-del-estres/', 'Saltar al contenido principal'], ['/guides/online-effective-communication-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/', 'Saltar al contenido principal'], ['/guides/online-emotional-regulation-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-regulacion-emocional/', 'Saltar al contenido principal'], ['/guides/online-accountability-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/', 'Saltar al contenido principal'], ['/guides/online-bullying-cyberbullying-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/', 'Saltar al contenido principal'], ['/guides/online-vandalism-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/', 'Saltar al contenido principal'], ['/guides/online-gambling-awareness-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/', 'Saltar al contenido principal'], ['/guides/online-social-media-digital-responsibility-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/', 'Saltar al contenido principal'], ['/guides/online-truancy-school-attendance-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/', 'Saltar al contenido principal'], ['/guides/online-child-abuse-prevention-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/', 'Saltar al contenido principal'], ['/guides/online-e-bike-e-scooter-safety-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/', 'Saltar al contenido principal'], ['/guides/online-financial-responsibility-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-responsabilidad-financiera/', 'Saltar al contenido principal'], ['/guides/online-healthy-relationships-boundaries-class-guide/', 'Skip to main content'], ['/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/', 'Saltar al contenido principal']]) {
    const html = injectDocument(shell, classifyDocument(pathname, catalog), catalog);
    assert.match(html, new RegExp(`<a class="skip-link" href="#main-content">${label}</a>`), pathname);
    assert.match(html, /<main id="main-content" tabindex="-1">/, pathname);
    assert.equal((html.match(/id="main-content"/g) || []).length, 1, pathname);
  }
  const missing = renderBody(classifyDocument('/no-such-page', catalog), catalog);
  assert.match(missing, /Skip to main content/);
  assert.match(missing, /id="main-content"/);
  const missingEs = renderBody(classifyDocument('/es/pagina-que-no-existe', catalog), catalog);
  assert.match(missingEs, /Saltar al contenido principal/);
  assert.match(missingEs, /id="main-content"/);
});

test('standalone status pages include a skip link and focusable main landmark', () => {
  const english = renderStatusPage({ kind: 'not-found', locale: 'en', path: '/missing' });
  const spanish = renderStatusPage({ kind: 'maintenance', locale: 'es', path: '/es/' });
  assert.match(english, /<a class="skip-link" href="#main-content">Skip to main content<\/a>/);
  assert.match(english, /<main id="main-content" tabindex="-1" class="status-main">/);
  assert.match(spanish, /<a class="skip-link" href="#main-content">Saltar al contenido principal<\/a>/);
  assert.match(spanish, /<main id="main-content" tabindex="-1" class="status-main">/);
});

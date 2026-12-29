import { faqFor } from './faq-copy.mjs';
import { guideCards, guideCopy, guidesIndexCopy } from './guide-copy.mjs';
import { aboutEn, aboutEs, acceptanceEn, acceptanceEs, refundParagraphEn, refundParagraphEs } from './public-copy.mjs';
import { absoluteUrl, sellableTopics, sitemapPairs } from './site-routes.mjs';
import { topicOverview } from './topic-overviews.mjs';

const HONESTY_EN = 'CourtOrdered.me never claims that a court, agency, or institution guarantees acceptance of a certificate. Learners should confirm acceptance, the required topic, hours, and proof format with their court, probation officer, or attorney before enrolling. This is educational information, not legal advice.';
const HONESTY_ES = 'CourtOrdered.me nunca afirma que un tribunal, una agencia o una institución garantice la aceptación de un certificado. Quien toma el curso debe confirmar la aceptación, el tema requerido, las horas y el formato de comprobante con su tribunal, oficial de libertad condicional o abogado antes de inscribirse. Esta es información educativa, no asesoría legal.';

const SUMMARY = 'CourtOrdered.me is a child company of Develup Consulting LLC (Wedevelup.com). It offers self-paced online court-ordered courses at $1 per hour in English and Spanish. CourtOrdered.me is 100% veteran-owned, employs people who have been through the legal system, and donates a portion of profits to legal defense for people in need. If the authority that ordered a course rejects the certificate after completion, the learner can request a refund of the full amount paid by uploading the rejection letter in the client portal within 30 days of receiving the rejection. Staff review each request. Court acceptance is not guaranteed.';

const STATIC_PAGES = [
  { path: '/', title: 'Home', titleEs: 'Inicio', note: 'English homepage for self-paced online courses at $1 per hour.', noteEs: 'Página de inicio en español de cursos en línea a tu ritmo por $1 la hora.' },
  { path: '/es/', title: 'Inicio', titleEs: 'Inicio', note: 'Spanish homepage.', noteEs: 'Página de inicio en español.' },
  { path: '/courses/', title: 'Courses', titleEs: 'Cursos', note: 'English catalog of currently available course topics.', noteEs: 'Catálogo en inglés de los temas de cursos disponibles ahora.' },
  { path: '/es/cursos/', title: 'Cursos', titleEs: 'Cursos', note: 'Spanish catalog of currently available course topics.', noteEs: 'Catálogo en español de los temas de cursos disponibles ahora.' },
  { path: '/guides/', title: 'Guides', titleEs: 'Guías', note: 'English guides for confirming requirements and reviewing available classes.', noteEs: 'Guías en inglés para confirmar requisitos y revisar las clases disponibles.' },
  { path: '/es/guias/', title: 'Guías', titleEs: 'Guías', note: 'Spanish guides.', noteEs: 'Guías en español.' },
  { path: '/faq/', title: 'FAQ', titleEs: 'Preguntas frecuentes', note: 'English answers about hours, pricing, verification, and refunds.', noteEs: 'Respuestas en inglés sobre horas, precio, verificación y reembolsos.' },
  { path: '/es/preguntas-frecuentes/', title: 'Preguntas frecuentes', titleEs: 'Preguntas frecuentes', note: 'Spanish FAQ.', noteEs: 'Preguntas frecuentes en español.' },
  { path: '/about/', title: 'About CourtOrdered.me', titleEs: 'Acerca de CourtOrdered.me', note: 'Company facts: veteran-owned, independent education provider.', noteEs: 'Datos de la empresa: propiedad de veteranos, proveedor educativo independiente.' },
  { path: '/es/acerca-de/', title: 'Acerca de CourtOrdered.me', titleEs: 'Acerca de CourtOrdered.me', note: 'Spanish about page.', noteEs: 'Página Acerca de en español.' },
  { path: '/partners/', title: 'Referral kit for law offices and programs', titleEs: 'Material de referencia para oficinas y programas', note: 'Course catalog, referral steps, client wording, and a fictional certificate example. Court acceptance is not guaranteed.', noteEs: 'Catálogo, pasos para referir, texto para clientes y un certificado ficticio en inglés. La aceptación no está garantizada.' },
  { path: '/es/aliados/', title: 'Material de referencia para oficinas legales y programas', titleEs: 'Material de referencia para oficinas legales y programas', note: 'Spanish referral kit.', noteEs: 'Material de referencia en español.' },
  { path: '/refunds/', title: 'Refund policy', titleEs: 'Política de reembolso', note: 'How a rejection-letter refund request works. Court acceptance is not guaranteed.', noteEs: 'Cómo funciona una solicitud de reembolso con carta de rechazo. La aceptación del tribunal no está garantizada.' },
  { path: '/es/reembolsos/', title: 'Política de reembolso', titleEs: 'Política de reembolso', note: 'Spanish refund policy.', noteEs: 'Política de reembolso en español.' },
  { path: '/privacy/', title: 'Privacy policy', titleEs: 'Política de privacidad', note: 'How account, course, and payment information is handled.', noteEs: 'Cómo se maneja la información de la cuenta, el curso y el pago.' },
  { path: '/es/privacidad/', title: 'Política de privacidad', titleEs: 'Política de privacidad', note: 'Spanish privacy policy.', noteEs: 'Política de privacidad en español.' },
  { path: '/terms/', title: 'Terms of use', titleEs: 'Términos de uso', note: 'Terms for self-paced courses at $1 per hour.', noteEs: 'Términos de los cursos a tu ritmo a $1 por hora.' },
  { path: '/es/terminos/', title: 'Términos de uso', titleEs: 'Términos de uso', note: 'Spanish terms of use.', noteEs: 'Términos de uso en español.' },
  { path: '/accessibility/', title: 'Accessibility', titleEs: 'Accesibilidad', note: 'How to read or listen to courses on a phone, tablet, or computer.', noteEs: 'Cómo leer o escuchar los cursos en un teléfono, una tableta o una computadora.' },
  { path: '/es/accesibilidad/', title: 'Accesibilidad', titleEs: 'Accesibilidad', note: 'Spanish accessibility page.', noteEs: 'Página de accesibilidad en español.' },
  { path: '/verify/', title: 'Verify a certificate', titleEs: 'Verificar un certificado', note: 'Public certificate lookup by ID. Court acceptance varies.', noteEs: 'Consulta pública de un certificado por su ID. La aceptación varía.' },
];

function link(title, path, note) {
  return `- [${title}](${absoluteUrl(path)}): ${note}`;
}

function livePaths(catalog = []) {
  const paths = new Set(['/verify/']);
  for (const pair of sitemapPairs(catalog)) {
    paths.add(pair.en);
    paths.add(pair.es);
  }
  return paths;
}

function allowed(path, live) {
  return live.has(path);
}

export function llmsLinkedPaths(catalog = []) {
  const live = livePaths(catalog);
  const paths = [];
  for (const page of STATIC_PAGES) {
    if (allowed(page.path, live)) paths.push(page.path);
  }
  for (const topic of sellableTopics(catalog)) {
    paths.push(`/courses/${topic.slug}/`, `/es/cursos/${topic.slugEs}/`);
  }
  for (const locale of ['en', 'es']) {
    for (const card of guideCards(locale)) {
      if (allowed(card.path, live)) paths.push(card.path);
    }
  }
  return [...new Set(paths)];
}

function courseLines(catalog, locale) {
  const es = locale === 'es';
  return sellableTopics(catalog).map(topic => {
    const path = es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`;
    const name = es ? topic.labelEs : topic.labelEn;
    const span = `${topic.min}–${topic.max}`;
    const note = es
      ? `Curso en línea a tu ritmo por $1 la hora. Duraciones publicadas: ${span} horas. Confirma la aceptación con tu tribunal antes de inscribirte.`
      : `Self-paced online course at $1 per hour. Listed lengths: ${span} hours. Confirm acceptance with your court before enrolling.`;
    return link(name, path, note);
  });
}

function guideLines(catalog, locale) {
  const live = livePaths(catalog);
  return guideCards(locale)
    .filter(card => allowed(card.path, live))
    .map(card => link(card.heading, card.path, card.description));
}

export function renderLlmsTxt(catalog = []) {
  const live = livePaths(catalog);
  const englishPages = STATIC_PAGES.filter(page => !page.path.startsWith('/es') && allowed(page.path, live));
  const spanishPages = STATIC_PAGES.filter(page => page.path.startsWith('/es') && allowed(page.path, live));
  const lines = [
    '# CourtOrdered.me',
    '',
    `> ${SUMMARY}`,
    '',
    'Base URL: https://courtordered.me/',
    '',
    HONESTY_EN,
    '',
    HONESTY_ES,
    '',
    'This file lists only currently available public English and Spanish pages, guides, FAQs, and courses. Private account, checkout, admin, and API routes are omitted.',
    '',
    '## English pages',
    '',
    ...englishPages.map(page => link(page.title, page.path, page.note)),
    '',
    '## Spanish pages',
    '',
    ...spanishPages.map(page => link(page.titleEs, page.path, page.noteEs)),
    '',
    '## Courses in English',
    '',
    ...courseLines(catalog, 'en'),
    '',
    '## Cursos en español',
    '',
    ...courseLines(catalog, 'es'),
    '',
    '## Guides in English',
    '',
    ...guideLines(catalog, 'en'),
    '',
    '## Guías en español',
    '',
    ...guideLines(catalog, 'es'),
    '',
    '## Optional',
    '',
    link('Full llms.txt', '/llms-full.txt', 'Longer public summary with FAQ answers, about copy, refund terms, and course overviews.'),
    link('Sitemap', '/sitemap.xml', 'Canonical list of live public English and Spanish URLs.'),
    '',
  ];
  return lines.join('\n');
}

function faqSection(locale, catalog) {
  const heading = locale === 'es' ? '## Preguntas frecuentes' : '## Frequently asked questions';
  const blocks = faqFor(locale, catalog).flatMap(([question, answer]) => [`### ${question}`, '', answer, '']);
  return [heading, '', ...blocks];
}

function aboutSection(locale) {
  const heading = locale === 'es' ? '## Acerca de CourtOrdered.me' : '## About CourtOrdered.me';
  const paragraphs = locale === 'es' ? aboutEs : aboutEn;
  return [heading, '', ...paragraphs.flatMap(paragraph => [paragraph, ''])];
}

function refundSection(locale) {
  const heading = locale === 'es' ? '## Reembolsos' : '## Refunds';
  const paragraph = locale === 'es' ? refundParagraphEs : refundParagraphEn;
  const acceptance = locale === 'es' ? acceptanceEs : acceptanceEn;
  return [heading, '', acceptance, '', paragraph, ''];
}

function overviewSection(catalog, locale) {
  const heading = locale === 'es' ? '## Resúmenes de cursos disponibles' : '## Available course overviews';
  const blocks = sellableTopics(catalog).flatMap(topic => {
    const name = locale === 'es' ? topic.labelEs : topic.labelEn;
    const path = locale === 'es' ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`;
    const overview = topicOverview(topic.name, locale);
    return [`### ${name}`, '', `[${name}](${absoluteUrl(path)})`, '', overview, ''];
  });
  return [heading, '', ...blocks];
}

function guideDetailSection(catalog, locale) {
  const live = livePaths(catalog);
  const heading = locale === 'es' ? '## Guías' : '## Guides';
  const index = guidesIndexCopy(locale);
  const blocks = [heading, '', index.intro, ''];
  for (const card of guideCards(locale)) {
    if (!allowed(card.path, live)) continue;
    const copy = guideCopy(card.id, locale);
    blocks.push(`### ${card.heading}`, '', `[${card.heading}](${absoluteUrl(card.path)})`, '', copy?.intro || card.description, '');
    if (copy?.disclaimer) blocks.push(copy.disclaimer, '');
  }
  return blocks;
}

export function renderLlmsFullTxt(catalog = []) {
  return [
    renderLlmsTxt(catalog).trimEnd(),
    '',
    ...aboutSection('en'),
    ...aboutSection('es'),
    ...refundSection('en'),
    ...refundSection('es'),
    ...faqSection('en', catalog),
    ...faqSection('es', catalog),
    ...overviewSection(catalog, 'en'),
    ...overviewSection(catalog, 'es'),
    ...guideDetailSection(catalog, 'en'),
    ...guideDetailSection(catalog, 'es'),
  ].join('\n');
}

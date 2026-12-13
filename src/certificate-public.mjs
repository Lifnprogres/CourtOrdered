import catalog from './catalog.json' with { type: 'json' };
import { localizeCourseTitle, spanishLessonTitleForSlug } from './lesson-language.mjs';
import { slugify } from './site-routes.mjs';
import { storeText } from './store-language.js';

const courseLabels = [...new Set(catalog.flatMap(item => [item?.category, item?.name].filter(Boolean)))];

function translatedCourseName(label) {
  if (!label || !courseLabels.includes(label)) {
    const fromTitles = localizeCourseTitle(label, 'es');
    return label && fromTitles !== label ? fromTitles : '';
  }
  const fromStore = storeText('es', label);
  if (fromStore !== label) return fromStore;
  const fromTitles = localizeCourseTitle(label, 'es');
  return fromTitles !== label ? fromTitles : '';
}

function courseTitleFromSlug(slug) {
  if (!slug) return '';
  for (const label of courseLabels) {
    if (slugify(label) === slug) {
      const translated = translatedCourseName(label);
      if (translated) return translated;
    }
  }
  return spanishLessonTitleForSlug(english => slugify(english) === slug);
}

export function spanishCourseTitle(cert) {
  const english = cert?.courseTitle || cert?.title || '';
  const stored = cert?.courseTitleEs || cert?.titleEs;
  if (stored) return { text: stored, lang: 'es' };
  const fromTitle = translatedCourseName(english);
  if (fromTitle) return { text: fromTitle, lang: 'es' };
  const fromSlug = courseTitleFromSlug(cert?.courseSlug || slugify(english));
  if (fromSlug) return { text: fromSlug, lang: 'es' };
  return { text: english, lang: 'en' };
}

export function publicCertificate(cert) {
  if (!cert || typeof cert !== 'object') return cert;
  const safe = {
    id: cert.id,
    name: cert.name,
    title: cert.title,
    hours: cert.hours,
    demo: cert.demo === true,
    date: cert.date,
  };
  if (typeof cert.titleEs === 'string' && cert.titleEs) safe.titleEs = cert.titleEs;
  if (cert.language === 'es' || cert.language === 'en') safe.language = cert.language;
  return safe;
}

export function buildCertificate(order, { id, date, holderName }) {
  const cert = {
    id,
    name: order?.acceptance?.legalName || holderName,
    title: order?.course?.title,
    hours: order?.course?.demo ? 0 : order?.course?.hours,
    demo: order?.course?.demo === true,
    date,
  };
  if (typeof order?.course?.titleEs === 'string' && order.course.titleEs) cert.titleEs = order.course.titleEs;
  if (order?.locale === 'es' || order?.locale === 'en') cert.language = order.locale;
  return cert;
}

export function certificateDisplayLocale(cert, fallback) {
  if (cert?.language === 'es' || cert?.language === 'en') return cert.language;
  return fallback === 'es' ? 'es' : 'en';
}

export function verifyCertificateLocale(cert) {
  return cert?.language === 'es' ? 'es' : 'en';
}

export function storedCaseNumber(value) {
  return typeof value === 'string' && value ? value : null;
}

import catalog from './catalog.json' with { type: 'json' };
import { normalizeStateCode } from './course-state-gate.mjs';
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

// Every time zone in use in each state, main one first. States not listed use Eastern only.
const ET = 'America/New_York', CT = 'America/Chicago', MT = 'America/Denver', PT = 'America/Los_Angeles';
const stateZones = {
  AK: ['America/Anchorage', 'America/Adak'], AZ: ['America/Phoenix', MT], HI: ['Pacific/Honolulu'],
  FL: [ET, CT], IN: [ET, CT], KY: [ET, CT], MI: [ET, CT], TN: [CT, ET],
  KS: [CT, MT], NE: [CT, MT], ND: [CT, MT], SD: [CT, MT], TX: [CT, MT],
  ID: [MT, PT], OR: [PT, MT], NV: [PT, MT],
  AL: [CT], AR: [CT], IL: [CT], IA: [CT], LA: [CT], MN: [CT], MS: [CT], MO: [CT], OK: [CT], WI: [CT],
  CO: [MT], MT: [MT], NM: [MT], UT: [MT], WY: [MT], CA: [PT], WA: [PT],
};

function dayIn(timeZone, now) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return null;
  }
}

// The calendar day in the state that issued the court order, not the UTC day.
// In a state with two time zones, the student's own zone picks between that state's
// two days. It can never produce a day that is not current somewhere in the state.
export function certificateDate(state, now = new Date(), studentZone = null) {
  const days = (stateZones[normalizeStateCode(state)] || [ET]).map(zone => dayIn(zone, now));
  const studentDay = typeof studentZone === 'string' && studentZone.length <= 64 ? dayIn(studentZone, now) : null;
  return days.includes(studentDay) ? studentDay : days[0];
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

// The public lookup page, written the way a person would type it from paper.
export function certificateLookupAddress(locale) {
  return 'CourtOrdered.me' + (locale === 'es' ? '/es/verificar' : '/verify');
}

export function storedCaseNumber(value) {
  return typeof value === 'string' && value ? value : null;
}

import { regulatedDisplayLabel } from './eligibility.mjs';
import { storeText } from './store-language.js';
import { isWithdrawnCourse } from './unsellable-courses.mjs';

export const SITE_ORIGIN = 'https://courtordered.me';

const STATIC_ROUTES = [
  { id: 'home', locale: 'en', path: '/', canonical: '/' },
  { id: 'home', locale: 'es', path: '/es', canonical: '/es/' },
  { id: 'courses', locale: 'en', path: '/courses', canonical: '/courses/' },
  { id: 'courses', locale: 'es', path: '/es/cursos', canonical: '/es/cursos/' },
  { id: 'guides', locale: 'en', path: '/guides', canonical: '/guides/' },
  { id: 'guides', locale: 'es', path: '/es/guias', canonical: '/es/guias/' },
  { id: 'guide-confirm', locale: 'en', path: '/guides/how-to-confirm-court-acceptance', canonical: '/guides/how-to-confirm-court-acceptance/' },
  { id: 'guide-confirm', locale: 'es', path: '/es/guias/como-confirmar-aceptacion-del-tribunal', canonical: '/es/guias/como-confirmar-aceptacion-del-tribunal/' },
  { id: 'guide-anger', locale: 'en', path: '/guides/online-anger-management-class-guide', canonical: '/guides/online-anger-management-class-guide/' },
  { id: 'guide-anger', locale: 'es', path: '/es/guias/clase-en-linea-de-manejo-de-la-ira', canonical: '/es/guias/clase-en-linea-de-manejo-de-la-ira/' },
  { id: 'guide-theft', locale: 'en', path: '/guides/online-theft-shoplifting-class-guide', canonical: '/guides/online-theft-shoplifting-class-guide/' },
  { id: 'guide-theft', locale: 'es', path: '/es/guias/clase-en-linea-de-hurto-y-robo-en-tiendas', canonical: '/es/guias/clase-en-linea-de-hurto-y-robo-en-tiendas/' },
  { id: 'guide-conflict', locale: 'en', path: '/guides/online-conflict-resolution-class-guide', canonical: '/guides/online-conflict-resolution-class-guide/' },
  { id: 'guide-conflict', locale: 'es', path: '/es/guias/clase-en-linea-de-resolucion-de-conflictos', canonical: '/es/guias/clase-en-linea-de-resolucion-de-conflictos/' },
  { id: 'guide-impulse', locale: 'en', path: '/guides/online-impulse-control-class-guide', canonical: '/guides/online-impulse-control-class-guide/' },
  { id: 'guide-impulse', locale: 'es', path: '/es/guias/clase-en-linea-de-control-de-impulsos', canonical: '/es/guias/clase-en-linea-de-control-de-impulsos/' },
  { id: 'guide-victim', locale: 'en', path: '/guides/online-victim-impact-awareness-class-guide', canonical: '/guides/online-victim-impact-awareness-class-guide/' },
  { id: 'guide-victim', locale: 'es', path: '/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas', canonical: '/es/guias/clase-en-linea-de-concientizacion-sobre-el-impacto-en-las-victimas/' },
  { id: 'guide-life', locale: 'en', path: '/guides/online-life-skills-class-guide', canonical: '/guides/online-life-skills-class-guide/' },
  { id: 'guide-life', locale: 'es', path: '/es/guias/clase-en-linea-de-habilidades-para-la-vida', canonical: '/es/guias/clase-en-linea-de-habilidades-para-la-vida/' },
  { id: 'guide-stress', locale: 'en', path: '/guides/online-stress-management-class-guide', canonical: '/guides/online-stress-management-class-guide/' },
  { id: 'guide-stress', locale: 'es', path: '/es/guias/clase-en-linea-de-manejo-del-estres', canonical: '/es/guias/clase-en-linea-de-manejo-del-estres/' },
  { id: 'guide-communication', locale: 'en', path: '/guides/online-effective-communication-class-guide', canonical: '/guides/online-effective-communication-class-guide/' },
  { id: 'guide-communication', locale: 'es', path: '/es/guias/clase-en-linea-de-comunicacion-eficaz', canonical: '/es/guias/clase-en-linea-de-comunicacion-eficaz/' },
  { id: 'guide-cognitive', locale: 'en', path: '/guides/online-cognitive-thinking-class-guide', canonical: '/guides/online-cognitive-thinking-class-guide/' },
  { id: 'guide-cognitive', locale: 'es', path: '/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones', canonical: '/es/guias/clase-en-linea-de-pensamiento-y-toma-de-decisiones/' },
  { id: 'guide-emotional', locale: 'en', path: '/guides/online-emotional-regulation-class-guide', canonical: '/guides/online-emotional-regulation-class-guide/' },
  { id: 'guide-emotional', locale: 'es', path: '/es/guias/clase-en-linea-de-regulacion-emocional', canonical: '/es/guias/clase-en-linea-de-regulacion-emocional/' },
  { id: 'guide-accountability', locale: 'en', path: '/guides/online-accountability-class-guide', canonical: '/guides/online-accountability-class-guide/' },
  { id: 'guide-accountability', locale: 'es', path: '/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables', canonical: '/es/guias/clase-en-linea-de-responsabilidad-personal-y-decisiones-responsables/' },
  { id: 'guide-bullying', locale: 'en', path: '/guides/online-bullying-cyberbullying-class-guide', canonical: '/guides/online-bullying-cyberbullying-class-guide/' },
  { id: 'guide-bullying', locale: 'es', path: '/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso', canonical: '/es/guias/clase-en-linea-de-prevencion-del-acoso-y-ciberacoso/' },
  { id: 'guide-vandalism', locale: 'en', path: '/guides/online-vandalism-class-guide', canonical: '/guides/online-vandalism-class-guide/' },
  { id: 'guide-vandalism', locale: 'es', path: '/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad', canonical: '/es/guias/clase-en-linea-de-vandalismo-y-cuidado-de-la-propiedad/' },
  { id: 'guide-gambling', locale: 'en', path: '/guides/online-gambling-awareness-class-guide', canonical: '/guides/online-gambling-awareness-class-guide/' },
  { id: 'guide-gambling', locale: 'es', path: '/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar', canonical: '/es/guias/clase-en-linea-de-concientizacion-sobre-los-juegos-de-azar/' },
  { id: 'guide-social-media', locale: 'en', path: '/guides/online-social-media-digital-responsibility-class-guide', canonical: '/guides/online-social-media-digital-responsibility-class-guide/' },
  { id: 'guide-social-media', locale: 'es', path: '/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital', canonical: '/es/guias/clase-en-linea-de-redes-sociales-y-responsabilidad-digital/' },
  { id: 'guide-truancy', locale: 'en', path: '/guides/online-truancy-school-attendance-class-guide', canonical: '/guides/online-truancy-school-attendance-class-guide/' },
  { id: 'guide-truancy', locale: 'es', path: '/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar', canonical: '/es/guias/clase-en-linea-de-ausentismo-y-asistencia-escolar/' },
  { id: 'guide-child-abuse', locale: 'en', path: '/guides/online-child-abuse-prevention-class-guide', canonical: '/guides/online-child-abuse-prevention-class-guide/' },
  { id: 'guide-child-abuse', locale: 'es', path: '/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil', canonical: '/es/guias/clase-en-linea-de-prevencion-y-concientizacion-sobre-el-maltrato-infantil/' },
  { id: 'guide-ebike', locale: 'en', path: '/guides/online-e-bike-e-scooter-safety-class-guide', canonical: '/guides/online-e-bike-e-scooter-safety-class-guide/' },
  { id: 'guide-ebike', locale: 'es', path: '/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos', canonical: '/es/guias/clase-en-linea-de-seguridad-en-bicicletas-y-patinetes-electricos/' },
  { id: 'guide-financial', locale: 'en', path: '/guides/online-financial-responsibility-class-guide', canonical: '/guides/online-financial-responsibility-class-guide/' },
  { id: 'guide-financial', locale: 'es', path: '/es/guias/clase-en-linea-de-responsabilidad-financiera', canonical: '/es/guias/clase-en-linea-de-responsabilidad-financiera/' },
  { id: 'guide-relationships', locale: 'en', path: '/guides/online-healthy-relationships-boundaries-class-guide', canonical: '/guides/online-healthy-relationships-boundaries-class-guide/' },
  { id: 'guide-relationships', locale: 'es', path: '/es/guias/clase-en-linea-de-relaciones-saludables-y-limites', canonical: '/es/guias/clase-en-linea-de-relaciones-saludables-y-limites/' },
  { id: 'faq', locale: 'en', path: '/faq', canonical: '/faq/' },
  { id: 'faq', locale: 'es', path: '/es/preguntas-frecuentes', canonical: '/es/preguntas-frecuentes/' },
  { id: 'about', locale: 'en', path: '/about', canonical: '/about/' },
  { id: 'about', locale: 'es', path: '/es/acerca-de', canonical: '/es/acerca-de/' },
  { id: 'partners', locale: 'en', path: '/partners', canonical: '/partners/' },
  { id: 'partners', locale: 'es', path: '/es/aliados', canonical: '/es/aliados/' },
  { id: 'refunds', locale: 'en', path: '/refunds', canonical: '/refunds/' },
  { id: 'refunds', locale: 'es', path: '/es/reembolsos', canonical: '/es/reembolsos/' },
  { id: 'privacy', locale: 'en', path: '/privacy', canonical: '/privacy/' },
  { id: 'privacy', locale: 'es', path: '/es/privacidad', canonical: '/es/privacidad/' },
  { id: 'terms', locale: 'en', path: '/terms', canonical: '/terms/' },
  { id: 'terms', locale: 'es', path: '/es/terminos', canonical: '/es/terminos/' },
  { id: 'accessibility', locale: 'en', path: '/accessibility', canonical: '/accessibility/' },
  { id: 'accessibility', locale: 'es', path: '/es/accesibilidad', canonical: '/es/accesibilidad/' },
  { id: 'verify', locale: 'en', path: '/verify', canonical: '/verify/' },
  { id: 'verify', locale: 'es', path: '/es/verificar', canonical: '/es/verificar/' },
  { id: 'forgot-password', locale: 'en', path: '/forgot-password', canonical: '/forgot-password' },
  { id: 'reset-password', locale: 'en', path: '/reset-password', canonical: '/reset-password' },
  { id: 'forgot-password', locale: 'es', path: '/es/olvide-mi-contrasena', canonical: '/es/olvide-mi-contrasena' },
  { id: 'reset-password', locale: 'es', path: '/es/restablecer-contrasena', canonical: '/es/restablecer-contrasena' },
];

const PAIRED_IDS = ['home', 'courses', 'guides', 'guide-confirm', 'guide-anger', 'guide-theft', 'guide-conflict', 'guide-impulse', 'guide-victim', 'guide-life', 'guide-stress', 'guide-communication', 'guide-cognitive', 'guide-emotional', 'guide-accountability', 'guide-bullying', 'guide-vandalism', 'guide-gambling', 'guide-social-media', 'guide-truancy', 'guide-child-abuse', 'guide-ebike', 'guide-financial', 'guide-relationships', 'faq', 'about', 'partners', 'refunds', 'privacy', 'terms', 'accessibility', 'verify', 'forgot-password', 'reset-password'];
// These have a page in each language but stay out of the sitemap.
const UNLISTED_IDS = ['verify', 'forgot-password', 'reset-password'];

export function normalizePath(pathname) {
  const raw = String(pathname || '/').split('?')[0].split('#')[0] || '/';
  if (raw === '/') return '/';
  return raw.replace(/\/+$/, '') || '/';
}

export function slugify(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function absoluteUrl(pathname) {
  if (!pathname || pathname === '/') return SITE_ORIGIN + '/';
  return SITE_ORIGIN + (pathname.startsWith('/') ? pathname : '/' + pathname);
}

export function staticRoute(pathname) {
  const path = normalizePath(pathname);
  return STATIC_ROUTES.find(route => route.path === path) || null;
}

export function pairFor(id) {
  if (!PAIRED_IDS.includes(id)) return null;
  const en = STATIC_ROUTES.find(route => route.id === id && route.locale === 'en');
  const es = STATIC_ROUTES.find(route => route.id === id && route.locale === 'es');
  if (!en || !es) return null;
  return { en: en.canonical, es: es.canonical };
}

export function topicRequest(pathname) {
  const path = normalizePath(pathname);
  const english = path.match(/^\/courses\/([^/]+)$/);
  if (english) return { locale: 'en', slug: english[1] };
  const spanish = path.match(/^\/es\/cursos\/([^/]+)$/);
  if (spanish) return { locale: 'es', slug: spanish[1] };
  return null;
}

export function documentId(pathname) {
  const found = staticRoute(pathname);
  if (found) return found.id;
  if (topicRequest(pathname)) return 'topic';
  return 'not-found';
}

export function localeFromPath(pathname) {
  const found = staticRoute(pathname);
  if (found) return found.locale;
  const topic = topicRequest(pathname);
  if (topic) return topic.locale;
  const path = normalizePath(pathname);
  return path === '/es' || path.startsWith('/es/') ? 'es' : 'en';
}

export function pageFromLocation(locationLike) {
  const id = documentId(locationLike?.pathname || '/');
  if (id === 'home' || id === 'topic' || id === 'not-found') return null;
  return id;
}

export function sellableTopics(catalog = []) {
  const groups = new Map();
  for (const course of catalog) {
    if (!course || course.sellable !== true || course.demo || course.planned) continue;
    if (isWithdrawnCourse(course.id)) continue;
    if (!course.category || !Number.isFinite(course.hours) || course.hours <= 0) continue;
    const label = regulatedDisplayLabel(course.category);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(course);
  }
  const topics = [];
  for (const [name, courses] of groups) {
    const sorted = [...courses].sort((left, right) => left.hours - right.hours || String(left.id).localeCompare(String(right.id)));
    const labelEs = storeText('es', name);
    topics.push({
      name,
      labelEn: name,
      labelEs,
      slug: slugify(name),
      slugEs: slugify(labelEs),
      courses: sorted,
      min: sorted[0].hours,
      max: sorted.at(-1).hours,
    });
  }
  topics.sort((left, right) => left.slug.localeCompare(right.slug));
  return topics;
}

export function findSellableTopic(catalog, locale, slug) {
  const key = locale === 'es' ? 'slugEs' : 'slug';
  return sellableTopics(catalog).find(topic => topic[key] === slug) || null;
}

export function publicTopicPath(categoryName, locale, catalog) {
  const topic = sellableTopics(catalog).find(item => item.name === categoryName);
  if (!topic) return null;
  return locale === 'es' ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`;
}

function withQuery(pathname, search, hash) {
  const query = search ? (String(search).startsWith('?') ? String(search) : '?' + search) : '';
  const fragment = hash ? (String(hash).startsWith('#') ? String(hash) : '#' + hash) : '';
  return pathname + query + fragment;
}

export function siblingUrl(pathname, search = '', hash = '', locale, catalog = []) {
  const targetLocale = locale === 'es' ? 'es' : 'en';
  const path = normalizePath(pathname);
  const topic = topicRequest(path);
  if (topic) {
    const found = findSellableTopic(catalog, topic.locale, topic.slug);
    if (found) {
      const target = targetLocale === 'es' ? `/es/cursos/${found.slugEs}/` : `/courses/${found.slug}/`;
      return withQuery(target, search, hash);
    }
  }
  const entry = staticRoute(path);
  if (entry) {
    const pair = pairFor(entry.id);
    if (pair) return withQuery(pair[targetLocale], search, hash);
    return targetLocale === 'es' ? '/es/' : '/';
  }
  if (path === '/' || path === '/es') return withQuery(targetLocale === 'es' ? '/es/' : '/', search, hash);
  return targetLocale === 'es' ? '/es/' : '/';
}

export function sitemapPairs(catalog = []) {
  const pairs = PAIRED_IDS.filter(id => !UNLISTED_IDS.includes(id)).map(id => pairFor(id));
  for (const topic of sellableTopics(catalog)) {
    pairs.push({ en: `/courses/${topic.slug}/`, es: `/es/cursos/${topic.slugEs}/` });
  }
  return pairs;
}

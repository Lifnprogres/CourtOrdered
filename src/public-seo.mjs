import { enrollmentNextStepsHtml } from './enrollment-next.mjs';
import { storeText } from './store-language.js';
import { regulatedDisplayLabel } from './eligibility.mjs';
import { courseFaqHeading, courseFaqPairs, courseLengthPrices } from './course-faq.mjs';
import { faqFor } from './faq-copy.mjs';
import { aboutEn, aboutEs, acceptanceEn, acceptanceEs, refundParagraphEn, refundParagraphEs } from './public-copy.mjs';
import { educationNotice } from './education-notices.mjs';
import { hourMatchPrompt, topicOverview } from './topic-overviews.mjs';
import {
  GUIDE_UPDATED,
  coursePaths,
  guideCards,
  guideCopy,
  guideCtas,
  guideLinkLabel,
  guidePathForTopic,
  guidesIndexCopy,
} from './guide-copy.mjs';
import { partnerCopy, partnerRow, sampleCertificate } from './partner-copy.mjs';
import { policyCopy } from './policy-copy.mjs';
import { pageSearchDescription, topicSearchDescription } from './search-descriptions.mjs';
import { renderStatusFragment } from './status-pages.mjs';
import {
  absoluteUrl,
  findSellableTopic,
  localeFromPath,
  pairFor,
  sellableTopics,
  sitemapPairs,
  slugify,
  staticRoute,
  topicRequest,
} from './site-routes.mjs';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(value) {
  return escapeHtml(value);
}

function notFound(locale, pathname) {
  return {
    id: 'not-found',
    status: 404,
    locale: locale === 'es' ? 'es' : 'en',
    canonicalPath: null,
    pair: null,
    topic: null,
    robots: 'noindex',
    pending: false,
    requestPath: pathname || (locale === 'es' ? '/es/' : '/'),
  };
}

export function classifyDocument(pathname, catalog = [], options = {}) {
  const catalogReady = options.catalogReady !== false;
  const topic = topicRequest(pathname);
  if (topic) {
    const canonicalPath = topic.locale === 'es' ? `/es/cursos/${topic.slug}/` : `/courses/${topic.slug}/`;
    if (!catalogReady) {
      return {
        id: 'topic',
        status: 200,
        locale: topic.locale,
        canonicalPath,
        pair: null,
        topic: null,
        robots: null,
        pending: true,
      };
    }
    const found = findSellableTopic(catalog, topic.locale, topic.slug);
    if (!found) return notFound(topic.locale, pathname);
    const en = `/courses/${found.slug}/`;
    const es = `/es/cursos/${found.slugEs}/`;
    return {
      id: 'topic',
      status: 200,
      locale: topic.locale,
      canonicalPath: topic.locale === 'es' ? es : en,
      pair: { en, es },
      topic: found,
      robots: null,
      pending: false,
    };
  }
  const entry = staticRoute(pathname);
  if (!entry) return notFound(localeFromPath(pathname), pathname);
  if (entry.id === 'forgot-password' || entry.id === 'reset-password') {
    return {
      id: entry.id,
      status: 200,
      locale: entry.locale,
      canonicalPath: entry.canonical,
      pair: null,
      topic: null,
      robots: 'noindex,nofollow',
      pending: false,
    };
  }
  return {
    id: entry.id,
    status: 200,
    locale: entry.locale,
    canonicalPath: entry.canonical,
    pair: pairFor(entry.id),
    topic: null,
    robots: null,
    pending: false,
  };
}

function rangeLabel(topic) {
  return `${topic.min}\u2013${topic.max}`;
}

// Search results cut titles off at about 65 characters: keep the course name, then the price, then the site name.
const TITLE_LIMIT = 65;
function courseTitle(name, price) {
  return [`${name}${price} | CourtOrdered.me`, `${name}${price}`].find(title => title.length <= TITLE_LIMIT) || name;
}

function lowerFirst(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export function pageMeta(route) {
  const es = route.locale === 'es';
  const topic = route.topic;
  const topicName = es ? topic?.labelEs : topic?.labelEn;
  if (route.id === 'home') {
    return es
      ? {
        title: 'Cursos judiciales en línea a tu ritmo: $1 por hora | CourtOrdered.me',
        description: 'Cursos en línea a tu propio ritmo por $1 la hora, en español e inglés. La aceptación varía: confirma con tu tribunal antes de inscribirte.',
      }
      : {
        title: 'Self-Paced Online Court-Ordered Courses at $1/Hour | CourtOrdered.me',
        description: 'Self-paced online courses at $1 per hour, in English and Spanish. Court acceptance varies — confirm with your court before you enroll.',
      };
  }
  if (route.id === 'topic' && !topic) {
    return es
      ? { title: 'Cursos | CourtOrdered.me', description: 'Cargando los cursos de CourtOrdered.me. La aceptación varía: confirma con tu tribunal o autoridad supervisora antes de inscribirte.' }
      : { title: 'Courses | CourtOrdered.me', description: 'Loading CourtOrdered.me courses. Court acceptance varies — confirm with your court or supervising authority before you enroll.' };
  }
  if (route.id === 'topic' && topic) {
    const span = rangeLabel(topic);
    const description = topicSearchDescription(topicName, span, route.locale);
    return es
      ? {
        title: courseTitle(`Curso de ${lowerFirst(topicName)} en línea`, ' — $1 por hora'),
        description,
      }
      : {
        title: courseTitle(`${topicName} Online Course`, ' — $1/Hour'),
        description,
      };
  }
  const guideMeta = route.id === 'guides' ? guidesIndexCopy(route.locale) : guideCopy(route.id, route.locale);
  if (guideMeta) return { title: guideMeta.title, description: pageSearchDescription(route.id, route.locale, guideMeta.description) };
  if (route.id === 'partners') {
    const { title, description } = partnerCopy[route.locale];
    return { title, description: pageSearchDescription(route.id, route.locale, description) };
  }
  const pages = es
    ? {
      courses: ['Cursos en línea por tema a $1 por hora | CourtOrdered.me', 'Explora cursos en línea a tu ritmo por $1 la hora. La aceptación varía: confirma con tu tribunal o autoridad supervisora antes de inscribirte.'],
      faq: ['Preguntas frecuentes | CourtOrdered.me', 'Respuestas sobre cursos a tu ritmo, el tiempo de las lecciones, el precio de $1 por hora y los reembolsos. La aceptación varía: confirma con tu tribunal o autoridad supervisora antes de inscribirte.'],
      about: ['Acerca de CourtOrdered.me | Empresa 100% de veteranos', 'CourtOrdered.me es un proveedor educativo independiente, 100% propiedad de veteranos. La aceptación varía: confirma con tu tribunal o autoridad supervisora antes de inscribirte.'],
      refunds: ['Política de reembolso | CourtOrdered.me', 'Si la autoridad que ordenó el curso rechaza tu certificado después de completar el curso, puedes solicitar el reembolso del monto total pagado subiendo la carta de rechazo en tu portal de cliente dentro de 30 días de recibir el rechazo. El equipo revisa la solicitud. La aceptación del tribunal no está garantizada.'],
      privacy: ['Política de privacidad | CourtOrdered.me', 'Cómo CourtOrdered.me maneja la información de la cuenta, el curso y el pago. Somos un proveedor educativo independiente. La aceptación varía.'],
      terms: ['Términos de uso | CourtOrdered.me', 'Términos de los cursos a tu ritmo a $1 por hora. La aceptación varía: confirma con tu tribunal o autoridad supervisora antes de inscribirte.'],
      accessibility: ['Accesibilidad | CourtOrdered.me', 'Información de accesibilidad de los cursos de CourtOrdered.me. Lee o escucha en un teléfono, una tableta o una computadora. La aceptación varía.'],
      verify: ['Verificar un certificado | CourtOrdered.me', 'Busca un certificado de CourtOrdered.me con su ID. La aceptación varía: confirma con tu tribunal o autoridad supervisora antes de inscribirte.'],
      'not-found': ['No encontramos esa página · CourtOrdered.me', 'Es posible que el enlace esté desactualizado o que la página se haya movido.'],
      'forgot-password': ['Restablecer contraseña | CourtOrdered.me', 'Solicita un enlace para restablecer la contraseña de tu cuenta de CourtOrdered.me.'],
      'reset-password': ['Elegir una contraseña nueva | CourtOrdered.me', 'Elige una contraseña nueva para tu cuenta de CourtOrdered.me.'],
    }
    : {
      courses: ['Online Courses by Topic at $1/Hour | CourtOrdered.me', 'Browse self-paced online courses at $1 per hour. Court acceptance varies — confirm with your court or supervising authority before you enroll.'],
      faq: ['Frequently Asked Questions | CourtOrdered.me', 'Answers about self-paced courses, lesson timing, pricing at $1 per hour, and refunds. Court acceptance varies — confirm with your court or supervising authority before you enroll.'],
      about: ['About CourtOrdered.me | 100% Veteran-Owned', 'CourtOrdered.me is a 100% veteran-owned independent education provider. Court acceptance varies — confirm with your court or supervising authority before you enroll.'],
      refunds: ['Refund Policy | CourtOrdered.me', 'If the authority that ordered the course rejects your certificate after you complete the course, you can request a refund of the full amount paid by uploading the rejection letter in your client portal within 30 days of receiving the rejection. Staff review the request. Court acceptance is not guaranteed.'],
      privacy: ['Privacy Policy | CourtOrdered.me', 'How CourtOrdered.me handles account, course, and payment information. We are an independent education provider. Court acceptance varies.'],
      terms: ['Terms of Use | CourtOrdered.me', 'Terms for self-paced courses at $1 per hour. Court acceptance varies — confirm with your court or supervising authority before you enroll.'],
      accessibility: ['Accessibility | CourtOrdered.me', 'Accessibility information for CourtOrdered.me courses. Read or listen on a phone, tablet, or computer. Court acceptance varies.'],
      verify: ['Verify a Certificate | CourtOrdered.me', 'Look up a CourtOrdered.me certificate by its ID. Court acceptance varies — confirm with your court or supervising authority before you enroll.'],
      'not-found': ["We can't find that page · CourtOrdered.me", 'That link may be out of date, or the page may have moved.'],
      'forgot-password': ['Reset your password | CourtOrdered.me', 'Request a link to reset the password for your CourtOrdered.me account.'],
      'reset-password': ['Choose a new password | CourtOrdered.me', 'Choose a new password for your CourtOrdered.me account.'],
    };
  const selected = pages[route.id] || pages['not-found'];
  return { title: selected[0], description: pageSearchDescription(route.id, route.locale, selected[1]) };
}

function organizationJson(locale) {
  return {
    '@context': 'https://schema.org',
    '@type': 'EducationalOrganization',
    '@id': 'https://courtordered.me/#organization',
    name: 'CourtOrdered.me',
    url: 'https://courtordered.me/',
    email: 'support@courtordered.me',
    knowsLanguage: ['en', 'es'],
    logo: 'https://courtordered.me/icon-512.png',
    description: locale === 'es'
      ? 'CourtOrdered.me es una empresa hija de Develup Consulting LLC, un proveedor educativo independiente, 100% propiedad de veteranos, con cursos en línea a tu ritmo por $1 la hora.'
      : 'CourtOrdered.me is a child company of Develup Consulting LLC and a 100% veteran-owned independent education provider offering self-paced online courses at $1 per hour.',
    parentOrganization: {
      '@type': 'Organization',
      name: 'Develup Consulting LLC',
      url: 'https://wedevelup.com/',
    },
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      email: 'support@courtordered.me',
      availableLanguage: ['en', 'es'],
    },
  };
}

function websiteJson(locale) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': 'https://courtordered.me/#website',
    name: 'CourtOrdered.me',
    url: locale === 'es' ? 'https://courtordered.me/es/' : 'https://courtordered.me/',
    inLanguage: locale === 'es' ? 'es' : 'en',
    publisher: { '@id': 'https://courtordered.me/#organization' },
  };
}

function topicCourseJson(topic, locale, pageUrl) {
  const name = locale === 'es' ? topic.labelEs : topic.labelEn;
  const lengths = courseLengthPrices(topic);
  const prices = lengths.map(item => Number(item.price));
  const low = prices.length ? Math.min(...prices) : 0;
  const high = prices.length ? Math.max(...prices) : 0;
  const instances = lengths.map(item => ({
    '@type': 'CourseInstance',
    courseMode: 'online',
    courseWorkload: `PT${item.hours}H`,
  }));
  return {
    '@type': 'Course',
    '@id': pageUrl + '#course',
    name,
    description: topicOverview(topic.name, locale),
    url: pageUrl,
    inLanguage: ['en', 'es'],
    provider: { '@type': 'Organization', name: 'CourtOrdered.me', url: 'https://courtordered.me/' },
    hasCourseInstance: instances.length === 1 ? instances[0] : instances,
    offers: prices.length === 1
      ? {
        '@type': 'Offer',
        url: pageUrl,
        price: low.toFixed(2),
        priceCurrency: 'USD',
        availability: 'https://schema.org/InStock',
      }
      : {
        '@type': 'AggregateOffer',
        url: pageUrl,
        priceCurrency: 'USD',
        lowPrice: low.toFixed(2),
        highPrice: high.toFixed(2),
        offerCount: lengths.length,
        availability: 'https://schema.org/InStock',
      },
  };
}

function topicFaqJson(topic, locale) {
  return {
    '@type': 'FAQPage',
    mainEntity: courseFaqPairs(topic, locale).map(([question, answer]) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}

function courseFaqHtml(topic, locale) {
  const pairs = courseFaqPairs(topic, locale);
  return `<section class="course-faq"><h2>${escapeHtml(courseFaqHeading(locale))}</h2>${pairs.map(([question, answer]) => `<section><h3>${escapeHtml(question)}</h3><p>${escapeHtml(answer)}</p></section>`).join('')}</section>`;
}

export function jsonLdBlocks(route, catalog = []) {
  if (route.id === 'home') {
    const es = route.locale === 'es';
    const topics = sellableTopics(catalog);
    return [
      organizationJson(route.locale),
      websiteJson(route.locale),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: es ? 'Cursos en línea por tema' : 'Online courses by topic',
        itemListElement: topics.map((topic, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: es ? topic.labelEs : topic.labelEn,
          url: absoluteUrl(es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`),
        })),
      },
    ];
  }
  if (route.id === 'courses') {
    const es = route.locale === 'es';
    const topics = sellableTopics(catalog);
    const pageUrl = absoluteUrl(route.canonicalPath);
    return [
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: es ? 'Cursos en línea por tema' : 'Online courses by topic',
        itemListElement: topics.map((topic, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: es ? topic.labelEs : topic.labelEn,
          url: absoluteUrl(es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`),
        })),
      },
      breadcrumbList(route, [
        { name: es ? 'Cursos' : 'Courses', item: pageUrl },
      ]),
    ];
  }
  if (route.id === 'topic' && route.topic) {
    const pageUrl = absoluteUrl(route.canonicalPath);
    const es = route.locale === 'es';
    const courses = es ? 'https://courtordered.me/es/cursos/' : 'https://courtordered.me/courses/';
    return [
      {
        '@context': 'https://schema.org',
        ...topicCourseJson(route.topic, route.locale, pageUrl),
      },
      {
        '@context': 'https://schema.org',
        ...topicFaqJson(route.topic, route.locale),
      },
      breadcrumbList(route, [
        { name: es ? 'Cursos' : 'Courses', item: courses },
        { name: es ? route.topic.labelEs : route.topic.labelEn, item: pageUrl },
      ]),
    ];
  }
  if (route.id === 'guides' && route.canonicalPath) {
    const es = route.locale === 'es';
    const copy = guidesIndexCopy(route.locale);
    const pageUrl = absoluteUrl(route.canonicalPath);
    return [
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: copy.heading,
        itemListElement: guideCards(route.locale).map((card, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: card.heading,
          url: absoluteUrl(card.path),
        })),
      },
      breadcrumbList(route, [
        { name: es ? 'Guías' : 'Guides', item: pageUrl },
      ]),
    ];
  }
  if (guideCopy(route.id, route.locale) && route.canonicalPath) {
    const copy = guideCopy(route.id, route.locale);
    const es = route.locale === 'es';
    const pageUrl = absoluteUrl(route.canonicalPath);
    const guidesUrl = absoluteUrl(es ? '/es/guias/' : '/guides/');
    return [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: copy.heading,
        description: copy.description,
        inLanguage: es ? 'es' : 'en',
        url: pageUrl,
        image: shareImage(route.locale).url,
        datePublished: GUIDE_UPDATED,
        dateModified: GUIDE_UPDATED,
        author: { '@type': 'Organization', name: 'CourtOrdered.me', url: 'https://courtordered.me/' },
        publisher: { '@type': 'Organization', name: 'CourtOrdered.me', url: 'https://courtordered.me/' },
        mainEntityOfPage: pageUrl,
      },
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: copy.faqs.map(([question, answer]) => ({
          '@type': 'Question',
          name: question,
          acceptedAnswer: { '@type': 'Answer', text: answer },
        })),
      },
      breadcrumbList(route, [
        { name: es ? 'Guías' : 'Guides', item: guidesUrl },
        { name: copy.heading, item: pageUrl },
      ]),
    ];
  }
  if (route.id === 'faq') {
    const pairs = faqFor(route.locale, catalog);
    const es = route.locale === 'es';
    return [{
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: pairs.map(([question, answer]) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    }, breadcrumbList(route, [
      { name: es ? 'Preguntas frecuentes' : 'Frequently Asked Questions', item: absoluteUrl(route.canonicalPath) },
    ])];
  }
  const landing = {
    about: { en: 'About CourtOrdered.me', es: 'Acerca de CourtOrdered.me' },
    partners: { en: partnerCopy.en.heading, es: partnerCopy.es.heading },
    refunds: { en: 'Refund policy', es: 'Política de reembolso' },
    privacy: { en: 'Privacy Policy', es: 'Política de privacidad' },
    terms: { en: 'Terms of Use', es: 'Términos de uso' },
    accessibility: { en: 'Accessibility', es: 'Accesibilidad' },
  };
  if (route.id === 'about' && route.canonicalPath) {
    const es = route.locale === 'es';
    return [
      organizationJson(route.locale),
      websiteJson(route.locale),
      breadcrumbList(route, [
        { name: landing.about[es ? 'es' : 'en'], item: absoluteUrl(route.canonicalPath) },
      ]),
    ];
  }
  if (landing[route.id] && route.canonicalPath) {
    const es = route.locale === 'es';
    return [breadcrumbList(route, [
      { name: landing[route.id][es ? 'es' : 'en'], item: absoluteUrl(route.canonicalPath) },
    ])];
  }
  if (route.id === 'verify' && route.canonicalPath) {
    return [breadcrumbList(route, [
      { name: route.locale === 'es' ? 'Verificar un certificado' : 'Verify a certificate', item: absoluteUrl(route.canonicalPath) },
    ])];
  }
  return [];
}

function breadcrumbList(route, trail) {
  const es = route.locale === 'es';
  const home = es ? 'https://courtordered.me/es/' : 'https://courtordered.me/';
  const items = [{ name: es ? 'Inicio' : 'Home', item: home }, ...trail];
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((entry, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: entry.name,
      item: entry.item,
    })),
  };
}

function jsonScript(value) {
  const json = JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<script type="application/ld+json" data-seo="jsonld">${json}</script>`;
}

function publicLinks(locale, topics, pair) {
  const es = locale === 'es';
  const pages = es
    ? [
      ['/es/', 'Inicio'],
      ['/es/cursos/', 'Cursos'],
      ['/es/guias/', 'Guías'],
      ['/es/preguntas-frecuentes/', 'Preguntas frecuentes'],
      ['/es/acerca-de/', 'Acerca de'],
      ['/es/aliados/', 'Para oficinas y programas'],
      ['/es/reembolsos/', 'Reembolsos'],
      ['/es/verificar/', 'Verificar'],
      ['/es/privacidad/', 'Privacidad'],
      ['/es/terminos/', 'Términos'],
      ['/es/accesibilidad/', 'Accesibilidad'],
    ]
    : [
      ['/', 'Home'],
      ['/courses/', 'Courses'],
      ['/guides/', 'Guides'],
      ['/faq/', 'FAQ'],
      ['/about/', 'About'],
      ['/partners/', 'For offices and programs'],
      ['/refunds/', 'Refunds'],
      ['/verify/', 'Verify'],
      ['/privacy/', 'Privacy'],
      ['/terms/', 'Terms'],
      ['/accessibility/', 'Accessibility'],
    ];
  const pageLinks = pages.map(([href, label]) => `<a href="${href}">${escapeHtml(label)}</a>`).join('');
  const topicLinks = topics.map(topic => {
    const href = es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`;
    const label = es ? topic.labelEs : topic.labelEn;
    return `<a href="${href}">${escapeHtml(label)}</a>`;
  }).join('');
  const other = es
    ? `<a href="${escapeHtml(pair?.en || '/')}" lang="en" hreflang="en">English</a>`
    : `<a href="${escapeHtml(pair?.es || '/es/')}" lang="es" hreflang="es">Español</a>`;
  return `<nav aria-label="${es ? 'Principal' : 'Primary'}">${pageLinks}${topicLinks}${other}</nav>`;
}

function lengthPriceTable(topic, locale) {
  const es = locale === 'es';
  const rows = topic.courses.map(course => {
    const price = (Number(course.priceCents) / 100).toFixed(2);
    const length = es
      ? `${course.hours} ${course.hours === 1 ? 'hora' : 'horas'}`
      : `${course.hours} ${course.hours === 1 ? 'hour' : 'hours'}`;
    return `<tr><td>${escapeHtml(length)}</td><td>$${price}</td></tr>`;
  }).join('');
  return `<table><caption>${es ? 'Duración y precio a $1 por hora' : 'Length and price at $1 per hour'}</caption><thead><tr><th scope="col">${es ? 'Duración' : 'Length'}</th><th scope="col">${es ? 'Precio' : 'Price'}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function policyBody(page, locale) {
  const copy = policyCopy[page]?.[locale === 'es' ? 'es' : 'en'];
  if (!copy) return '';
  const paragraphs = copy.paragraphs.map(paragraph => {
    const refunds = /30/.test(paragraph) && /full amount paid|monto total pagado/i.test(paragraph);
    return refunds
      ? `<p id="refunds" tabindex="-1">${escapeHtml(paragraph)}</p>`
      : `<p>${escapeHtml(paragraph)}</p>`;
  }).join('');
  return paragraphs;
}

function crisisFooter(locale) {
  const es = locale === 'es';
  const text = es
    ? '¿Necesitas hablar con alguien ahora? Llama al 988 y marca 2 para español, o envía la palabra AYUDA al 988 — Veteranos: llama al 988 y marca 1, o envía un mensaje al 838255'
    : 'Need to talk to someone now? Call or text 988 — Veterans: call 988 and press 1, or text 838255';
  return `<footer><p>${escapeHtml(text)} <a href="tel:988">${es ? 'Llamar al 988' : 'Call 988'}</a> · <a href="sms:988">${es ? 'Enviar mensaje al 988' : 'Text 988'}</a> · <a href="sms:838255">${es ? 'Mensaje para veteranos al 838255' : 'Text 838255'}</a></p></footer>`;
}

const SKIP_LINK_CSS = '.skip-link{position:absolute;left:12px;top:-48px;z-index:100;background:#12263a;color:#fff;padding:10px 14px;border-radius:8px;font-weight:700;text-decoration:none}.skip-link:focus,.skip-link:focus-visible{top:12px;outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 5px #12263a}#main-content{scroll-margin-top:96px}#main-content:focus,#main-content:focus-visible{outline:none}';

function skipLinkHtml(locale) {
  const label = locale === 'es' ? 'Saltar al contenido principal' : 'Skip to main content';
  return `<style>${SKIP_LINK_CSS}</style><a class="skip-link" href="#main-content">${label}</a>`;
}

function renderPage(route, catalog = []) {
  const es = route.locale === 'es';
  const topics = sellableTopics(catalog);
  const acceptance = es ? acceptanceEs : acceptanceEn;
  const nav = route.status === 200 && route.id !== 'forgot-password' && route.id !== 'reset-password'
    ? publicLinks(route.locale, topics, route.pair)
    : '';
  if (route.id === 'not-found') {
    return renderStatusFragment({ kind: 'not-found', locale: route.locale, path: route.requestPath });
  }
  if (route.id === 'forgot-password') {
    const text = label => escapeHtml(storeText(route.locale, label));
    return `<main id="main-content" tabindex="-1"><h1>${text('Reset your password')}</h1><p>${text('Enter the email on your CourtOrdered.me account. If email delivery is available, we will send a one-hour reset link.')}</p></main>`;
  }
  if (route.id === 'reset-password') {
    return `<main id="main-content" tabindex="-1"><h1>${escapeHtml(storeText(route.locale, 'Choose a new password'))}</h1><p>${escapeHtml(pageMeta(route).description)}</p></main>`;
  }
  if (route.pending) {
    return `<main id="main-content" tabindex="-1"><h1>${es ? 'Cursos' : 'Courses'}</h1><p>${es ? 'Cargando los cursos…' : 'Loading courses…'}</p></main>`;
  }
  if (route.id === 'home') {
    const heading = es
      ? 'Cursos judiciales en línea a tu ritmo por $1 la hora'
      : 'Self-paced online court-ordered courses at $1 per hour';
    const intro = es
      ? 'CourtOrdered.me ofrece cursos en línea a tu propio ritmo por $1 la hora, en español e inglés. Es una empresa 100% propiedad de veteranos.'
      : 'CourtOrdered.me offers self-paced online courses at $1 per hour, in English and Spanish. CourtOrdered.me is 100% veteran-owned.';
    return `${nav}<main id="main-content" tabindex="-1"><h1>${heading}</h1><p>${intro}</p><p>${escapeHtml(acceptance)}</p><section><h2>${es ? 'Temas' : 'Topics'}</h2><ul>${topics.map(topic => {
      const href = es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`;
      const label = es ? topic.labelEs : topic.labelEn;
      return `<li><a href="${href}">${escapeHtml(label)}</a></li>`;
    }).join('')}</ul></section></main>`;
  }
  if (route.id === 'courses') {
    return `${nav}<main id="main-content" tabindex="-1"><h1>${es ? 'Elige tu curso' : 'Choose your course'}</h1><p>${escapeHtml(acceptance)}</p><p>${es ? 'El precio es $1 por hora de la duración que elijas.' : 'The price is $1 per hour for the length you select.'}</p><section><ul>${topics.map(topic => {
      const href = es ? `/es/cursos/${topic.slugEs}/` : `/courses/${topic.slug}/`;
      const label = es ? topic.labelEs : topic.labelEn;
      return `<li><a href="${href}">${escapeHtml(label)}</a> · ${topic.min}\u2013${topic.max} ${es ? 'horas' : 'hours'} · $1/${es ? 'hora' : 'hour'}</li>`;
    }).join('')}</ul></section></main>`;
  }
  if (route.id === 'topic' && route.topic) {
    const name = es ? route.topic.labelEs : route.topic.labelEn;
    const notice = educationNotice(route.topic.name, route.locale);
    const overview = topicOverview(route.topic.name, route.locale);
    const coursesHref = es ? '/es/cursos/' : '/courses/';
    const guideHref = guidePathForTopic(route.topic.name, route.locale);
    const guideLink = guideHref ? `<p><a href="${guideHref}">${escapeHtml(guideLinkLabel(route.locale))}</a></p>` : '';
    return `${nav}<main id="main-content" tabindex="-1"><p><a href="${coursesHref}">${es ? '← Todos los temas' : '← All course topics'}</a></p><h1>${escapeHtml(name)}</h1><p>${escapeHtml(acceptance)}</p>${notice ? `<aside class="education-notice"><p>${escapeHtml(notice)}</p></aside>` : ''}${overview ? `<p>${escapeHtml(overview)}</p>` : ''}<p>${escapeHtml(hourMatchPrompt(route.locale))}</p>${guideLink}<section>${lengthPriceTable(route.topic, route.locale)}<p>${es ? 'El precio publicado es $1 por hora. CourtOrdered.me es un proveedor educativo independiente.' : 'The listed price is $1 per hour. CourtOrdered.me is an independent education provider.'}</p></section>${courseFaqHtml(route.topic, route.locale)}${enrollmentNextStepsHtml(route.locale)}</main>`;
  }
  if (route.id === 'guides') {
    const copy = guidesIndexCopy(route.locale);
    const paths = coursePaths(route.locale);
    const cards = guideCards(route.locale).map(card => `<article><h3><a href="${card.path}">${escapeHtml(card.heading)}</a></h3><p>${escapeHtml(card.description)}</p></article>`).join('');
    return `${nav}<main id="main-content" tabindex="-1"><h1>${escapeHtml(copy.heading)}</h1><p>${escapeHtml(copy.intro)}</p><section><h2>${escapeHtml(copy.directoryHeading)}</h2>${cards}</section><section><h2>${escapeHtml(copy.coursesHeading)}</h2><p>${escapeHtml(copy.coursesIntro)}</p><p><a href="${paths.courses}">${escapeHtml(copy.allCourses)}</a> · <a href="${paths.anger}">${escapeHtml(copy.angerCourse)}</a> · <a href="${paths.theft}">${escapeHtml(copy.theftCourse)}</a> · <a href="${paths.conflict}">${escapeHtml(copy.conflictCourse)}</a> · <a href="${paths.impulse}">${escapeHtml(copy.impulseCourse)}</a> · <a href="${paths.victim}">${escapeHtml(copy.victimCourse)}</a> · <a href="${paths.life}">${escapeHtml(copy.lifeCourse)}</a> · <a href="${paths.stress}">${escapeHtml(copy.stressCourse)}</a> · <a href="${paths.communication}">${escapeHtml(copy.communicationCourse)}</a> · <a href="${paths.cognitive}">${escapeHtml(copy.cognitiveCourse)}</a> · <a href="${paths.emotional}">${escapeHtml(copy.emotionalCourse)}</a> · <a href="${paths.accountability}">${escapeHtml(copy.accountabilityCourse)}</a> · <a href="${paths.bullying}">${escapeHtml(copy.bullyingCourse)}</a> · <a href="${paths.vandalism}">${escapeHtml(copy.vandalismCourse)}</a> · <a href="${paths.gambling}">${escapeHtml(copy.gamblingCourse)}</a> · <a href="${paths.socialMedia}">${escapeHtml(copy.socialMediaCourse)}</a> · <a href="${paths.truancy}">${escapeHtml(copy.truancyCourse)}</a> · <a href="${paths.childAbuse}">${escapeHtml(copy.childAbuseCourse)}</a> · <a href="${paths.ebike}">${escapeHtml(copy.ebikeCourse)}</a> · <a href="${paths.financial}">${escapeHtml(copy.financialCourse)}</a> · <a href="${paths.relationships}">${escapeHtml(copy.relationshipsCourse)}</a></p></section></main>`;
  }
  if (guideCopy(route.id, route.locale)) {
    const copy = guideCopy(route.id, route.locale);
    const paths = coursePaths(route.locale);
    const back = `<p><a href="${paths.guides}">${es ? '← Todas las guías' : '← All guides'}</a></p>`;
    const checklist = copy.checklist
      ? `<h2>${escapeHtml(copy.checklistHeading)}</h2><p>${escapeHtml(copy.checklistIntro)}</p><ol>${copy.checklist.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ol>`
      : '';
    const sections = [
      ['howHeading', 'howBody'],
      ['hoursHeading', 'hoursBody'],
      ['confirmHeading', 'confirmBody'],
      ['formatHeading', 'formatBody'],
      ['certificateHeading', 'certificateBody'],
      ['refundHeading', 'refundBody'],
    ].map(([headingKey, bodyKey]) => copy[headingKey] ? `<h2>${escapeHtml(copy[headingKey])}</h2><p>${escapeHtml(copy[bodyKey])}</p>` : '').join('');
    const ctas = guideCtas(route.id, route.locale).map(item => `<a href="${item.href}">${escapeHtml(item.label)}</a>`).join(' · ');
    const faqs = copy.faqs.map(([question, answer]) => `<section><h3>${escapeHtml(question)}</h3><p>${escapeHtml(answer)}</p></section>`).join('');
    return `${nav}<main id="main-content" tabindex="-1">${back}<article><h1>${escapeHtml(copy.heading)}</h1><p>${escapeHtml(copy.intro)}</p><p>${escapeHtml(copy.disclaimer)}</p>${checklist}${sections}<h2>${escapeHtml(copy.ctaHeading)}</h2><p>${ctas}</p></article><section><h2>${escapeHtml(copy.faqHeading)}</h2>${faqs}</section></main>`;
  }
  if (route.id === 'faq') {
    const pairs = faqFor(route.locale, catalog);
    const heading = es ? 'Preguntas frecuentes' : 'Frequently Asked Questions';
    return `${nav}<main id="main-content" tabindex="-1"><h1>${heading}</h1><p>${escapeHtml(acceptance)}</p>${pairs.map(([question, answer]) => `<section><h2>${escapeHtml(question)}</h2><p>${escapeHtml(answer)}</p></section>`).join('')}${enrollmentNextStepsHtml(route.locale, { includeCourses: true })}</main>`;
  }
  if (route.id === 'about') {
    const paragraphs = es ? aboutEs : aboutEn;
    return `${nav}<main id="main-content" tabindex="-1"><h1>${es ? 'Acerca de CourtOrdered.me' : 'About CourtOrdered.me'}</h1><section>${paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join('')}</section></main>`;
  }
  if (route.id === 'partners') {
    const copy = partnerCopy[route.locale];
    const list = items => items.map(item => `<li>${escapeHtml(item)}</li>`).join('');
    const guide = es ? '/es/guias/como-confirmar-aceptacion-del-tribunal/' : '/guides/how-to-confirm-court-acceptance/';
    const rows = topics.map(topic => partnerRow(topic, route.locale));
    const table = rows.length
      ? `<table><thead><tr>${copy.columns.map(column => `<th scope="col">${escapeHtml(column)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr><th scope="row"><a href="${row.href}">${escapeHtml(row.name)}</a></th><td>${row.hours}</td><td>${row.price}</td></tr>`).join('')}</tbody></table>`
      : `<p>${escapeHtml(copy.empty)}</p>`;
    const course = es ? sampleCertificate.courseTitleEs : sampleCertificate.courseTitle;
    const sample = `${es ? 'Certificado de muestra' : 'Sample certificate'}: ${sampleCertificate.clientName}, ${course}, ${sampleCertificate.completionDate}, ID ${sampleCertificate.id}`;
    return `${nav}<main id="main-content" tabindex="-1"><h1>${escapeHtml(copy.heading)}</h1><p>${escapeHtml(copy.intro)}</p><section><h2>${escapeHtml(copy.stepsHeading)}</h2><ol>${list(copy.steps)}</ol><p><a href="${guide}">${escapeHtml(copy.guideLink)}</a></p></section><section><h2>${escapeHtml(copy.catalogHeading)}</h2><p>${escapeHtml(copy.catalogIntro)}</p>${table}</section><section><h2>${escapeHtml(copy.messageHeading)}</h2><blockquote>${escapeHtml(copy.message)}</blockquote></section><section><h2>${escapeHtml(copy.certificateHeading)}</h2><p>${escapeHtml(copy.certificateIntro)}</p><p>${escapeHtml(sample)}</p><h3>${escapeHtml(copy.certificateFactsHeading)}</h3><ul>${list(copy.certificateFacts)}</ul><p><a href="${es ? '/es/verificar/' : '/verify/'}">${escapeHtml(copy.verify)}</a></p></section><section><h2>${escapeHtml(copy.knowHeading)}</h2><ul>${list(copy.know)}</ul><h2>${escapeHtml(copy.contactHeading)}</h2><p>${escapeHtml(copy.contact)} <a href="mailto:support@courtordered.me">support@courtordered.me</a></p></section></main>`;
  }
  if (route.id === 'refunds') {
    return `${nav}<main id="main-content" tabindex="-1"><h1>${es ? 'Política de reembolso' : 'Refund policy'}</h1><section><p>${escapeHtml(acceptance)}</p><p>${escapeHtml(es ? refundParagraphEs : refundParagraphEn)}</p></section></main>`;
  }
  if (route.id === 'verify') {
    return `${nav}<main id="main-content" tabindex="-1"><h1>${es ? 'Verificar un certificado' : 'Verify a certificate'}</h1><p>${escapeHtml(acceptance)}</p><p>${es ? 'Ingresa el ID del certificado para confirmar el curso, las horas y la fecha de finalización.' : 'Enter a certificate ID to confirm the course, hours, and completion date.'}</p></main>`;
  }
  if (route.id === 'privacy' || route.id === 'terms' || route.id === 'accessibility') {
    const copy = policyCopy[route.id][es ? 'es' : 'en'];
    return `${nav}<main id="main-content" tabindex="-1"><h1>${escapeHtml(copy.title)}</h1><p>${es ? 'Actualizado' : 'Updated'} ${escapeHtml(copy.updated)}</p><p>${escapeHtml(acceptance)}</p><section>${policyBody(route.id, route.locale)}</section></main>`;
  }
  return renderStatusFragment({ kind: 'not-found', locale: route.locale, path: route.requestPath });
}

export function renderBody(route, catalog = []) {
  const body = renderPage(route, catalog);
  if (route.id === 'not-found') return body;
  const skip = skipLinkHtml(route.locale);
  if (route.id === 'forgot-password' || route.id === 'reset-password') return skip + body;
  return skip + body + crisisFooter(route.locale);
}

function shareImage(locale) {
  return locale === 'es'
    ? { url: 'https://courtordered.me/og-share-es.png', alt: 'CourtOrdered.me — Cursos en línea a tu ritmo · $1 por hora · 100% propiedad de veteranos' }
    : { url: 'https://courtordered.me/og-share.png', alt: 'CourtOrdered.me — Self-Paced Online Courses · $1/Hour · 100% Veteran-Owned' };
}

function headTags(route, meta, catalog = []) {
  const share = shareImage(route.locale);
  const tags = [`<meta name="description" content="${escapeHtml(meta.description)}" data-seo="description">`];
  if (route.robots) tags.push(`<meta name="robots" content="${escapeHtml(route.robots)}" data-seo="robots">`);
  else if (route.status === 200) tags.push('<meta name="robots" content="index,follow" data-seo="robots">');
  tags.push('<link rel="describedby" href="https://courtordered.me/llms.txt" data-seo="llms">');
  tags.push('<link rel="sitemap" type="application/xml" href="https://courtordered.me/sitemap.xml" data-seo="sitemap">');
  if (route.canonicalPath) {
    const canonical = absoluteUrl(route.canonicalPath);
    tags.push(`<link rel="canonical" href="${escapeHtml(canonical)}" data-seo="canonical">`);
    tags.push(`<meta property="og:url" content="${escapeHtml(canonical)}" data-seo="og">`);
  }
  if (route.pair) {
    const en = absoluteUrl(route.pair.en);
    const es = absoluteUrl(route.pair.es);
    tags.push(`<link rel="alternate" hreflang="en" href="${escapeHtml(en)}" data-seo="hreflang">`);
    tags.push(`<link rel="alternate" hreflang="es" href="${escapeHtml(es)}" data-seo="hreflang">`);
    tags.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(en)}" data-seo="hreflang">`);
    tags.push(`<meta property="og:locale:alternate" content="${route.locale === 'es' ? 'en_US' : 'es_ES'}" data-seo="og">`);
  }
  tags.push(`<meta property="og:type" content="${guideCopy(route.id, route.locale) ? 'article' : 'website'}" data-seo="og">`);
  tags.push(`<meta property="og:site_name" content="CourtOrdered.me" data-seo="og">`);
  tags.push(`<meta property="og:title" content="${escapeHtml(meta.title)}" data-seo="og">`);
  tags.push(`<meta property="og:description" content="${escapeHtml(meta.description)}" data-seo="og">`);
  tags.push(`<meta property="og:locale" content="${route.locale === 'es' ? 'es_ES' : 'en_US'}" data-seo="og">`);
  tags.push('<link rel="icon" href="/favicon.svg" type="image/svg+xml" data-seo="icon">');
  tags.push('<link rel="icon" href="/favicon.ico" sizes="any" data-seo="icon">');
  tags.push('<link rel="apple-touch-icon" href="/icon-192.png" data-seo="icon">');
  tags.push(`<meta property="og:image" content="${escapeHtml(share.url)}" data-seo="og">`);
  tags.push(`<meta property="og:image:alt" content="${escapeHtml(share.alt)}" data-seo="og">`);
  tags.push('<meta property="og:image:width" content="1200" data-seo="og">');
  tags.push('<meta property="og:image:height" content="630" data-seo="og">');
  tags.push('<meta name="twitter:card" content="summary_large_image" data-seo="twitter">');
  tags.push(`<meta name="twitter:title" content="${escapeHtml(meta.title)}" data-seo="twitter">`);
  tags.push(`<meta name="twitter:description" content="${escapeHtml(meta.description)}" data-seo="twitter">`);
  tags.push(`<meta name="twitter:image" content="${escapeHtml(share.url)}" data-seo="twitter">`);
  for (const block of jsonLdBlocks(route, catalog)) tags.push(jsonScript(block));
  return tags.join('');
}

function neutralCatalogCourse(course) {
  if (!course || typeof course !== 'object') return course;
  const title = regulatedDisplayLabel(course.title);
  const category = regulatedDisplayLabel(course.category);
  if (title === course.title && category === course.category) return course;
  return { ...course, title, category };
}

export function embedCatalog(catalog = []) {
  const seenPlanned = new Set();
  const embedded = [];
  for (const course of catalog) {
    const placeholder = course && course.sellable !== true && (
      course.planned === true || course.status === 'planned' || String(course.id || '').startsWith('plan-')
    );
    if (!placeholder) {
      embedded.push(neutralCatalogCourse(course));
      continue;
    }
    const shown = neutralCatalogCourse(course);
    const key = String(shown.category || shown.title || shown.id);
    if (seenPlanned.has(key)) continue;
    seenPlanned.add(key);
    const stub = {
      id: shown.id,
      title: shown.title,
      category: shown.category,
      description: shown.description,
      slug: slugify(shown.category || shown.title || ''),
      status: 'planned',
      planned: true,
      sellable: false,
    };
    if (course.titleEs) stub.titleEs = course.titleEs;
    if (course.descriptionEs) stub.descriptionEs = course.descriptionEs;
    if (course.regulated === true) stub.regulated = true;
    embedded.push(stub);
  }
  return embedded;
}

export function injectDocument(shell, route, catalog = [], options = {}) {
  const meta = pageMeta(route);
  const lang = route.locale === 'es' ? 'es' : 'en';
  let html = String(shell || '');
  const clarityTags = typeof options.clarityTags === 'string' ? options.clarityTags : '';
  if (!/<html\b/i.test(html)) {
    html = '<!doctype html><html><head></head><body><div id="root"></div></body></html>';
  }
  html = html.replace(/\s+translate="no"/gi, '');
  html = html.replace(/<meta\b[^>]*name=["']google["'][^>]*>/gi, '');
  html = html.replace(/<html\b([^>]*)>/i, (_match, attrs) => {
    const cleaned = String(attrs || '').replace(/\s+lang="[^"]*"/ig, '');
    return `<html lang="${lang}"${cleaned}>`;
  });
  if (!/<head\b/i.test(html)) html = html.replace(/<html\b[^>]*>/i, match => match + '<head></head>');
  if (/<title>[\s\S]*?<\/title>/i.test(html)) html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(meta.title)}</title>`);
  else html = html.replace(/<head\b[^>]*>/i, match => `${match}<title>${escapeHtml(meta.title)}</title>`);
  const catalogJson = JSON.stringify(embedCatalog(catalog)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const head = headTags(route, meta, catalog);
  const alertMeta = `<meta name="co-error-alerts" content="${options.alerts === true ? 'on' : 'off'}">`;
  html = html.replace(/<\/head>/i, () => `${head}${alertMeta}${clarityTags}<script id="initial-catalog" type="application/json">${catalogJson}</script></head>`);
  const body = renderBody(route, catalog);
  if (/<div id="root">[\s\S]*?<\/div>/.test(html)) {
    html = html.replace(/<div id="root">[\s\S]*?<\/div>/, () => `<div id="root">${body}</div>`);
  } else {
    html = html.replace(/<body\b[^>]*>/i, match => `${match}<div id="root">${body}</div>`);
  }
  return html;
}

const ROBOTS_AGENTS = [
  '*',
  'Googlebot',
  'Bingbot',
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'anthropic-ai',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
];

const ROBOTS_RULES = [
  'Allow: /',
  'Disallow: /api',
  'Disallow: /api/',
  'Disallow: /forgot-password',
  'Disallow: /reset-password',
  'Disallow: /es/olvide-mi-contrasena',
  'Disallow: /es/restablecer-contrasena',
  'Disallow: /*?*order=',
  'Disallow: /*?*library=',
  'Disallow: /*?*checkout=',
  'Disallow: /*?*google=',
];

export function renderRobots() {
  const groups = ROBOTS_AGENTS.map(agent => [`User-agent: ${agent}`, ...ROBOTS_RULES].join('\n'));
  return `${groups.join('\n\n')}\nSitemap: https://courtordered.me/sitemap.xml\n`;
}

export const SITEMAP_LASTMOD = '2026-12-28';

// When the text, links or structured data of a page last changed. Search engines
// ignore these dates once they are wrong, so change the entry with the page.
const COURSE_PAGES_LASTMOD = '2026-12-30';
const SPANISH_GUIDES_LASTMOD = '2026-12-31';
const PAGE_LASTMOD = {
  '/': '2026-12-29',
  '/es/': '2026-12-29',
  '/about/': '2026-12-29',
  '/es/acerca-de/': '2026-12-29',
  '/partners/': '2026-12-29',
  '/es/aliados/': '2026-12-30',
  '/faq/': '2026-12-30',
  '/es/preguntas-frecuentes/': '2026-12-30',
  '/refunds/': '2026-12-30',
  '/es/reembolsos/': '2026-12-30',
  '/terms/': '2026-12-30',
  '/es/terminos/': '2026-12-30',
  '/es/accesibilidad/': '2026-12-31',
  '/privacy/': '2027-01-02',
  '/es/privacidad/': '2027-01-02',
};

export function pageLastmod(pathname) {
  if (Object.hasOwn(PAGE_LASTMOD, pathname)) return PAGE_LASTMOD[pathname];
  if (/^\/(courses|es\/cursos)\/[^/]+\/$/.test(pathname)) return COURSE_PAGES_LASTMOD;
  if (/^\/es\/guias\/[^/]+\/$/.test(pathname)) return SPANISH_GUIDES_LASTMOD;
  return SITEMAP_LASTMOD;
}

export function renderSitemap(catalog = []) {
  const urls = sitemapPairs(catalog).flatMap(pair => [pair.en, pair.es].map(loc => ({ loc, pair })));
  const body = urls.map(({ loc, pair }) => {
    const links = [
      `    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(absoluteUrl(pair.en))}"/>`,
      `    <xhtml:link rel="alternate" hreflang="es" href="${escapeXml(absoluteUrl(pair.es))}"/>`,
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(absoluteUrl(pair.en))}"/>`,
    ].join('\n');
    return `  <url>\n    <loc>${escapeXml(absoluteUrl(loc))}</loc>\n    <lastmod>${pageLastmod(loc)}</lastmod>\n${links}\n  </url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${body}\n</urlset>\n`;
}

export function syncDocumentHead(route, catalog = []) {
  if (typeof document === 'undefined' || !route) return;
  document.documentElement.lang = route.locale === 'es' ? 'es' : 'en';
  const meta = pageMeta(route);
  document.title = meta.title;
  document.querySelectorAll('[data-seo]').forEach(node => node.remove());
  const wrapper = document.createElement('div');
  wrapper.innerHTML = headTags(route, meta, catalog);
  while (wrapper.firstChild) document.head.appendChild(wrapper.firstChild);
  const root = document.getElementById('root');
  if (root && route.pending) return;
  if (root && !root.childElementCount) root.innerHTML = renderBody(route, catalog);
}

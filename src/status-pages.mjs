import { localeFromPath, normalizePath, staticRoute } from './site-routes.mjs';

const FONT = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap';

const CRISIS = {
  en: {
    text: 'Need to talk to someone now? Call or text 988 — Veterans: call 988 and press 1, or text 838255',
    call: 'Call 988',
    text988: 'Text 988',
    veterans: 'Text 838255',
  },
  es: {
    text: '¿Necesitas hablar con alguien ahora? Llama al 988 y marca 2 para español, o envía la palabra AYUDA al 988 — Veteranos: llama al 988 y marca 1, o envía un mensaje al 838255',
    call: 'Llamar al 988',
    text988: 'Enviar mensaje al 988',
    veterans: 'Mensaje para veteranos al 838255',
  },
};

const COPY = {
  oops: {
    en: {
      eyebrow: 'Oops',
      title: 'Something went wrong',
      lead: "An error report was automatically sent to our team, and we're working on fixing it as soon as we can. If you need help, email support@courtordered.me and include this reference ID.",
      leadOffline: 'Our team can use this reference ID to look into it. If you need help, email support@courtordered.me and include this reference ID.',
      leadPending: 'We are sending an error report to our team now.',
      leadFailed: 'We could not send the error report automatically. Email support@courtordered.me and include this reference ID.',
      reference: 'Reference ID:',
      retry: 'Try again',
      reload: 'Reload',
      home: 'Back to home',
      documentTitle: 'Something went wrong · CourtOrdered.me',
    },
    es: {
      eyebrow: 'Ups',
      title: 'Algo salió mal',
      lead: 'Enviamos automáticamente un informe del error a nuestro equipo y estamos trabajando para corregirlo lo antes posible. Si necesitas ayuda, escribe a support@courtordered.me e incluye este ID de referencia.',
      leadOffline: 'Nuestro equipo puede usar este ID de referencia para revisarlo. Si necesitas ayuda, escribe a support@courtordered.me e incluye este ID de referencia.',
      leadPending: 'Estamos enviando un informe del error a nuestro equipo.',
      leadFailed: 'No pudimos enviar el informe del error automáticamente. Escribe a support@courtordered.me e incluye este ID de referencia.',
      reference: 'ID de referencia:',
      retry: 'Intentar de nuevo',
      reload: 'Recargar',
      home: 'Volver al inicio',
      documentTitle: 'Algo salió mal · CourtOrdered.me',
    },
  },
  maintenance: {
    en: {
      eyebrow: 'Please check back soon',
      title: 'Under maintenance',
      lead: 'CourtOrdered.me is temporarily unavailable while we make improvements. Please try again in a few minutes. If you were signed in and taking a course, your progress stays on your account.',
      retry: 'Try again',
      home: 'Back to home',
      documentTitle: 'Under maintenance · CourtOrdered.me',
    },
    es: {
      eyebrow: 'Vuelve en unos minutos',
      title: 'En mantenimiento',
      lead: 'CourtOrdered.me no está disponible temporalmente mientras hacemos mejoras. Vuelve a intentarlo en unos minutos. Si habías iniciado sesión y estabas en un curso, tu avance sigue en tu cuenta.',
      retry: 'Intentar de nuevo',
      home: 'Volver al inicio',
      documentTitle: 'En mantenimiento · CourtOrdered.me',
    },
  },
  'not-found': {
    en: {
      eyebrow: '404',
      title: "We can't find that page",
      lead: 'That link may be out of date, or the page may have moved. You can go home, browse courses, or read the FAQ.',
      home: 'Home',
      browse: 'Browse courses',
      faq: 'FAQ',
      documentTitle: "We can't find that page · CourtOrdered.me",
    },
    es: {
      eyebrow: '404',
      title: 'No encontramos esa página',
      lead: 'Es posible que el enlace esté desactualizado o que la página se haya movido. Puedes ir al inicio, explorar los cursos o leer las preguntas frecuentes.',
      home: 'Inicio',
      browse: 'Explorar cursos',
      faq: 'Preguntas frecuentes',
      documentTitle: 'No encontramos esa página · CourtOrdered.me',
    },
  },
  rejected: {
    en: {
      eyebrow: 'Request not completed',
      title: "We couldn't complete that request",
      lead: 'Something about this request was not accepted. You can try again or return home. If you need help, email support@courtordered.me.',
      retry: 'Try again',
      home: 'Back to home',
      documentTitle: "We couldn't complete that request · CourtOrdered.me",
    },
    es: {
      eyebrow: 'Solicitud no completada',
      title: 'No pudimos completar esa solicitud',
      lead: 'No aceptamos esta solicitud. Puedes intentarlo de nuevo o volver al inicio. Si necesitas ayuda, escribe a support@courtordered.me.',
      retry: 'Intentar de nuevo',
      home: 'Volver al inicio',
      documentTitle: 'No pudimos completar esa solicitud · CourtOrdered.me',
    },
  },
};

export const STATUS_PAGE_CSS = `
.status-document{position:relative;min-height:100vh;display:flex;flex-direction:column;background:radial-gradient(900px 420px at 8% -12%, rgba(13,115,119,.16), transparent 58%), #f6f8fa;color:#12263a}
.skip-link{position:absolute;left:12px;top:-48px;z-index:100;background:#12263a;color:#fff;padding:10px 14px;border-radius:8px;font-weight:700;text-decoration:none}
.skip-link:focus,.skip-link:focus-visible{top:12px;outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 5px #12263a}
#main-content{scroll-margin-top:24px}
#main-content:focus,#main-content:focus-visible{outline:none}
.status-root,.status-root *{box-sizing:border-box}
.status-root{font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#12263a;line-height:1.55}
.status-top{display:flex;align-items:center;justify-content:space-between;gap:16px;width:min(1120px,100%);margin:0 auto;padding:22px 24px}
.status-brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:20px;letter-spacing:-.02em;color:#12263a;text-decoration:none}
.status-mark{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#12263a 0%,#0d7377 100%);display:grid;place-items:center;color:#fff;flex:none}
.status-dot{color:#0d7377}
.status-lang{display:inline-flex;align-items:center;gap:4px;border:1px solid #e2e8f0;border-radius:999px;padding:4px;background:#fff}
.status-lang a{display:inline-flex;align-items:center;min-height:44px;color:#5d6d84;text-decoration:none;font-size:13px;font-weight:700;padding:0 14px;border-radius:999px}
.status-lang a[aria-current="page"]{background:#12263a;color:#fff}
.status-main{flex:1;width:min(760px,100%);margin:0 auto;padding:12px 24px 64px}
.status-card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;box-shadow:0 10px 28px rgba(18,38,58,.08);padding:40px 40px 32px}
.status-eyebrow{margin:0 0 10px;font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#0d7377}
.status-card h1{margin:0 0 14px;font-size:40px;line-height:1.15;letter-spacing:-.03em;color:#12263a}
.status-lead{margin:0 0 18px;font-size:17px;line-height:1.6;color:#334155}
.status-ref{display:block;margin:0 0 22px;padding:12px 14px;border-radius:12px;background:#ebf5f5;color:#12263a;font-size:14px}
.status-ref-label{display:block;margin:0 0 4px;font-weight:700}
.status-ref code{display:block;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;overflow-wrap:anywhere;word-break:normal}
.status-actions,.status-links{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 18px}
.status-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 22px;border-radius:999px;border:1px solid #e2e8f0;background:#fff;color:#12263a;font-weight:700;font-size:15px;font-family:inherit;text-decoration:none;cursor:pointer}
.status-btn-primary{background:#0d7377;border-color:#0d7377;color:#fff}
.status-btn:focus-visible,.status-brand:focus-visible,.status-lang a:focus-visible,.status-support a:focus-visible,.status-crisis a:focus-visible{outline:3px solid #0d7377;outline-offset:3px}
.status-support{margin:0;font-size:15px;color:#334155}
.status-support a,.status-crisis a{color:#0d7377;font-weight:700}
.status-foot{border-top:1px solid #e2e8f0;background:#f6f8fa;padding:28px 24px 36px}
.status-crisis{width:min(1120px,100%);margin:0 auto;color:#12263a;font-size:15px;line-height:1.5}
.status-embedded{background:transparent}
.status-embedded .status-card{margin-top:8px}
@media (max-width:640px){
  .status-top,.status-main,.status-foot{padding-left:16px;padding-right:16px}
  .status-top{align-items:flex-start;flex-wrap:wrap}
  .status-card{padding:28px 20px}
  .status-card h1{font-size:32px}
  .status-actions,.status-links{flex-direction:column}
  .status-btn{width:100%}
}
`.trim();

const MARK = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L3 7v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5z"></path><path d="M9 12l2 2 4-4"></path></svg>';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function homePath(locale) {
  return locale === 'es' ? '/es/' : '/';
}

export function coursesPath(locale) {
  return locale === 'es' ? '/es/cursos/' : '/courses/';
}

export function faqPath(locale) {
  return locale === 'es' ? '/es/preguntas-frecuentes/' : '/faq/';
}

export function safeStatusPath(value) {
  let raw = String(value ?? '/').split('?')[0].split('#')[0];
  try {
    raw = decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return '/';
  }
  if (!raw || /\\|[\u0000-\u001f\u007f]/.test(raw) || /%(?:2f|5c|09|0a)/i.test(raw)) return '/';
  const collapsed = raw.replace(/^[/\\]+/, '/');
  if (!collapsed.startsWith('/') || collapsed.includes('//') || collapsed.includes('\\') || collapsed.includes(':') || collapsed.includes('@')) return '/';
  const path = normalizePath(collapsed);
  if (!path.startsWith('/') || path.startsWith('//')) return '/';
  return path;
}

export function pathForLocale(pathname, locale) {
  const path = safeStatusPath(pathname);
  const bare = path === '/es' ? '/' : path.startsWith('/es/') ? (path.slice(3) || '/') : path;
  if (locale === 'es') return bare === '/' ? '/es/' : '/es' + bare;
  return bare || '/';
}

function languageHref(pathname, locale, kind) {
  const target = pathForLocale(pathname, locale);
  if (kind !== 'not-found') return target;
  if (staticRoute(target)) return target;
  return homePath(locale);
}

export function statusLocale(pathname) {
  return localeFromPath(pathname) === 'es' ? 'es' : 'en';
}

export function statusModel({ kind = 'oops', locale = 'en', path = '/', refId = '', reportState = 'sent', alerts = false, alerted } = {}) {
  const lang = locale === 'es' ? 'es' : 'en';
  const pageKind = COPY[kind] ? kind : 'oops';
  const copy = COPY[pageKind][lang];
  const crisis = CRISIS[lang];
  const current = pathForLocale(path, lang);
  const lead = pageKind !== 'oops'
    ? copy.lead
    : !alerts
      ? copy.leadOffline
      : reportState === 'pending'
        ? copy.leadPending
        : reportState === 'failed'
          ? copy.leadFailed
          : alerted === false
            ? copy.leadOffline
            : copy.lead;
  const actions = pageKind === 'not-found'
    ? [
      { href: homePath(lang), label: copy.home, primary: true },
      { href: coursesPath(lang), label: copy.browse },
      { href: faqPath(lang), label: copy.faq },
    ]
    : [
      { href: current, label: copy.retry, primary: true, retry: true },
      pageKind === 'oops' ? { href: current, label: copy.reload, reload: true } : null,
      { href: homePath(lang), label: copy.home },
    ].filter(Boolean);
  return {
    kind: pageKind,
    lang,
    copy,
    crisis,
    lead,
    refId,
    actions,
    current,
    home: homePath(lang),
    support: 'support@courtordered.me',
    languages: [
      { href: languageHref(path, 'en', pageKind), label: 'English', current: lang === 'en', lang: 'en' },
      { href: languageHref(path, 'es', pageKind), label: 'Español', current: lang === 'es', lang: 'es' },
    ],
  };
}

function crisisHtml(crisis) {
  return `<p class="status-crisis">${escapeHtml(crisis.text)} <a href="tel:988">${escapeHtml(crisis.call)}</a> · <a href="sms:988">${escapeHtml(crisis.text988)}</a> · <a href="sms:838255">${escapeHtml(crisis.veterans)}</a></p>`;
}

function cardHtml(model) {
  const actions = model.kind === 'not-found'
    ? `<nav class="status-links" aria-label="${model.lang === 'es' ? 'Enlaces útiles' : 'Helpful links'}">${model.actions.map(action => `<a class="status-btn${action.primary ? ' status-btn-primary' : ''}" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`).join('')}</nav>`
    : `<div class="status-actions">${model.actions.map(action => `<a class="status-btn${action.primary ? ' status-btn-primary' : ''}" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`).join('')}</div>`;
  const reference = model.kind === 'oops' && model.refId
    ? `<p class="status-ref"><span class="status-ref-label">${escapeHtml(model.copy.reference)}</span><code>${escapeHtml(model.refId)}</code></p>`
    : '';
  return `<article class="status-card"><p class="status-eyebrow">${escapeHtml(model.copy.eyebrow)}</p><h1 tabindex="-1">${escapeHtml(model.copy.title)}</h1><p class="status-lead">${escapeHtml(model.lead)}</p>${reference}${actions}<p class="status-support"><a href="mailto:${model.support}">${model.support}</a></p></article>`;
}

export function renderStatusFragment(options) {
  const model = statusModel(options);
  const languages = model.languages.map(language => `<a href="${escapeHtml(language.href)}" lang="${language.lang}"${language.current ? ' aria-current="page"' : ''}>${escapeHtml(language.label)}</a>`).join('');
  const skip = model.lang === 'es' ? 'Saltar al contenido principal' : 'Skip to main content';
  return `<div class="status-root status-document" data-status="${escapeHtml(model.kind)}" lang="${model.lang}"><link rel="stylesheet" href="${FONT}"><style>${STATUS_PAGE_CSS}</style><a class="skip-link" href="#main-content">${skip}</a><header class="status-top"><a class="status-brand" href="${escapeHtml(model.home)}"><span class="status-mark">${MARK}</span><span>CourtOrdered<span class="status-dot">.me</span></span></a><nav class="status-lang" aria-label="${model.lang === 'es' ? 'Idioma' : 'Language'}">${languages}</nav></header><main id="main-content" tabindex="-1" class="status-main">${cardHtml(model)}</main><footer class="status-foot">${crisisHtml(model.crisis)}</footer></div>`;
}

export function renderStatusPage(options) {
  const model = statusModel(options);
  const fragment = renderStatusFragment(options);
  const alerts = options.alerts === true ? 'on' : 'off';
  return `<!doctype html><html lang="${model.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="co-error-alerts" content="${alerts}"><title>${escapeHtml(model.copy.documentTitle)}</title><link rel="stylesheet" href="${FONT}"></head><body>${fragment}</body></html>`;
}

export function clientTestCrashRequested(doc = globalThis.document, href = globalThis.location?.href) {
  if (!doc?.querySelector || !href) return false;
  const meta = doc.querySelector('meta[name="co-test-hooks"]');
  if (!meta || meta.content !== 'enabled') return false;
  try {
    return new URL(href, 'http://127.0.0.1').searchParams.get('clientError') === '1';
  } catch {
    return false;
  }
}

export function maintenanceAssetPath(pathname) {
  const path = normalizePath(String(pathname || '/').replace(/\\/g, '/'));
  if (path === '/api' || path.startsWith('/api/')) return false;
  if (path === '/robots.txt' || path === '/sitemap.xml' || path === '/llms.txt' || path === '/llms-full.txt' || path.startsWith('/assets/')) return true;
  return /\.(?:js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|map|webmanifest|txt|xml)$/i.test(path);
}

export function randomReferenceId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try { return crypto.randomUUID(); } catch { /* Older browsers can lack randomUUID. */ }
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

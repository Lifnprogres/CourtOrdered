import { isPurchasable } from './catalog-display.mjs';
import { localizeLesson, localizeCourseTitle } from './lesson-language.mjs';
import { checkoutCourseTitle, coursePriceCents } from './pricing.mjs';
import { AboutPage, FaqPage, NotFoundPage, RefundPage } from './PublicPages.jsx';
import { PartnerPage } from './PartnerPage.jsx';
import { GuidePage, GuidesIndexPage } from './Guides.jsx';
import { ErrorBoundary } from './StatusPages.jsx';
import { clientTestCrashRequested } from './status-pages.mjs';
import { documentId, localeFromPath, pageFromLocation, publicTopicPath, siblingUrl } from './public-routes.js';
import { classifyDocument, syncDocumentHead } from './public-seo.mjs';
import { zelleLocale } from './zelle-copy.mjs';
import { customHourDraft } from './hour-copy.mjs';
import { clarifyRefundError } from './refund-evidence.mjs';
import Policies from './Policies.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import planned from './catalog.json';
import trialCourse from './course.json';
import Narration from './Narration.jsx';
import Storefront from './Storefront.jsx';
import { storeText } from './store-language.js';
import { CourtOrderFields } from './CourtOrderFields.jsx';
import { CourseStateAdmin } from './CourseStateAdmin.jsx';
import { blockedCourseLine, cancelledOrderNotice, normalizeStateCode, otherUnpaidLine, repeatPurchase } from './course-state-gate.mjs';
import { ClientPortal } from './design/client/ClientPortal.jsx';
import { AdminPortal } from './design/admin/AdminPortal.jsx';
import { BrandLogoIcon, SearchIcon, BookIcon, HeadphonesIcon, OfficialSealSvg } from './design/shared/Icons.jsx';
import { adminCourseFromApi, adminCourseToApi, clientOrder, certificateFromApi, commitRevisionRefresh, money } from './design/adapters.js';
import { certificateDisplayLocale, certificateLookupAddress, spanishCourseTitle, verifyCertificateLocale } from './certificate-public.mjs';
import { clarityAllowedBrowserLocation, privateClarityUrl } from './clarity.mjs';
import './design/portals.css';
import './design/store.css';
import './design/integration.css';

if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
  navigator.serviceWorker.getRegistrations().then(registrations => {
    for (const registration of registrations) void registration.unregister();
  }).catch(() => {});
}

const categories = [...new Set(planned.map(course => course.category))];
const categoryFor = course => course.category || categories.find(name => course.title.toLowerCase().includes(name.toLowerCase())) || 'Life Skills';
const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const CHECKOUT_KEY = 'courtordered-checkout';
const TRIAL_KEY = 'courtordered-trial';

function readStoredCheckout() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) || 'null');
    if (!saved || typeof saved.courseId !== 'string' || !['stripe', 'zelle', 'paypal'].includes(saved.method)) return null;
    return saved;
  } catch {
    return null;
  }
}

function rememberCheckout(courseId, method) {
  try { sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ courseId, method })); } catch { /* The in-memory sign-in intent still covers this tab. */ }
}

function clearStoredCheckout() {
  try { sessionStorage.removeItem(CHECKOUT_KEY); } catch { /* ignore */ }
}

function readTrialProgress() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TRIAL_KEY) || 'null');
    const index = saved?.index;
    const elapsed = saved?.elapsed;
    if (!Number.isInteger(index) || index < 0 || index >= trialCourse.lessons.length) return { index: 0, elapsed: 0 };
    if (!Number.isInteger(elapsed) || elapsed < 0 || elapsed > 15) return { index, elapsed: 0 };
    return { index, elapsed };
  } catch {
    return { index: 0, elapsed: 0 };
  }
}

function clearTrialProgress() {
  try { sessionStorage.removeItem(TRIAL_KEY); } catch { /* ignore */ }
}

async function api(path, body, signal) {
  let response;
  try {
    const options = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    response = await fetch('/api/' + path, { ...options, signal });
  } catch {
    throw new Error('The connection failed. Check your network and try again.');
  }
  let data;
  try {
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('not-json');
    data = await response.json();
  } catch {
    console.error('Invalid API response', { endpoint: path.split('/')[0].split('?')[0], status: response.status });
    if (response.status === 413) throw new Error('This file is larger than 10 MB. Choose a smaller PDF or photo and try again.');
    throw new Error('The service is temporarily unavailable. Please try again.');
  }
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed'), { courseId: data.courseId });
  return data;
}

const fetchReport = range => api('admin/report?range=' + range);

function AccountMenu({ me, googleEnabled, locale, openPortal, onSignOut }) {
  const t = label => storeText(locale, label);
  const menu = useRef(null);
  const name = me.name?.trim().split(/\s+/)[0] || t('there');
  useEffect(() => {
    const closeOutside = event => {
      if (menu.current?.open && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);
  const close = () => { menu.current.open = false; };
  return <details className="header-account" ref={menu} onKeyDown={event => {
    if (event.key === 'Escape' && menu.current.open) {
      close();
      menu.current.querySelector('summary').focus();
    }
  }}>
    <summary className="header-account-toggle">
      {t('Hi, {name}!').replace('{name}', () => name)} <span aria-hidden="true" className="account-chevron" />
    </summary>
    <div className="header-account-panel">
      <button type="button" onClick={() => { close(); openPortal('billing'); }}>{t('Billing information')}</button>
      {me.googleLinked ? <span>{t('Google account linked')}</span> : googleEnabled
        ? <a href={'/api/auth/google?link=1' + (locale === 'es' ? '&lang=es' : '')} target="_self">{t('Link Google account')}</a>
        : <span>{t('Google linking unavailable')}</span>}
      <button type="button" disabled>{t('Link Apple account')} · {t('Coming soon')}</button>
      <button type="button" onClick={() => { close(); onSignOut(); }}>{t('Sign out')}</button>
    </div>
  </details>;
}

// After a page opens inside the site, focus goes to its heading so a screen reader announces it.
// Focus that is already in the new page or in a dialog stays where it is.
function focusPageHeading() {
  const main = document.getElementById('main-content');
  const active = document.activeElement;
  if (!main || main.contains(active) || active?.closest('[role="dialog"], dialog')) return;
  const target = main.querySelector('h1') ?? main;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
}

function skipToMainContent(event) {
  const main = document.getElementById('main-content');
  if (!main) return;
  event.preventDefault();
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus();
  main.scrollIntoView({ block: 'start' });
}

function SkipLink({ locale }) {
  return <a className="skip-link" href="#main-content" onClick={skipToMainContent}>{storeText(locale, 'Skip to main content')}</a>;
}

function Header({ locale, setLocale, enHref, esHref, query, onSearch, me, googleEnabled, browse, openPortal, openAdmin, onVerify, onSignIn, onSignOut }) {
  const t = label => storeText(locale, label);
  const search = <div className="search-wrap"><SearchIcon /><input className="search-input" type="search" data-clarity-mask="true" aria-label={t('Search courses')} placeholder={t('Search courses')} value={query} onChange={onSearch} /></div>;
  return <header className="site-header no-print">
    <div className="container header-inner">
      <button className="brand design-reset" onClick={browse}><span className="brand-mark"><BrandLogoIcon /></span><span>CourtOrdered<span className="dot">.me</span></span></button>
      {search}
      <div className="header-actions">
        <div className="lang-toggle" aria-label={t('Language')} role="group">
          <a href={enHref || '/'} className={'lang-btn' + (locale === 'en' ? ' active' : '')} hrefLang="en" lang="en" aria-current={locale === 'en' ? 'page' : undefined} onClick={event => { event.preventDefault(); setLocale('en'); }}>English</a>
          <a href={esHref || '/es/'} className={'lang-btn' + (locale === 'es' ? ' active' : '')} hrefLang="es" lang="es" aria-current={locale === 'es' ? 'page' : undefined} onClick={event => { event.preventDefault(); setLocale('es'); }}>Español</a>
        </div>
        {me ? <><button className="link-action" onClick={() => openPortal('classes')}>{t('Library')}</button><button className="link-action" onClick={() => openPortal('certificates')}>{t('Certificates')}</button>{me.admin && <button className="link-action" onClick={openAdmin}>{t("Admin")}</button>}<AccountMenu me={me} googleEnabled={googleEnabled} locale={locale} openPortal={openPortal} onSignOut={onSignOut} /></> :
          <button className="btn-signin" onClick={onSignIn}>{t('Sign in')}</button>}
      </div>
    </div>
    <div className="container mobile-search-row">{search}</div>
    <div className="container verify-link"><a className="link-action" href={siblingUrl('/verify/', '', '', locale)} onClick={event => { event.preventDefault(); onVerify(); }}>{t('Verify')}</a></div>
  </header>;
}

function Certificate({ cert, locale, pageLocale, caseNumber }) {
  const t = label => storeText(locale, label);
  const gloss = text => locale === 'es' ? <span className="cert-gloss" lang="en">{text}</span> : null;
  const courseName = spanishCourseTitle({ title: cert.title, titleEs: cert.titleEs, category: cert.category });
  const englishInSpanishUi = locale !== 'es' && pageLocale === 'es';
  return <div className={'certificate-printable' + (locale === 'es' ? ' certificate-bilingual' : '')} lang={englishInSpanishUi ? 'en' : undefined}>
    <div className="certificate-inner-frame"><OfficialSealSvg locale={locale} /><h2>{locale === 'es' ? <span lang="es">{cert.demo ? t("Sample Certificate") : t("Certificate of Completion")}</span> : (cert.demo ? t("Sample Certificate") : t("Certificate of Completion"))}{gloss(cert.demo ? 'Sample Certificate' : 'Certificate of Completion')}</h2>
      <p>{locale === 'es' ? <span lang="es">{cert.demo ? t("Demonstration only · no instructional credit") : t("Issued by CourtOrdered.me Online Education")}</span> : (cert.demo ? t("Demonstration only · no instructional credit") : t("Issued by CourtOrdered.me Online Education"))}{gloss(cert.demo ? 'Demonstration only · no instructional credit' : 'Issued by CourtOrdered.me Online Education')}</p>
      <h1>{cert.name}</h1>
      <p>{locale === 'es' ? <><span lang={courseName.lang}>{courseName.text}</span>{courseName.lang === 'es' ? gloss(cert.title) : null}</> : cert.title}</p>
      {!cert.demo && <p>{locale === 'es' ? <span lang="es">{cert.hours} {t('instructional hours')}</span> : <>{cert.hours} {t('instructional hours')}</>}{gloss(cert.hours + ' instructional hours')}</p>}<p>{cert.date}</p>
      {caseNumber ? <p>{locale === 'es' ? <span lang="es">{t('Case number')}: {caseNumber}</span> : <>{t('Case number')}: {caseNumber}</>}{gloss('Case number')}</p> : null}
      <p>{locale === 'es' ? <span lang="es">{t('Certificate ID')} · {cert.id}</span> : <>{t('Certificate ID')} · {cert.id}</>}{gloss('Certificate ID')}</p>
      <p>{locale === 'es' ? <span lang="es">{t('Verify this certificate')} · {certificateLookupAddress('es')}</span> : <>{t('Verify this certificate')} · {certificateLookupAddress('en')}</>}{gloss('Verify this certificate · ' + certificateLookupAddress('en'))}</p>
    </div>
  </div>;
}

function CourseFeedback({ orderId, locale, lessonIndex }) {
  const survey = lessonIndex === undefined;
  const t = label => storeText(locale, label);
  const [text, setText] = useState('');
  const [rating, setRating] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const path = 'order/' + encodeURIComponent(orderId) + '/feedback';

  useEffect(() => {
    let active = true;
    api(path).then(data => {
      if (!active) return;
      setText(survey ? data.survey?.comment ?? '' : data.reflections?.[lessonIndex] ?? '');
      setRating(data.survey?.rating ?? '');
      setLoaded(true);
    }).catch(() => { if (active) setStatus('Feedback is temporarily unavailable.'); });
    return () => { active = false; };
  }, [path, survey, lessonIndex]);

  async function save(event) {
    event.preventDefault();
    if (!loaded || saving) return;
    setStatus('');
    setSaving(true);
    try {
      await api(path, survey ? { rating: rating === '' ? undefined : Number(rating), comment: text } : { lessonIndex, reflection: text });
      setStatus('Feedback saved.');
    } catch {
      setStatus('Feedback could not be saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return <details className="card no-print" open={survey || undefined}>
    <summary>{t(survey ? 'Rate this course (optional)' : 'Reflect on this hour (optional)')}</summary>
    <p>{t('Your feedback does not affect your score or completion. Leave out names, case details, and other personal information.')}</p>
    <form onSubmit={save} data-clarity-mask="true">
      {survey && <label>{t('Course rating')} <select value={rating} onChange={event => setRating(event.target.value)}>
        <option value="">{t('Choose a rating')}</option>
        {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value} / 5</option>)}
      </select></label>}
      <label>{t(survey ? 'What worked well or could improve?' : 'What was useful or unclear in this hour?')}
        <textarea rows={3} maxLength={survey ? 1500 : 1000} value={text} onChange={event => setText(event.target.value)} />
      </label>
      <button type="submit" className="btn-secondary sm" disabled={!loaded || saving || (!text.trim() && (!survey || rating === ''))}>{t('Save feedback')}</button>
      {status && <p role={status === 'Feedback saved.' ? 'status' : 'alert'}>{t(status)}</p>}
    </form>
  </details>;
}

function Lesson({ order, onSubmit, busy, trial = false, locale, recordedPlayback }) {
  const t = label => storeText(locale, label);
  const [mode, setMode] = useState('read');
  const [choices, setChoices] = useState([]);
  const [screenPaused, setScreenPaused] = useState(false);
  const screenPausedRef = useRef(false);
  useEffect(() => {
    let linger;
    const setPaused = value => { screenPausedRef.current = value; setScreenPaused(value); };
    const recordedPlaying = () => {
      const media = recordedPlayback?.current?.media;
      return Boolean(media && !media.paused && !media.ended && recordedPlayback.current.index === order.index);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clearTimeout(linger);
        if (!recordedPlaying()) setPaused(true);
      } else if (screenPausedRef.current) {
        linger = setTimeout(() => setPaused(false), 4000);
      }
    };
    const onMediaPause = event => {
      if (document.visibilityState === 'hidden' && event.target === recordedPlayback?.current?.media) setPaused(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pause', onMediaPause, true);
    return () => {
      clearTimeout(linger);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pause', onMediaPause, true);
    };
  }, [order.index, recordedPlayback]);
  const originalLesson = order.course.lessons[order.index];
  const lesson = originalLesson && localizeLesson(originalLesson, locale);
  const questions = lesson.quiz ?? [lesson];
  const quizLocked = order.elapsed < order.required;
  const answersReady = questions.every((_, i) => Number.isInteger(choices[i]));
  const progress = Math.min(99, Math.floor(100 * (order.index + order.elapsed / (order.required || 1)) / order.course.lessons.length));
  // The answer button is disabled while an answer is sent. After a wrong answer, focus goes back to it.
  const answerButton = useRef(null);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy && document.activeElement === document.body) answerButton.current?.focus({ preventScroll: true });
    wasBusy.current = busy;
  }, [busy]);
  // The free trial page already supplies the main landmark.
  const Shell = trial ? React.Fragment : 'main';
  return <Shell {...(trial ? {} : { id: 'main-content', tabIndex: -1 })}><div className="container"><div className="lesson-shell">
    <div className="lesson-top-bar">
      <div className="lesson-progress-row"><span className="lesson-course-label">{localizeCourseTitle(order.course.title, locale, order.course.titleEs)} · {t('Lesson')} {order.index + 1} {t('of')} {order.course.lessons.length}</span><span className="lesson-pct">{progress}% {t('Course Complete')}</span></div>
      <progress className="course-progress" max={100} value={progress} aria-label={t('Course completion')} />
      <div className="lesson-title-row"><h1 className="lesson-heading">{lesson.title}</h1><div className={'timer-pill' + (screenPaused ? ' is-paused' : '')}><span className="timer-dot" /><div className="timer-text-wrap"><div className="timer-label">{t("Required Lesson Timer")}</div><div className="timer-clock">{clock(order.elapsed)} / {clock(order.required)}</div></div></div></div>
      {screenPaused && <p className="timer-paused" role="status">{t('Time paused — screen off')}</p>}
    </div>
    <div className="mode-tabs-wrap"><div className="mode-tabs" role="group" aria-label={t('Learning mode')}>
      <button className={'mode-tab' + (mode === 'read' ? ' active' : '')} aria-pressed={mode === 'read'} onClick={() => setMode('read')}><BookIcon /> {t('Read')}</button>
      <button className={'mode-tab' + (mode === 'listen' ? ' active' : '')} aria-pressed={mode === 'listen'} onClick={() => setMode('listen')}><HeadphonesIcon /> {t('Listen')}</button>
    </div><span className="shared-timer-note">{t("Both modes count toward the same timed lesson.")}</span></div>
    <div className="lesson-card">{mode === 'read' ? <div className="read-body lesson-reading">{lesson.text}</div> : <div><div className="audio-narrator">{t('Audio Narration')} · {t('Chapter')} {order.index + 1}</div><div className="audio-title">{lesson.title}</div><Narration key={order.id + ':' + order.index + ':' + (lesson.language ?? 'en')} locale={locale} lesson={lesson} orderId={order.id} trialIndex={trial ? order.index : null} recordedPlayback={recordedPlayback} lessonIndex={order.index} /></div>}</div>
    <form className="checkpoint-card" data-clarity-mask="true" onSubmit={event => {
      event.preventDefault();
      if (!quizLocked && answersReady && !busy) onSubmit(lesson.quiz ? choices : choices[0]);
    }}>
      <span className="checkpoint-badge">{t(lesson.quiz ? "Hourly quiz" : "Knowledge Checkpoint")}</span>
      {lesson.quiz && <p>{t("If you are driving, wait until safely parked to answer.")}</p>}
      {lesson.quiz && quizLocked
        ? <p>{t("This quiz opens at the end of the instructional hour.")}</p>
        : questions.map((question, index) => <fieldset key={index} className="hourly-quiz-question">
          <legend className="checkpoint-q">{question.question}</legend>
          <div className="quiz-options">{question.options.map((option, i) => <label className={'quiz-opt' + (choices[index] === i ? ' selected' : '')} key={i}>
            <input type="radio" name={'checkpoint-' + index} checked={choices[index] === i}
              onChange={() => setChoices(previous => {
                const next = [...previous];
                next[index] = i;
                return next;
              })} /> {option}
          </label>)}</div>
        </fieldset>)}
      <button type="submit" ref={answerButton} className="btn-primary" disabled={busy || !answersReady || quizLocked}>{t("Save & Continue")}</button>
    </form>
    {!trial && !order.course.demo && !quizLocked && <CourseFeedback orderId={order.id} locale={locale} lessonIndex={order.index} />}
  </div></div></Shell>;
}

function CheckoutReminder({ course, method, locale }) {
  const title = localizeCourseTitle(course.title, locale, course.titleEs);
  const hours = course.hours;
  const hourLabel = locale === 'es' ? (hours === 1 ? 'hora' : 'horas') : (hours === 1 ? 'hour' : 'hours');
  const methods = {
    zelle: 'Zelle',
    stripe: locale === 'es' ? 'Tarjeta y billeteras' : 'Card + wallets',
    paypal: 'PayPal',
  };
  return <aside className="card checkout-reminder" aria-label={locale === 'es' ? 'Resumen del pedido' : 'Order summary'}>
    <h2>{title}</h2>
    <p>{hours} {hourLabel}</p>
    <p>{money(coursePriceCents(course, method))}</p>
    <p>{methods[method] || method}</p>
  </aside>;
}

function GuestTrial({ onExit, onRegister, locale }) {
  const t = label => storeText(locale, label);
  const restored = useState(readTrialProgress)[0];
  const [index, setIndex] = useState(restored.index);
  const [elapsed, setElapsed] = useState(restored.elapsed);
  const [feedback, setFeedback] = useState('');
  const complete = index >= trialCourse.lessons.length;
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('trial') === '1') return;
    params.delete('order');
    params.set('trial', '1');
    history.pushState({ page: 'trial' }, '', '/?' + params.toString());
  }, []);
  useEffect(() => {
    if (complete) { clearTrialProgress(); return; }
    try { sessionStorage.setItem(TRIAL_KEY, JSON.stringify({ index, elapsed })); } catch { /* ignore */ }
  }, [index, elapsed, complete]);
  useEffect(() => {
    if (complete) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setElapsed(value => Math.min(15, value + 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [index, complete]);
  const shownIndex = useRef(index);
  useEffect(() => {
    if (shownIndex.current === index) return;
    shownIndex.current = index;
    focusPageHeading();
  }, [index]);
  function leave() {
    clearTrialProgress();
    onExit();
  }
  function submit(choice) {
    if (elapsed < 15 || complete) return;
    if (choice !== trialCourse.lessons[index].correct) { setFeedback('Review the lesson and try again.'); return; }
    setFeedback(''); setElapsed(0); setIndex(value => value + 1);
    window.scrollTo(0, 0);
  }
  return <main id="main-content" tabIndex={-1}>
    <div className="container design-form">
      <button className="link-action" onClick={leave}>{t("← Browse courses")}</button>
      <p><strong>{t("Free trial · No account needed")}</strong> · {t('Demonstration only, no court credit or certificate.')}</p>
      {feedback && <p className="design-error" role="alert">{t(feedback)}</p>}
    </div>
    {complete ? <div className="container design-form"><div className="card">
      <h1>{t("Trial course completed!")}</h1>
      <p>{t('You completed all {count} sample lessons and knowledge checkpoints. This trial does not award instructional hours or a certificate.').replace('{count}', trialCourse.lessons.length)}</p>
      <div className="design-actions"><button className="btn-primary" onClick={onRegister}>{t("Create an account")}</button><button className="btn-secondary" onClick={() => {setIndex(0); setElapsed(0);}}>{t("Try again")}</button><button className="link-action" onClick={leave}>{t("Browse courses")}</button></div>
    </div></div> : <Lesson locale={locale} key={index} order={{id:'guest-trial', course:trialCourse, index, elapsed, required:15}} onSubmit={submit} busy={false} trial />}
  </main>;
}

function readInitialCatalog() {
  try {
    const entries = JSON.parse(document.getElementById('initial-catalog')?.textContent ?? 'null');
    return Array.isArray(entries) ? entries : null;
  } catch {
    return null;
  }
}

function initialPage() {
  const id = pageFromLocation(window.location);
  if (id) return id;
  return documentId(window.location.pathname) === 'not-found' ? 'not-found' : 'catalog';
}

function App() {
  const [locale, setLocale] = useState(() => localeFromPath(window.location.pathname));
  const [page, setPage] = useState(initialPage);
  const [href, setHref] = useState(() => window.location.pathname + window.location.search + window.location.hash);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [portalTab, setPortalTab] = useState('classes');
  const [query, setQuery] = useState('');
  const [me, setMe] = useState(null);
  const [initialCatalog] = useState(readInitialCatalog);
  const [catalog, setCatalog] = useState(initialCatalog ?? []);
  const [catalogStatus, setCatalogStatus] = useState(initialCatalog ? 'ready' : 'loading');
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [orders, setOrders] = useState([]);
  const recordedPlayback = useRef(null);
  const [order, setOrder] = useState(null);
  const [threads, setThreads] = useState([]);
  const [staffThreads, setStaffThreads] = useState([]);
  const [staff, setStaff] = useState(null);
  const [message, setMessage] = useState('');
  const [retry, setRetry] = useState(null);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [paymentChecked, setPaymentChecked] = useState(false);
  const [intent, setIntent] = useState(null);
  const [helpApplicationRequest, setHelpApplicationRequest] = useState(0);
  const [supportDraft, setSupportDraft] = useState(null);
  const [refundRequestId, setRefundRequestId] = useState(null);
  const [resetNotice, setResetNotice] = useState('');
  const [register, setRegister] = useState(false);
  const [pending, setPending] = useState(null);
  const [blockedCourseIds, setBlockedCourseIds] = useState([]);
  const [gateState, setGateState] = useState('');
  const [courtDraft, setCourtDraft] = useState({ state: '', county: '' });
  const [draftBlocked, setDraftBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [verifyId, setVerifyId] = useState('');
  const [verified, setVerified] = useState(null);
  const [headingFocus, setHeadingFocus] = useState(0);
  // A direct visit or a refresh starts at the top of the page so Tab reaches the skip link.
  const arriving = useRef(true);

  useEffect(() => { if (headingFocus) focusPageHeading(); }, [headingFocus]);

  // The next lesson, or the end of the course, replaces the page: start at its top, on its heading.
  const shownLesson = useRef(null);
  useEffect(() => {
    const before = shownLesson.current;
    shownLesson.current = page === 'lesson' && order ? { id: order.id, index: order.index } : null;
    if (!before || before.id !== shownLesson.current?.id || before.index === shownLesson.current.index) return;
    window.scrollTo(0, 0);
    focusPageHeading();
  }, [page, order?.id, order?.index]);

  useEffect(() => {
    document.documentElement.lang = locale;
    // A browser that blocks site data refuses this. The address already carries the language, so the page works without it.
    try { localStorage.setItem('courtordered-store-language', locale); } catch { /* ignore */ }
  }, [locale]);

  useEffect(() => {
    const titles = locale === 'es'
      ? { privacy: 'Política de privacidad', terms: 'Términos de uso', accessibility: 'Accesibilidad' }
      : { privacy: 'Privacy Policy', terms: 'Terms of Use', accessibility: 'Accessibility' };
    const route = classifyDocument(window.location.pathname, catalog, { catalogReady: catalogStatus === 'ready' });
    syncDocumentHead(route, catalog);
    if (route.pending && titles[page]) document.title = titles[page] + ' · CourtOrdered.me';
  }, [page, locale, href, catalog, catalogStatus]);

  async function run(action, canRetry = false) {
    setMessage('');
    setRetry(null);
    try { return await action(); }
    catch (error) { setMessage(error.message); if (canRetry) setRetry(() => action); return null; }
  }

  // These count the pages and the library tabs the visitor opened.
  // A page that finishes loading late must not replace the one opened since.
  const visit = useRef(0);
  const tabChoice = useRef(0);
  const portalRequest = useRef(0);

  function beginVisit() {
    // Navigation cancels the previous library request even if it never returns.
    portalRequest.current++;
    setLoadingPortal(false);
    return ++visit.current;
  }

  function navigate(next, moveFocus = !arriving.current) {
    beginVisit();
    setPage(next);
    if (moveFocus) setHeadingFocus(value => value + 1);
    setMessage('');
    setRetry(null);
    window.scrollTo(0, 0);
  }

  function clarityRecorderActive() {
    return window.courtorderedClarity?.active?.() === true;
  }

  function leavePublicClarity(reason) {
    if (!clarityRecorderActive()) return false;
    location.assign(privateClarityUrl(location, reason));
    return true;
  }

  function homePath(search = '') {
    const prefix = locale === 'es' ? '/es/' : '/';
    if (!search) return prefix;
    return prefix + (search.startsWith('?') ? search : '?' + search);
  }

  function browse() {
    clearStoredCheckout();
    clearTrialProgress();
    const params = new URLSearchParams(location.search); params.delete('trial'); params.delete('app');
    const home = homePath(params.size ? '?' + params.toString() : '');
    history.replaceState({ page: 'catalog' }, '', home);
    setHref(home);
    window.dispatchEvent(new Event('hashchange'));
    setQuery('');
    navigate('catalog');
  }

  function openPublic(path) {
    const url = new URL(path, location.origin);
    const next = pageFromLocation(url);
    const route = classifyDocument(url.pathname, catalog, { catalogReady: catalogStatus === 'ready' });
    if (!next && route.id !== 'topic' && route.id !== 'home' && route.id !== 'courses') {
      location.assign(url.pathname + url.search + url.hash);
      return;
    }
    const target = url.pathname + url.search + url.hash;
    const nextPage = next || (route.id === 'courses' ? 'courses' : 'catalog');
    if (location.pathname + location.search + location.hash !== target) history.pushState({ page: nextPage }, '', target);
    setHref(target);
    setLocale(localeFromPath(url.pathname));
    navigate(nextPage);
  }

  function changeLocale(next) {
    const dest = siblingUrl(location.pathname, location.search, location.hash, next, catalog);
    if (location.pathname + location.search + location.hash !== dest) history.pushState({ page }, '', dest);
    setHref(dest);
    setLocale(next);
    const url = new URL(dest, location.origin);
    const nextPage = pageFromLocation(url);
    if (nextPage) setPage(nextPage);
    else if (page === 'verify' && url.searchParams.has('verify')) return;
    else if (['privacy', 'terms', 'accessibility', 'forgot-password', 'reset-password', 'faq', 'about', 'partners', 'refunds', 'verify', 'courses', 'guides', 'guide-confirm', 'guide-anger', 'guide-theft', 'guide-conflict', 'guide-impulse', 'guide-victim', 'guide-life', 'guide-stress', 'guide-communication', 'guide-cognitive', 'guide-emotional', 'guide-accountability', 'guide-bullying', 'guide-vandalism', 'guide-gambling', 'guide-social-media', 'guide-truancy', 'guide-child-abuse', 'guide-ebike', 'guide-financial', 'guide-relationships', 'not-found'].includes(page)) {
      setPage(documentId(url.pathname) === 'not-found' ? 'not-found' : 'catalog');
    }
  }

  function openCourses() {
    const path = locale === 'es' ? '/es/cursos/' : '/courses/';
    history.pushState({ page: 'courses' }, '', path);
    setHref(path);
    setQuery('');
    navigate('courses');
  }

  function openTopicByName(name) {
    setQuery('');
    const path = publicTopicPath(name, locale, catalog);
    if (path) {
      history.pushState({ page: 'catalog' }, '', path);
      setHref(path);
      navigate('catalog');
      return;
    }
    const next = location.pathname + location.search + '#topic=' + encodeURIComponent(name);
    history.pushState({ page: 'catalog' }, '', next);
    setHref(next);
    navigate('catalog');
  }

  function openTrial() {
    if (leavePublicClarity('trial')) return;
    const params = new URLSearchParams(location.search);
    params.delete('order');
    params.delete('google');
    params.delete('checkout');
    params.set('trial', '1');
    const target = homePath('?' + params.toString());
    history.pushState({ page: 'trial' }, '', target);
    setHref(target);
    navigate('trial');
  }

  // Back and Forward: opens the trial, course, library or sign-in page that belongs to the history entry.
  // An order is only read here. Payment confirmation stays with openOrder and the Check payment status button.
  const openHistoryPage = useRef(null);
  openHistoryPage.current = state => {
    const params = new URLSearchParams(location.search);
    const id = params.get('order');
    if (id) {
      if (!me) { setIntent({ order: id }); setPage('account'); return true; }
      if (order?.id === id) { setPage('lesson'); return true; }
      run(async () => {
        const next = await api('order/' + encodeURIComponent(id));
        if (new URLSearchParams(location.search).get('order') !== id) return;
        setOrder(next);
        setPaymentChecked(false);
        setPage('lesson');
      });
      return true;
    }
    if (params.get('trial') === '1') { setPage('trial'); return true; }
    if (params.has('verify')) { setPage('verify'); return true; }
    if (state?.page === 'portal' && me) {
      setPage('portal');
      Promise.all([api('orders'), api('support')]).then(([items, conversations]) => { setOrders(items); setThreads(conversations); }).catch(() => {});
      return true;
    }
    if (state?.page === 'account' && !me) { setPage('account'); return true; }
    return false;
  };

  useEffect(() => {
    const sync = event => {
      beginVisit();
      setHref(location.pathname + location.search + location.hash);
      setLocale(localeFromPath(location.pathname));
      const next = pageFromLocation(location);
      // A link to a place on the same page also ends up here, without a saved state.
      const samePageLink = !event.state && location.hash;
      if (next) setPage(next);
      else if (!samePageLink) {
        if (!openHistoryPage.current(event.state)) setPage(documentId(location.pathname) === 'not-found' ? 'not-found' : 'catalog');
      }
      else setPage(current => (
        !(current === 'verify' && new URLSearchParams(location.search).has('verify')) && ['privacy', 'terms', 'accessibility', 'forgot-password', 'reset-password', 'faq', 'about', 'partners', 'refunds', 'verify', 'courses', 'guides', 'guide-confirm', 'guide-anger', 'guide-theft', 'guide-conflict', 'guide-impulse', 'guide-victim', 'guide-life', 'guide-stress', 'guide-communication', 'guide-cognitive', 'guide-emotional', 'guide-accountability', 'guide-bullying', 'guide-vandalism', 'guide-gambling', 'guide-social-media', 'guide-truancy', 'guide-child-abuse', 'guide-ebike', 'guide-financial', 'guide-relationships', 'account', 'not-found'].includes(current)
          ? (documentId(location.pathname) === 'not-found' ? 'not-found' : 'catalog')
          : current
      ));
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    if (!me) {
      setBlockedCourseIds([]);
      setGateState('');
      setCourtDraft({ state: '', county: '' });
      setDraftBlocked(false);
      return undefined;
    }
    let cancelled = false;
    api('course-availability').then(data => {
      if (cancelled || !data) return;
      setGateState(data.state || '');
      setBlockedCourseIds(Array.isArray(data.blockedCourseIds) ? data.blockedCourseIds : []);
      setCourtDraft(current => {
        if (data.state) return { state: data.state, county: data.county || '' };
        if (current.state) return current;
        return { state: data.suggestedState || '', county: '' };
      });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [me?.email, me?.courtOrderState, me?.courtOrderCounty]);

  useEffect(() => {
    if (page !== 'acceptance' || !courtDraft.state || !pending?.course?.id) {
      setDraftBlocked(false);
      return undefined;
    }
    let cancelled = false;
    api('course-availability?state=' + encodeURIComponent(courtDraft.state)).then(data => {
      if (!cancelled) setDraftBlocked(Array.isArray(data?.blockedCourseIds) && data.blockedCourseIds.includes(pending.course.id));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [page, courtDraft.state, pending?.course?.id]);

  // The payment button is at the bottom of a long form. Bring a problem into view, or a phone shows nothing after a tap.
  useEffect(() => {
    if (message && page === 'acceptance') document.querySelector('.design-error')?.scrollIntoView({ block: 'center' });
  }, [message, page]);

  // The same course can be bought again only for a court order from another state.
  const repeat = page === 'acceptance' && pending && !pending.course.paymentReceived ? repeatPurchase(orders, pending.course.id, courtDraft.state, locale) : null;
  const unpaidLine = page === 'acceptance' && pending && !pending.course.paymentReceived ? otherUnpaidLine(orders, pending.course.id, courtDraft.state, locale) : '';

  async function openOrder(id) {
    const params = new URLSearchParams(location.search);
    const paypalReturn = params.has('token');
    params.delete('trial');
    params.delete('google');
    params.delete('checkout');
    params.set('order', id);
    const target = homePath('?' + params.toString());
    if (location.pathname + location.search !== target) history.pushState({ page: 'lesson' }, '', target);
    setHref(target);
    clearTrialProgress();
    const path = 'order/' + encodeURIComponent(id);
    const mine = beginVisit();
    let next;
    try {
      next = await api(path);
    } catch (error) {
      if (visit.current !== mine && !paypalReturn) return;
      throw error;
    }
    if (next.paid) clearStoredCheckout();
    // The return from PayPal always goes on, so the payment is confirmed.
    if (visit.current !== mine && !paypalReturn) return;
    setOrder(next);
    setPaymentChecked(false);
    navigate('lesson');
    if (!next.paid && next.method === 'paypal' && paypalReturn) {
      setOrder(await api(path + '/paypal-confirm', {}));
    }
  }

  async function initialize() {
    const user = await api('me');
    setMe(user);
    const params = new URLSearchParams(location.search);
    if (params.has('google')) {
      const status = params.get('google');
      params.delete('google');
      const nextUrl = location.pathname + (params.size ? '?' + params : '') + location.hash;
      history.replaceState(null, '', nextUrl);
      setHref(nextUrl);
      if (status === 'success' || status === 'linked') {
        if (!(await resumeStoredCheckout(user))) await loadPortal('classes');
      }
      else {
        navigate('account');
        setMessage({
          existing: 'This email already has a CourtOrdered account. Sign in with your password, then link Google from your library.',
          'link-mismatch': 'To link Google, choose the Google account with the same email as your CourtOrdered account.',
          'sign-in-first': 'Sign in to CourtOrdered before linking Google.',
          cancelled: 'Google sign-in was cancelled.'
        }[status] || 'Google sign-in is unavailable or could not be completed.');
      }
    } else if (params.get('checkout') === 'cancelled') {
      const cancelledCourse = params.get('course');
      const cancelledMethod = params.get('method');
      params.delete('checkout');
      params.delete('course');
      params.delete('method');
      const nextUrl = location.pathname + (params.size ? '?' + params : '') + location.hash;
      history.replaceState(null, '', nextUrl);
      setHref(nextUrl);
      if (cancelledCourse && ['stripe', 'zelle', 'paypal'].includes(cancelledMethod)) rememberCheckout(cancelledCourse, cancelledMethod);
      if (!(await resumeStoredCheckout(user))) navigate('catalog');
    } else if (params.get('library') === '1') {
      if (user) await loadPortal('classes');
      else openSignIn({ library: true });
    } else if (params.get('trial') === '1') { navigate('trial'); }
    else if (params.has('verify')) {
      const id = params.get('verify');
      setVerifyId(id); navigate('verify');
      setVerified(await api('verify/' + encodeURIComponent(id)));
    } else if (params.has('order')) {
      if (user) await openOrder(params.get('order'));
      else { setIntent({ order: params.get('order') }); navigate('account'); }
    } else if (['signin', 'checkout', 'library', 'admin', 'trial', 'account', 'app'].includes(params.get('app'))) {
      const appMode = params.get('app');
      let resume = null;
      try { resume = JSON.parse(sessionStorage.getItem('courtordered-clarity-resume') || 'null'); } catch { resume = null; }
      try { sessionStorage.removeItem('courtordered-clarity-resume'); } catch { /* ignore */ }
      if (resume?.page === 'account' || appMode === 'signin') {
        setIntent(resume?.intent || null);
        setRegister(false);
        navigate('account');
      } else if ((resume?.page === 'checkout' || appMode === 'checkout') && user) {
        await resumeStoredCheckout(user);
      } else if (appMode === 'trial') {
        navigate('trial');
      } else if (appMode === 'library' && user) {
        await loadPortal('classes');
      }
    }
  }

  useEffect(() => {
    window.courtorderedClarity?.maskForms?.(document);
    if (!clarityRecorderActive()) return undefined;
    const privatePage = ['account', 'lesson', 'portal', 'admin', 'trial', 'acceptance'].includes(page);
    if (me || privatePage || !clarityAllowedBrowserLocation(location, { signedIn: Boolean(me) })) {
      location.assign(privateClarityUrl(location, me ? 'account' : 'app'));
    }
    return undefined;
  }, [page, me]);

  useEffect(() => { run(initialize, true).finally(() => { arriving.current = false; }); }, []);

  useEffect(() => {
    let active = true;
    api('auth/providers', undefined, AbortSignal.timeout(10000))
      .then(providers => { if (active) setGoogleEnabled(providers.google === true); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (initialCatalog && catalogAttempt === 0) return;
    let active = true;
    let retryTimer;
    const controller = new AbortController();
    setCatalogStatus('loading');

    async function loadCatalog(attempt = 0) {
      try {
        const courses = await api('catalog', undefined, AbortSignal.any([
          controller.signal, AbortSignal.timeout(12000),
        ]));
        if (!Array.isArray(courses)) throw new Error('Invalid catalog response');
        if (active) {
          setCatalog(courses);
          setCatalogStatus('ready');
        }
      } catch {
        if (!active) return;
        if (attempt < 2) retryTimer = setTimeout(() => loadCatalog(attempt + 1), 800 * 2 ** attempt);
        else setCatalogStatus('error');
      }
    }

    void loadCatalog();
    return () => {
      active = false;
      clearTimeout(retryTimer);
      controller.abort();
    };
  }, [catalogAttempt, initialCatalog]);

  useEffect(() => {
    const name = new URLSearchParams(location.hash.replace(/^#/, '')).get('topic');
    if (!name || catalogStatus !== 'ready') return undefined;
    const path = publicTopicPath(name, localeFromPath(location.pathname), catalog);
    if (!path) return undefined;
    const dest = path + location.search;
    history.replaceState({ page: 'catalog' }, '', dest);
    setHref(dest);
    setPage('catalog');
    return undefined;
  }, [href, catalog, catalogStatus]);

  useEffect(() => {
    if (page !== 'lesson' || !order?.paid || order.cert || order.completed || busy) return undefined;
    let active = true;
    let ticking = false;
    let tickError = '';
    const id = order.id;
    async function tick() {
      const tracker = recordedPlayback.current;
      if (ticking || (!tracker && document.visibilityState !== 'visible')) return;
      ticking = true;
      try {
        let body = {};
        if (tracker?.index === order.index) {
          const { media, maxRate, session, index, voice, language } = tracker;
          const ranges = media.played;
          let seconds = 0;
          for (let i = 0; i < ranges.length; i++) seconds += ranges.end(i) - ranges.start(i);
          body = { recorded: { session, index, voice, language, seconds: seconds / maxRate } };
        }
        const next = await api('order/' + id + '/tick', body);
        // The server is already past this lesson: the answer was saved but its reply was lost, or the lesson was
        // finished in another window. Show where the student really is instead of a lesson that is over.
        if (active && next.index > order.index) {
          setMessage('');
          setRetry(null);
          setOrder(current => current?.id === id && current.index < next.index ? next : current);
          return;
        }
        if (active) setOrder(current => current?.id === id && current.index === next.index ? next : current);
        // The lesson time is saved again, so the warning about the failed save goes away. Other messages stay.
        if (active && tickError) {
          const solved = tickError;
          tickError = '';
          setMessage(current => current === solved ? '' : current);
        }
      } catch (error) {
        if (active && document.visibilityState === 'visible') {
          tickError = error.message;
          setMessage(error.message);
        }
      } finally { ticking = false; }
    }
    const mediaEvents = ['playing', 'pause', 'ended'];
    const onMediaEvent = event => {
      if (event.target === recordedPlayback.current?.media) void tick();
    };
    const interval = setInterval(tick, 5000);
    for (const name of mediaEvents) document.addEventListener(name, onMediaEvent, true);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      active = false;
      clearInterval(interval);
      for (const name of mediaEvents) document.removeEventListener(name, onMediaEvent, true);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, [page, order?.id, order?.paid, order?.index, order?.cert, order?.completed, busy]);

  const waitingOrderId = page === 'lesson' && !order?.paid && !order?.courseStateBlocked && !order?.comingSoon && !order?.duplicatePayment && ['zelle', 'stripe'].includes(order?.method) ? order.id : null;

  useEffect(() => {
    if (!waitingOrderId) return undefined;
    let stopped = false;
    let timer;
    async function checkPayment() {
      try {
        const next = await api('order/' + encodeURIComponent(waitingOrderId));
        if (stopped) return;
        if (next.paid) {
          const [items, conversations] = await Promise.all([api('orders'), api('support')]);
          if (stopped) return;
          setOrders(items);
          setThreads(conversations);
          setPortalTab('classes');
          setOrder(next);
          setPage('portal');
          return;
        }
        setOrder(next);
      } catch {
        // Retry transient connection failures while this screen is open.
      }
      if (!stopped) timer = setTimeout(checkPayment, 8000);
    }
    timer = setTimeout(checkPayment, 8000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [waitingOrderId]);

  const hasPendingLibraryOrders = page === 'portal' && portalTab === 'classes' &&
    orders.some(item => !item.paid && !item.courseStateBlocked && !item.comingSoon && !item.duplicatePayment && ['zelle', 'stripe'].includes(item.method));

  useEffect(() => {
    if (!hasPendingLibraryOrders) return undefined;
    let stopped = false;
    let checking = false;
    async function refreshPendingCourses() {
      if (checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const items = await api('orders');
        if (!stopped) setOrders(items);
      } catch {
        // Retry while the library stays open.
      } finally {
        checking = false;
      }
    }
    const timer = setInterval(refreshPendingCourses, 15000);
    document.addEventListener('visibilitychange', refreshPendingCourses);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshPendingCourses);
    };
  }, [hasPendingLibraryOrders]);

  function openSignIn(next = null) {
    if (leavePublicClarity('signin')) {
      try { sessionStorage.setItem('courtordered-clarity-resume', JSON.stringify({ page: 'account', intent: next })); } catch { /* ignore */ }
      return;
    }
    setIntent(next);
    setRegister(false);
    if (page !== 'account') {
      const url = pageFromLocation(location) ? homePath() : location.pathname + location.search + location.hash;
      history.pushState({ page: 'account' }, '', url);
      setHref(url);
    }
    navigate('account');
  }

  useEffect(() => {
    if (!me || (page !== 'catalog' && page !== 'acceptance')) return undefined;
    let active = true;
    api('orders').then(items => { if (active) setOrders(items); }).catch(() => {});
    return () => { active = false; };
  }, [me, page]);

  const resumeOrder = orders.filter(item => item.paid && !item.completed && !item.cert && !item.demo)
    .sort((first, second) => (second.lastActivity || 0) - (first.lastActivity || 0) || second.progress - first.progress)[0];

  async function loadPortal(tab) {
    const request = ++portalRequest.current;
    const mine = ++visit.current;
    const choice = tabChoice.current;
    setLoadingPortal(true);
    try {
      const [items, conversations] = await Promise.all([api('orders'), api('support')]);
      if (visit.current !== mine) return false;
      setOrders(items);
      setThreads(conversations);
      if (tabChoice.current === choice) setPortalTab(tab);
      if (history.state?.page !== 'portal') {
        const home = homePath();
        const replace = history.state?.page === 'account' || new URLSearchParams(location.search).get('library') === '1';
        history[replace ? 'replaceState' : 'pushState']({ page: 'portal' }, '', home);
        setHref(home);
      }
      navigate('portal');
      return true;
    } catch (error) {
      if (visit.current !== mine) return false;
      throw error;
    } finally {
      if (request === portalRequest.current) setLoadingPortal(false);
    }
  }

  function applyForHelp() {
    if (!me) { openSignIn({ help: true }); return; }
    return run(async () => { if (await loadPortal('messages')) setHelpApplicationRequest(value => value + 1); }, true);
  }

  function requestCustomHours() {
    if (!me) { openSignIn({ supportDraft: customHourDraft }); return; }
    return run(async () => { if (await loadPortal('messages')) setSupportDraft({ ...customHourDraft, nonce: Date.now() }); }, true);
  }

  async function openRefund(id) {
    if (await loadPortal('classes')) setRefundRequestId(id);
  }

  async function refreshAdmin() {
    const [data, conversations] = await Promise.all([api('admin'), api('admin/support')]);
    setStaff(data); setStaffThreads(conversations);
  }

  function rememberCourtOrder(courtOrder) {
    const state = normalizeStateCode(courtOrder?.state);
    if (!state) return;
    setMe(current => current ? {
      ...current,
      courtOrderState: state,
      courtOrderCounty: String(courtOrder.county || '').trim() || undefined,
    } : current);
  }

  async function buy(course, method, acceptance, courtOrder) {
    try {
      const result = await api('buy', { id: course.id, method, acceptance, courtOrder, locale });
      rememberCourtOrder(courtOrder);
      clearStoredCheckout();
      if (result.url) location.assign(result.url);
      else await openOrder(result.id);
    } catch (error) {
      if (error.message === 'course_state_blocked') {
        rememberCourtOrder(courtOrder);
        setDraftBlocked(true);
        throw new Error(blockedCourseLine(courtOrder?.state, locale));
      }
      if (error.message === 'court_order_state_required') {
        throw new Error(storeText(locale, 'Choose the state where your court order was issued.'));
      }
      throw error;
    }
  }

  async function checkout(course, method, user = me) {
    if (course.demo) { openTrial(); return; }
    if (!isPurchasable(course)) return;
    if (course?.id) rememberCheckout(course.id, method);
    if (leavePublicClarity(user ? 'checkout' : 'signin')) {
      try { sessionStorage.setItem('courtordered-clarity-resume', JSON.stringify({ page: user ? 'checkout' : 'account', intent: user ? null : { course, method } })); } catch { /* ignore */ }
      return;
    }
    if (!user) { openSignIn({ course, method }); return; }
    setPending({ course, method });
    navigate('acceptance');
  }

  async function resumeStoredCheckout(user) {
    const saved = readStoredCheckout();
    if (!saved) return false;
    let courses = catalog;
    try {
      const live = await api('catalog');
      if (Array.isArray(live)) {
        courses = live;
        setCatalog(live);
        setCatalogStatus('ready');
      }
    } catch {
      return false;
    }
    const course = courses.find(item => item.id === saved.courseId && item.sellable && !item.demo);
    const ready = course && {
      stripe: course.cardEnabled,
      zelle: course.zelleEnabled,
      paypal: course.paypalEnabled,
    }[saved.method];
    if (!ready) {
      clearStoredCheckout();
      return false;
    }
    await checkout(course, saved.method, user);
    return true;
  }

  async function signIn(event) {
    event.preventDefault();
    const credentials = Object.fromEntries(new FormData(event.currentTarget));
    await run(async () => {
      const user = await api(register ? 'register' : 'login', register ? { ...credentials, locale } : credentials);
      setMe(user);
      setIntent(null);
      if (intent?.course) await checkout(intent.course, intent.method, user);
      else if (intent?.supportDraft) { setSupportDraft({ ...intent.supportDraft, nonce: Date.now() }); await loadPortal('messages'); }
      else if (intent?.help) { setHelpApplicationRequest(value => value + 1); await loadPortal('messages'); }
      else if (intent?.tab) await loadPortal(intent.tab);
      else if (intent?.order) await openOrder(intent.order);
      else if (intent?.library) await loadPortal('classes');
      else browse();
    });
  }

  async function submitAcceptance(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const acceptance = Object.fromEntries(form);
    acceptance.confirmed = form.has('confirmed');
    delete acceptance.courtOrderState;
    delete acceptance.courtOrderCounty;
    if (draftBlocked && !pending.course.paymentReceived) return;
    setBusy(true);
    await run(() => buy(pending.course, pending.method, acceptance, { state: courtDraft.state, county: courtDraft.county }));
    setBusy(false);
  }

  async function answer(choice) {
    if (busy || order.elapsed < order.required) return;
    setBusy(true);
    const response = { ...(Array.isArray(choice) ? { choices: choice } : { choice }), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    const id = order.id;
    const mine = visit.current;
    await run(async () => {
      try {
        const next = await api('order/' + id + '/answer', response);
        // Another course may be open by now. The saved answer shows when this one is opened again.
        setOrder(current => current?.id === id ? next : current);
      } catch (error) {
        if (visit.current === mine) throw error;
      }
    });
    setBusy(false);
  }

  async function updateThread(path, data, isStaff = false) {
    return run(async () => {
      const next = await api(path, data);
      (isStaff ? setStaffThreads : setThreads)(current => [next, ...current.filter(thread => thread.id !== next.id)]);
      return next;
    });
  }

  // The client portal shows a failed message next to the form, where the customer is typing.
  async function sendClientMessage(path, data) {
    setMessage('');
    setRetry(null);
    try {
      const next = await api(path, data);
      setThreads(current => [next, ...current.filter(thread => thread.id !== next.id)]);
      return { ok: true, thread: next };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  }

  async function saveCourse(value) {
    return run(async () => {
      await api('admin/course', adminCourseToApi(value));
      await Promise.all([refreshAdmin(), api('catalog').then(setCatalog)]);
      return true;
    });
  }

  const demo = { ...trialCourse, demo: true, sellable: true };
  const t = label => storeText(locale, label);
  if (clientTestCrashRequested()) throw new Error('Test client render crash');
  const route = classifyDocument(location.pathname, catalog, { catalogReady: catalogStatus === 'ready' });
  const pathTopicName = route.id === 'topic' && route.topic ? route.topic.name : null;
  const appFlow = ['account', 'lesson', 'portal', 'admin', 'trial', 'acceptance'].includes(page);
  const showNotFound = !appFlow && route.status === 404;
  return <>
    <SkipLink locale={locale} />
    {page !== 'admin' && <Header locale={locale} setLocale={changeLocale} enHref={siblingUrl(location.pathname, location.search, location.hash, 'en', catalog)} esHref={siblingUrl(location.pathname, location.search, location.hash, 'es', catalog)} query={query} me={me} googleEnabled={googleEnabled} browse={browse}
      onSearch={event => {
        const onTopic = location.hash.startsWith('#topic=') || classifyDocument(location.pathname, catalog, { catalogReady: catalogStatus === 'ready' }).id === 'topic';
        if (onTopic || page === 'courses') {
          const home = homePath();
          history.replaceState({ page: 'catalog' }, '', home);
          setHref(home);
          window.dispatchEvent(new Event('hashchange'));
        }
        setQuery(event.target.value); navigate('catalog', false);
      }}
      openPortal={tab => me ? run(() => { if (leavePublicClarity('library')) return; return loadPortal(tab); }, true) : openSignIn({ tab })}
      openAdmin={() => run(async () => { if (leavePublicClarity('admin')) return; const mine = beginVisit(); await refreshAdmin(); if (visit.current === mine) navigate('admin'); })}
      onVerify={() => openPublic(siblingUrl('/verify/', '', '', locale))} onSignIn={() => openSignIn()}
      onSignOut={() => run(async () => { await api('logout', {}); clearStoredCheckout(); setMe(null); setOrders([]); setOrder(null); setThreads([]); setStaffThreads([]); setStaff(null); setPending(null); browse(); })} />}
    {loadingPortal && <p className="container" role="status">{t('Loading your account…')}</p>}
    {message && <div className="design-error no-print" role="alert">{t(message)} {retry && <button className="btn-secondary" onClick={() => run(retry, true)}>{t('Try again')}</button>}</div>}
    {(page === 'catalog' || page === 'courses') && !showNotFound && <main id="main-content" tabIndex={-1}>{route.pending ? <section className="container section-block"><h1>{locale === 'es' ? 'Cursos' : 'Courses'}</h1><p role="status">{locale === 'es' ? 'Cargando los cursos…' : 'Loading courses…'}</p></section> : catalogStatus === 'ready' || catalog.length > 0 ? <Storefront catalog={catalog} categoryFor={categoryFor} locale={locale} query={query} clearSearch={() => setQuery('')} checkout={(course, method) => run(() => checkout(course, method))} resumeOrder={resumeOrder && clientOrder(resumeOrder)} onResume={() => run(() => openOrder(resumeOrder.id), true)} previewLesson={demo && (() => run(() => checkout(demo, 'demo')))} onOpenPortal={tab => me ? run(() => loadPortal(tab), true) : openSignIn({ tab })} onApplyForHelp={applyForHelp} onRequestCustomHours={requestCustomHours} onOpenPolicy={openPublic} activeTopic={pathTopicName} onOpenTopic={openTopicByName} onBrowseTopics={openCourses} coursesPath={locale === 'es' ? '/es/cursos/' : '/courses/'} view={page === 'courses' ? 'index' : 'home'} href={href} blockedCourseIds={blockedCourseIds} courtOrderState={gateState || me?.courtOrderState || ''} /> : <section className="container section-block">
      <h1>{locale === 'es' ? 'Cursos' : 'Courses'}</h1>
      {catalogStatus === 'loading' ? <p role="status">{locale === 'es' ? 'Cargando los cursos…' : 'Loading courses…'}</p> : <>
        <p role="alert">{locale === 'es' ? 'No pudimos cargar los cursos en este momento.' : 'We couldn’t load the courses right now.'}</p>
        <button className="btn-secondary" onClick={() => setCatalogAttempt(attempt => attempt + 1)}>{t('Try again')}</button>
      </>}
    </section>}</main>}
    {showNotFound && <NotFoundPage locale={locale} />}
    {!showNotFound && page === 'faq' && <FaqPage locale={locale} catalog={catalog} />}
    {!showNotFound && page === 'about' && <AboutPage locale={locale} />}
    {!showNotFound && page === 'partners' && <PartnerPage locale={locale} catalog={catalog} />}
    {!showNotFound && page === 'refunds' && <RefundPage locale={locale} />}
    {!showNotFound && page === 'guides' && <GuidesIndexPage locale={locale} onNavigate={openPublic} />}
    {!showNotFound && (page === 'guide-confirm' || page === 'guide-anger' || page === 'guide-theft' || page === 'guide-conflict' || page === 'guide-impulse' || page === 'guide-victim' || page === 'guide-life' || page === 'guide-stress' || page === 'guide-communication' || page === 'guide-cognitive' || page === 'guide-emotional' || page === 'guide-accountability' || page === 'guide-bullying' || page === 'guide-vandalism' || page === 'guide-gambling' || page === 'guide-social-media' || page === 'guide-truancy' || page === 'guide-child-abuse' || page === 'guide-ebike' || page === 'guide-financial' || page === 'guide-relationships') && <GuidePage locale={locale} guideId={page} onNavigate={openPublic} />}
    {page === 'trial' && <GuestTrial locale={locale} onExit={browse} onRegister={() => { if (me) {browse(); return;} setIntent(null); setRegister(true); navigate('account'); }} />}
    {page === 'portal' && me && <ClientPortal lang={locale} activeTab={portalTab} setActiveTab={tab => { tabChoice.current++; setPortalTab(tab); }}
      enrollments={orders.map(clientOrder)} certificates={orders.filter(item => item.cert).map(item => certificateFromApi(item.cert, { caseNumber: item.caseNumber, titleEs: item.titleEs, orderId: item.id, category: item.category, courtOrderState: item.courtOrderState }))}
      helpApplicationRequest={helpApplicationRequest}
      supportDraft={supportDraft}
      onMessageDraftOpened={() => { setHelpApplicationRequest(0); setSupportDraft(null); }}
      refundRequestId={refundRequestId}
      onRefundOpened={() => setRefundRequestId(null)}
      threads={threads} onBrowse={browse} onRefresh={() => run(() => loadPortal(portalTab), true)}
      onResumeCourse={item => run(() => openOrder(item.id))} onPayPending={id => run(() => openOrder(id))}
      onManageCertificate={id => run(() => openOrder(id))}
      onSaveCaseNumber={async (orderId, caseNumber) => {
        const result = await api('order/' + encodeURIComponent(orderId) + '/case-number', { caseNumber });
        setOrders(current => current.map(item => item.id === orderId ? { ...item, caseNumber: result.caseNumber } : item));
        if (order?.id === orderId) setOrder(current => current ? { ...current, caseNumber: result.caseNumber } : current);
        return result;
      }}
      onRequestRefund={async (id, request) => {
        try {
          const saved = await api('order/' + encodeURIComponent(id) + '/refund', request);
          setOrders(current => current.map(item => item.id === id ? { ...item, refund: saved.refund } : item));
        } catch (error) {
          return { ok: false, error: clarifyRefundError(error.message) };
        }
        // The request is saved. A failed refresh of the list must not look like a failed request.
        await loadPortal('classes').catch(() => {});
        return { ok: true };
      }}
      onCreateThread={data => sendClientMessage('support', data)}
      onSendClientReply={(id, body) => sendClientMessage('support/' + id + '/reply', { body })} />}
    {page === 'admin' && me?.admin && staff && <AdminPortal lang={locale} onChangeLang={setLocale} courses={staff.courses.filter(course => !course.demo).map(adminCourseFromApi)} categories={categories}
      orders={staff.orders} fetchReport={fetchReport}
      onSaveCourse={saveCourse}
      onExportCourseFeedback={id => run(async () => {
        const data = await api('admin/course-feedback?courseId=' + encodeURIComponent(id));
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = id + '-feedback.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })}
      onImportDrafts={courses => run(async () => {
        const result = await api('admin/course/import', { courses });
        await refreshAdmin();
        return result;
      })}
      onReviseCourses={revision => run(async () => {
        const result = await api('admin/course/revise', revision);
        if (!revision.token) return result;
        return commitRevisionRefresh(result, () => Promise.all([refreshAdmin(), api('catalog').then(setCatalog)]));
      })}
      onApproveRevision={id => run(async () => {
        await api('admin/course/revision/approve', { id });
        try {
          await Promise.all([refreshAdmin(), api('catalog').then(setCatalog)]);
        } catch {
          setMessage(storeText(locale, 'Saved. The course list could not refresh. Reload this page to see the latest courses.'));
        }
      })}
      onLoadCourse={async id => {
        const full = await api('admin/course/' + encodeURIComponent(id));
        const mapped = adminCourseFromApi(full);
        setStaff(current => current ? {
          ...current,
          courses: current.courses.map(course => course.id === id ? { ...course, ...mapped, lessonsLoaded: true } : course),
        } : current);
        return mapped;
      }}
      onApproveCourse={id => run(async () => {
        await api('admin/course/approve', { id });
        await Promise.all([refreshAdmin(), api('catalog').then(setCatalog)]);
      })}
      threads={staffThreads} onExitAdmin={browse}
      onAdminReply={(id, body) => updateThread('admin/support/' + id + '/reply', { body }, true)}
      onResolveThread={id => updateThread('admin/support/' + id + '/resolve', {}, true)}
      onRefreshInbox={() => run(async () => setStaffThreads(await api('admin/support')))}
      onMarkZelleRequestSent={id => run(async () => { await api('admin/zelle-request-sent', { id }); await refreshAdmin(); })}
      onConfirmPayment={id => {
        const reference = prompt('After confirming receipt, enter the bank transaction reference.');
        if (reference) run(async () => { await api('admin/confirm', { id, reference }); await refreshAdmin(); });
      }}
      onCheckPayPal={id => run(async () => { const answer = await api('admin/paypal-check', { id }); await refreshAdmin().catch(() => {}); return answer; })}
      onRecordRefund={(id, payment) => {
        const reference = prompt('After sending the refund through the original payment method, enter its transaction reference.');
        if (reference) run(async () => { await api('admin/refund', { id, reference, payment }); await refreshAdmin(); });
      }}
      onViewRefundEvidence={id => window.open('/api/admin/refund/' + encodeURIComponent(id) + '/evidence', '_blank', 'noopener')}
      onLoadCourseStateRules={() => api('admin/course-state-rules')}
      onSaveCourseStateRule={rule => api('admin/course-state-rules', rule)}
      onDeleteCourseStateRule={rule => api('admin/course-state-rules/delete', rule)} />}
    {page === 'account' && <main id="main-content" tabIndex={-1} className="container design-form"><h1>{register ? t("Create account") : t("Sign in")}</h1>
      {intent?.course && <CheckoutReminder course={intent.course} method={intent.method} locale={locale} />}
      {googleEnabled && <a className="google-sign-in" href={'/api/auth/google' + (locale === 'es' ? '?lang=es' : '')} target="_self">
        <img src="/google-g.svg" width="18" height="18" alt="" />
        <span>{t('Continue with Google')}</span>
      </a>}
      <form className="card" data-clarity-mask="true" onSubmit={signIn}>
        {register && <label>{t("Legal name")}<input className="form-control" name="name" autoComplete="name" required /></label>}
        <label>{t("Email")}<input className="form-control" name="email" type="email" autoComplete="email" required /></label>
        <label>{t("Password")}<input className="form-control" name="password" type="password" minLength={register ? 8 : undefined} autoComplete={register ? 'new-password' : 'current-password'} required /></label>
        <button className="btn-primary">{register ? t("Create account") : t("Sign in")}</button>
      </form>
      {!register && <button type="button" className="link-action" onClick={() => openPublic(siblingUrl('/forgot-password', '', '', locale))}>{t('Forgot password?')}</button>}
      <button className="link-action" onClick={() => setRegister(!register)}>{register ? t("Already registered? Sign in") : t("Create an account")}</button>
    </main>}
    {page === 'acceptance' && pending && <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t("Client information & court acceptance")}</h1><p>{checkoutCourseTitle(pending.course, locale)} · {money(pending.course.paidCents ?? coursePriceCents(pending.course, pending.method))}</p>
      <p>{t(pending.course.paymentReceived ? "We received your payment. You won't be charged again. Tell us which state issued your court order to open your course." : "Confirm with your court or supervising authority that it will accept this specific online course and certificate before you pay.")}</p>
      <form className="card" data-clarity-mask="true" onSubmit={submitAcceptance}>
        <CourtOrderFields locale={locale} state={courtDraft.state} county={courtDraft.county} prompt={!me?.courtOrderState} blockedLine={draftBlocked ? blockedCourseLine(courtDraft.state, locale) : ''} onState={state => setCourtDraft(current => ({ ...current, state }))} onCounty={county => setCourtDraft(current => ({ ...current, county }))} />
        {repeat && <div className="repeat-purchase" role="status">{repeat.lines.map(line => <p key={line}>{line}</p>)}
          {repeat.ownedId && <button type="button" className="btn-primary" disabled={busy} onClick={() => run(() => openOrder(repeat.ownedId))}>{t('Open my course')}</button>}</div>}
        {unpaidLine && !repeat?.ownedId && <p className="repeat-purchase" role="status">{unpaidLine}</p>}
        {!repeat?.ownedId && <>
        <label>{t("Full legal name")}<input className="form-control" name="legalName" defaultValue={me?.name} maxLength={120} required /></label>
        {pending.method === 'zelle' && <label>{t("Email enrolled with Zelle")}
          <input className="form-control" name="paymentEmail" type="email" autoComplete="email"
            defaultValue={me?.email} maxLength={254} required aria-describedby="zelle-email-help" />
          <small id="zelle-email-help">{t("We’ll send the payment request to this address. Change it if you use a different email for Zelle.")}</small>
        </label>}
        <label>{t("Court city")}<input className="form-control" name="city" maxLength={120} required /></label>
        <label>{t("Court or supervising authority")}<input className="form-control" name="authority" maxLength={200} required /></label>
        <label>{t("Date acceptance confirmed")}<input className="form-control" name="date" type="date" max={new Date().toISOString().slice(0, 10)} required /></label>
        <label className="design-checkbox"><input type="checkbox" name="confirmed" required /><span>{t("I verified that my court or supervising authority accepts this specific course and certificate. Acceptance is not guaranteed. If the authority that ordered the course rejects my certificate after I complete the course, I can request a refund of the full amount paid by uploading the rejection letter in my client portal within 30 days of receiving the rejection. Staff review the request. This does not waive my refund or legal rights.")}</span></label>
        <button className="btn-primary" disabled={busy || (draftBlocked && !pending.course.paymentReceived)}>{t(pending.course.paymentReceived ? "Save and open my course" : "Continue to payment")}</button>
        </>}
      </form>
    </main>}
    {page === 'lesson' && order && (order.comingSoon && !order.paid ? <main id="main-content" tabIndex={-1} className="container design-form"><h1>{checkoutCourseTitle(order.course, locale)}</h1>{!order.paymentReceived && <p>{t('Coming soon')}</p>}{order.paymentReceived && <p role="status">{t("We received your payment, but this course isn't available. Our team will review it for a refund. You don't need to pay again.")}</p>}</main> : order.duplicatePayment && !order.paid ? <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t('Second payment under review')}</h1><p>{checkoutCourseTitle(order.course, locale)} · {money(order.amount)}</p><p role="status">{t("We received a second payment for a course you already have. Our team will review it for a refund. You don't need to pay again.")}</p><p>{t('Order reference')}: {order.reference}</p><p><button type="button" className="btn-primary" onClick={() => run(() => loadPortal('classes'))}>{t("Go to my library")}</button></p></main> : order.courseStateBlocked && !order.paid ? <main id="main-content" tabIndex={-1} className="container design-form"><h1>{checkoutCourseTitle(order.course, locale)}</h1><p className="course-state-block" role="status">{cancelledOrderNotice(order.courtOrderState, locale)}</p></main> : !order.paid ? <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t(order.method === 'zelle' && order.zelle && !order.courtStateNeeded ? "Finish payment in your banking app" : order.courtStateNeeded ? "Payment received" : "Awaiting payment")}</h1><p>{checkoutCourseTitle(order.course, locale)} · {money(order.amount)}</p>
      <dl className="payment-summary">
        <div><dt>{t('Order reference')}</dt><dd>{order.reference ?? order.id}</dd></div>
        <div><dt>{t('Payment status')}</dt><dd>{t(order.courtStateNeeded ? 'Payment received' : 'Awaiting payment')}</dd></div>
      </dl>
      {order.method === 'zelle' && !order.paid && !order.paymentReceived && <p>{t("If you already paid or are paying an existing Zelle request, avoid sending a second payment.")}</p>}
      {order.method === 'zelle' && !order.courtStateNeeded ? order.zelle ? <>
        <p>{t("Payment details are on this page. If an order email arrives at {email}, it repeats these details. Pay in your banking app.")
          .replace('{email}', order.paymentEmail ?? '')}</p>
        <p>{t("Open Zelle in your banking app and send {amount} to {recipient} for Company Pro LLC.")
          .replace('{amount}', money(order.amount)).replace('{recipient}', order.zelle)}</p>
        <p>{zelleLocale(locale).payee}</p>
        <p>{zelleLocale(locale).discount}</p>
        <p>{zelleLocale(locale).timing}</p>
        <p>{t("Use the order reference above in the payment memo or notes.")}</p>
        <p>{t("Your course will appear in My Classes as awaiting payment until we confirm your payment.")}</p>
        <p><button type="button" className="btn-primary" onClick={() => run(() => loadPortal('classes'))}>{t("Go to my library")}</button></p>
      </> : <p>{t("Zelle instructions are currently unavailable.")}</p> : order.method === 'paypal' && !order.courtStateNeeded ? <>
        <p>{t("Waiting for PayPal confirmation.")}</p>
        {order.approvalUrl && <a className="btn-secondary" href={order.approvalUrl}>{t("Continue to PayPal")}</a>}
      </> : <>
        {order.courtStateNeeded ? <p role="status">{t("We received your payment. You won't be charged again. Tell us which state issued your court order to open your course.")}</p> : <>
          <p>{t("Waiting for Stripe confirmation.")}</p>
          <p>{t("If you have not paid yet, you can go back to the card page.")}</p>
        </>}
        <p><button className="btn-primary" disabled={busy} onClick={async () => {
          setBusy(true);
          await run(async () => {
            const result = await api('order/' + encodeURIComponent(order.id) + '/card-checkout', { locale }).catch(async error => {
              if (error.message !== 'court_order_state_required') throw error;
              // An older order without the court order state goes back to the court form first.
              // If it is already paid, use the course on the order. It may have left the catalog.
              if (order.courtStateNeeded) return checkout({ ...order.course, id: error.courseId, sellable: true, paymentReceived: true, paidCents: order.amount }, 'stripe');
              const course = (await api('catalog')).find(item => item.id === error.courseId);
              if (!course) throw new Error(t('Course not available for purchase'));
              await checkout(course, 'stripe');
              return null;
            });
            if (!result) return;
            if (result.url) location.assign(result.url);
            else { await openOrder(result.id); setPaymentChecked(true); }
          });
          setBusy(false);
        }}>{t(order.courtStateNeeded ? "Choose court order state" : "Continue to payment")}</button></p>
      </>}
      <button className="btn-secondary" disabled={checkingPayment} onClick={() => run(async () => {
        setCheckingPayment(true);
        setPaymentChecked(false);
        try {
          const path = 'order/' + encodeURIComponent(order.id);
          const next = order.method === 'paypal' ? await api(path + '/paypal-confirm', {}) : await api(path);
          setOrder(next);
          setPaymentChecked(true);
          if (next.paid && next.method === 'zelle') await loadPortal('classes');
        } finally {
          setCheckingPayment(false);
        }
      })}>{t(checkingPayment ? 'Checking payment…' : 'Check payment status')}</button>
      {paymentChecked && <p role="status">{t('Payment has not been confirmed yet.')}</p>}
    </main> : order.cert ? <main id="main-content" tabIndex={-1} className="container design-form"><Certificate locale={certificateDisplayLocale(order.cert, locale)} pageLocale={locale} cert={order.cert} caseNumber={order.caseNumber} /><div className="design-actions no-print"><button className="btn-primary" onClick={() => window.print()}>{t("Print / Save PDF")}</button><a className="link-action" href={'/?verify=' + order.cert.id}>{t("Verification link")}</a>
      {!order.cert.demo && (order.refund ? <span>{t('Refund')} · {t(order.refund.status)}</span> : <button className="btn-secondary" onClick={() => run(() => openRefund(order.id))}>{t('Apply for Refund')}</button>)}</div>
      {!order.course.demo && <CourseFeedback key={order.id} orderId={order.id} locale={locale} />}
    </main> : order.completed ? <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t("Course completed")}</h1><p>{t("Your progress is recorded. No certificate was issued for this enrollment.")}</p>
      {!order.course.demo && <CourseFeedback key={order.id} orderId={order.id} locale={locale} />}
    </main> : <Lesson locale={locale} key={order.id + ':' + order.index} order={order} busy={busy} onSubmit={answer} recordedPlayback={recordedPlayback} />)}
    {(page === 'privacy' || page === 'terms' || page === 'accessibility') && <Policies page={page} locale={locale} onNavigate={(event, href) => { event.preventDefault(); openPublic(href); }} />}
    {page === 'forgot-password' && <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t('Reset your password')}</h1>
      <p>{t('Enter the email on your CourtOrdered.me account. If email delivery is available, we will send a one-hour reset link.')}</p>
      <form className="card" data-clarity-mask="true" onSubmit={event => {
        event.preventDefault();
        const email = new FormData(event.currentTarget).get('email');
        run(async () => {
          const result = await api('password/forgot', { email, locale });
          setResetNotice(result.message || '');
          if (result.resetPath) {
            const reset = new URL(result.resetPath, location.origin);
            const target = siblingUrl(reset.pathname, reset.search, '', locale);
            history.pushState({ page: 'reset-password' }, '', target);
            setHref(target);
            navigate('reset-password');
          }
        });
      }}>
        <label>{t('Email')}<input className="form-control" name="email" type="email" autoComplete="email" required /></label>
        <button className="btn-primary">{t('Send reset link')}</button>
      </form>
      {resetNotice && <p role="status">{t(resetNotice)}</p>}
      <button type="button" className="link-action" onClick={() => openSignIn()}>{t('Back to sign in')}</button>
    </main>}
    {page === 'reset-password' && <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t('Choose a new password')}</h1>
      <form className="card" data-clarity-mask="true" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const password = String(form.get('password') || '');
        const confirm = String(form.get('confirm') || '');
        if (password !== confirm) { setMessage('Those passwords do not match. Enter the same password in both fields.'); return; }
        const token = new URLSearchParams(location.search).get('token') || '';
        run(async () => {
          const result = await api('password/reset', { token, password });
          const home = homePath();
          history.replaceState({ page: 'account' }, '', home);
          setHref(home);
          setPage('account');
          setRegister(false);
          setMessage(result.message || 'Your password was updated. Sign in with your new password.');
        });
      }}>
        <label>{t('New password')}<input className="form-control" name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <label>{t('Confirm new password')}<input className="form-control" name="confirm" type="password" autoComplete="new-password" minLength={8} required /></label>
        <button className="btn-primary">{t('Update password')}</button>
      </form>
      {!new URLSearchParams(location.search).get('token') && <p role="alert">{t('This reset link is missing or incomplete. Request a new password reset.')}</p>}
      <button type="button" className="link-action" onClick={() => openPublic(siblingUrl('/forgot-password', '', '', locale))}>{t('Request a new reset link')}</button>
    </main>}
    {page === 'verify' && <main id="main-content" tabIndex={-1} className="container design-form"><h1>{t("Verify certificate")}</h1><form className="card no-print" data-clarity-mask="true" onSubmit={event => {
      event.preventDefault(); setVerified(null);
      run(async () => setVerified(await api('verify/' + encodeURIComponent(verifyId.trim()))));
    }}><label>{t("Certificate ID")}<input className="form-control" required value={verifyId} onChange={event => setVerifyId(event.target.value)} /></label><button className="btn-primary">{t("Verify")}</button></form>{verified && <Certificate locale={verifyCertificateLocale(verified)} pageLocale={locale} cert={verified} />}</main>}
    <footer className="site-footer no-print">
      <div className="container footer-inner">
        <p className="footer-crisis">
          {locale === 'es'
            ? '¿Necesitas hablar con alguien ahora? Llama al 988 y marca 2 para español, o envía la palabra AYUDA al 988 — Veteranos: llama al 988 y marca 1, o envía un mensaje al 838255'
            : 'Need to talk to someone now? Call or text 988 — Veterans: call 988 and press 1, or text 838255'}
          {' '}<a href="tel:988">{locale === 'es' ? 'Llamar al 988' : 'Call 988'}</a>
          {' · '}<a href="sms:988">{locale === 'es' ? 'Enviar mensaje al 988' : 'Text 988'}</a>
          {' · '}<a href="sms:838255">{locale === 'es' ? 'Mensaje para veteranos al 838255' : 'Text 838255'}</a>
        </p>
        {page !== 'admin' && <>
          <span>{t('Independent education provider · Court acceptance varies · Contact your supervising authority before enrolling.')}</span>
          <nav className="footer-links" aria-label={locale === 'es' ? 'Páginas' : 'Pages'}>
            <a href={locale === 'es' ? '/es/cursos/' : '/courses/'} onClick={event => { event.preventDefault(); openCourses(); }}>{locale === 'es' ? 'Cursos' : 'Courses'}</a>
            <a href={locale === 'es' ? '/es/guias/' : '/guides/'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/guias/' : '/guides/'); }}>{locale === 'es' ? 'Guías' : 'Guides'}</a>
            <a href={locale === 'es' ? '/es/preguntas-frecuentes/' : '/faq/'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/preguntas-frecuentes/' : '/faq/'); }}>{locale === 'es' ? 'Preguntas frecuentes' : 'FAQ'}</a>
            <a href={locale === 'es' ? '/es/acerca-de/' : '/about/'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/acerca-de/' : '/about/'); }}>{locale === 'es' ? 'Acerca de' : 'About'}</a>
            <a href={locale === 'es' ? '/es/aliados/' : '/partners/'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/aliados/' : '/partners/'); }}>{locale === 'es' ? 'Para oficinas y programas' : 'For offices and programs'}</a>
            <a href={locale === 'es' ? '/es/reembolsos/' : '/refunds/'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/reembolsos/' : '/refunds/'); }}>{locale === 'es' ? 'Reembolsos' : 'Refunds'}</a>
            <a href={locale === 'es' ? '/es/privacidad/' : '/privacy'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/privacidad/' : '/privacy'); }}>{locale === 'es' ? 'Privacidad' : 'Privacy'}</a>
            <a href={locale === 'es' ? '/es/terminos/' : '/terms'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/terminos/' : '/terms'); }}>{locale === 'es' ? 'Términos' : 'Terms'}</a>
            <a href={locale === 'es' ? '/es/accesibilidad/' : '/accessibility'} onClick={event => { event.preventDefault(); openPublic(locale === 'es' ? '/es/accesibilidad/' : '/accessibility'); }}>{locale === 'es' ? 'Accesibilidad' : 'Accessibility'}</a>
          </nav>
          <a href="mailto:support@courtordered.me">support@courtordered.me</a>
        </>}
      </div>
    </footer>
  </>;
}

createRoot(document.getElementById('root')).render(<ErrorBoundary><App /></ErrorBoundary>);

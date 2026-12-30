import { localizeCourseTitle } from './lesson-language.mjs';
import { isPurchasable, isRawUuid, isUnsellableCourseUuid } from './catalog-display.mjs';
import { coursePriceCents, ZELLE_DISCOUNT_PERCENT } from './pricing.mjs';
import { educationNotice } from './education-notices.mjs';
import { hourLocale } from './hour-copy.mjs';
import { searchAliasesForTopic, textMatchesQuery } from './search-text.mjs';
import { zelleLocale } from './zelle-copy.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { BookIcon, HeadphonesIcon } from './design/shared/Icons.jsx';
import icons from './design/category-icons.json';
import { blockedCourseLine } from './course-state-gate.mjs';
import { heroRefundSummaryEn, heroRefundSummaryEs, refundBulletEn, refundBulletEs, refundSummaryEn, refundSummaryEs } from './public-copy.mjs';
import { regulatedDisplayLabel } from './eligibility.mjs';
import { storeText } from './store-language.js';
import StorefrontSections from './design/storefront/StorefrontSections.jsx';
import { isWithdrawnCourse } from './unsellable-courses.mjs';
import { slugify } from './site-routes.mjs';
import { hourMatchPrompt, topicOverview } from './topic-overviews.mjs';
import { courseFaqHeading, courseFaqPairs } from './course-faq.mjs';
import { openedInsideSite } from './inside-visit.mjs';
import { guideLinkLabel, guidePathForTopic } from './guide-copy.mjs';
import { EnrollmentNextSteps } from './EnrollmentNextSteps.jsx';

const refundPath = locale => locale === 'es' ? '/es/terminos/#refunds' : '/terms#refunds';

const covers = {
  'Anger Management': ['#12263a', '#0d7377', 'Featured', 'Destacado'],
  'Parenting Education': ['#1e3a5f', '#3b82f6', 'Family Education', 'Educación familiar'],
  'Substance Abuse Education': ['#273043', '#4f46e5', 'Self-Paced', 'A tu ritmo'],
  'Co-Parenting': ['#134e4a', '#10b981', 'Parenting', 'Crianza'],
};

const price = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function isRegulatedTopic(topic) {
  return topic.courses.some(course => course.regulated === true) && topic.courses.every(course => course.sellable !== true);
}

function plannedBlurb(course, locale) {
  if (locale === 'es' && course.descriptionEs) return course.descriptionEs;
  if (course.regulated) return storeText(locale, 'Not offered yet.');
  if (locale === 'es') return storeText(locale, course.description || '');
  return course.description || '';
}

function durationLabel(topic, locale) {
  if (isRegulatedTopic(topic)) return storeText(locale, 'Not offered yet.');
  if (!topic.courses.some(course => course.sellable && !isWithdrawnCourse(course.id))) return storeText(locale, 'Coming soon');
  const ready = topic.courses.filter(course => course.sellable && !isWithdrawnCourse(course.id));
  const hours = (ready.length ? ready : topic.courses).map(course => course.hours).filter(Boolean);
  if (topic.courses.every(course => course.demo)) return storeText(locale, 'Demo');
  if (!hours.length) return storeText(locale, 'Hours pending');
  const low = Math.min(...hours);
  const high = Math.max(...hours);
  const span = low === high ? low : `${low} – ${high}`;
  if (locale === 'es') return `${span} h · ${ready.length ? 'Disponible' : 'Próximamente'}`;
  return `${span} ${high === 1 ? 'hour' : 'hours'} · ${ready.length ? 'Available' : 'Coming soon'}`;
}

function topicHref(topic, locale) {
  if (!topicIsOffered(topic)) return null;
  return locale === 'es' ? `/es/cursos/${slugify(storeText('es', topic.name))}/` : `/courses/${slugify(topic.name)}/`;
}

function followTopicLink(event, open, name) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  open(name);
}

function TopicTile({ topic, open, locale, notice }) {
  const art = Object.hasOwn(icons, topic.name) ? icons[topic.name] : null;
  const href = topicHref(topic, locale);
  const body = <>
    <span className="category-tile-left">
      <span className="cat-icon-box" aria-hidden="true" style={art ? { background: art.background, color: art.color } : { background: '#e6f4f4', color: '#0d7377' }}>
        {art ? <span dangerouslySetInnerHTML={{ __html: art.svg }} /> : <BookIcon />}
      </span>
      <span><span className="cat-name">{topic.label}</span><span className="cat-count">{durationLabel(topic, locale)}</span>{notice && <span className="cat-count">{locale === 'es' ? 'Solo educación. No es tratamiento ni asesoría legal.' : 'Education only. Not treatment or legal advice.'}</span>}</span>
    </span>
    <svg className="cat-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
  </>;
  if (!href) return <button className="category-tile" onClick={() => open(topic.name)}>{body}</button>;
  return <a className="category-tile" href={href} onClick={event => followTopicLink(event, open, topic.name)}>{body}</a>;
}

function PaymentMark({ method }) {
  if (method === 'zelle') return <span className="pay-mark pay-mark-zelle" aria-hidden="true"><span>Z</span></span>;
  if (method === 'paypal') return <span className="pay-mark pay-mark-paypal" aria-hidden="true"><b>PP</b></span>;
  return <span className="pay-mark pay-mark-wallets" aria-hidden="true">
    <span className="pay-card-glyph"><svg viewBox="0 0 24 18" focusable="false"><rect x="1" y="1" width="22" height="16" rx="3" /><path d="M2 6h20" /></svg></span>
    <span className="pay-brand-apple">Apple Pay</span>
    <span className="pay-brand-google"><b>G</b><span>Pay</span></span>
  </span>;
}

function topicIsOffered(topic) {
  return topic.courses.some(course => course.sellable && !isWithdrawnCourse(course.id));
}

function useScrollTrack() {
  const track = useRef(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const update = () => {
    const node = track.current;
    if (!node) return;
    setCanLeft(node.scrollLeft > 4);
    setCanRight(node.scrollLeft + node.clientWidth < node.scrollWidth - 4);
  };
  useEffect(() => {
    update();
    const node = track.current;
    if (!node) return undefined;
    node.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      node.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  });
  const scrollByPage = direction => {
    const node = track.current;
    if (!node) return;
    node.scrollBy({ left: direction * Math.max(180, Math.round(node.clientWidth * 0.8)), behavior: 'smooth' });
  };
  return { track, canLeft, canRight, scrollByPage };
}

// A card the keyboard reaches can be half cut off on a phone. Line it up where a swipe would leave it.
function showFocusedCard(event) {
  const shelf = event.currentTarget;
  const card = event.target;
  if (card.parentElement !== shelf || !card.matches(':focus-visible')) return;
  const shelfBox = shelf.getBoundingClientRect();
  const cardBox = card.getBoundingClientRect();
  if (cardBox.left >= shelfBox.left - 1 && cardBox.right <= shelfBox.right + 1) return;
  card.scrollIntoView({ block: 'nearest', inline: 'start' });
}

function ScrollButtons({ canLeft, canRight, scrollByPage, leftLabel, rightLabel }) {
  return <div className="carousel-arrows">
    <button type="button" className="arrow-btn" aria-label={leftLabel} disabled={!canLeft} onClick={() => scrollByPage(-1)}>
      <span aria-hidden="true">‹</span>
    </button>
    <button type="button" className="arrow-btn" aria-label={rightLabel} disabled={!canRight} onClick={() => scrollByPage(1)}>
      <span aria-hidden="true">›</span>
    </button>
  </div>;
}

function UnavailableTopic({ topic, locale, coursesPath, onBrowseTopics }) {
  const t = label => storeText(locale, label);
  const browse = event => {
    if (!onBrowseTopics) return;
    event.preventDefault();
    onBrowseTopics();
  };
  return <div>
    <section className="cat-hero"><div className="cat-hero-inner"><div>
      <h1 className="cat-hero-title" id="topic-title" tabIndex={-1}>{topic.label}</h1>
    </div></div></section>
    <aside className="stub-notice">
      <p className="stub-notice-title">{isRegulatedTopic(topic) ? t('Not offered yet.') : t('Coming soon')}</p>
      {isRegulatedTopic(topic) && <p>{t("We don't offer this topic right now.")}</p>}
    </aside>
    <p className="stub-links">
      <a className="link-action" href={coursesPath} onClick={browse}>{t('Browse available courses')}</a>
      <a className="link-action" href="mailto:support@courtordered.me">support@courtordered.me</a>
    </p>
  </div>;
}

function DurationPicker({ topic, checkout, locale, onRequestCustomHours, onOpenPolicy, blockedCourseIds = [], courtOrderState = '' }) {
  const t = label => storeText(locale, label);
  const sellableLengths = topic.courses.filter(course => course.sellable && !course.demo && !isWithdrawnCourse(course.id));
  const choices = sellableLengths.length ? sellableLengths : topic.courses;
  const [selectedId, setSelectedId] = useState(() => choices.find(course => course.sellable)?.id ?? choices[0].id);
  const selected = choices.find(course => course.id === selectedId) ?? choices[0];
  const stateBlocked = course => blockedCourseIds.includes(course.id);
  const selectedBlocked = stateBlocked(selected) && Boolean(courtOrderState);
  const availableCourses = sellableLengths;
  const durations = (availableCourses.length ? availableCourses : topic.courses).map(course => course.hours).filter(Number.isFinite);
  const lowHours = durations.length ? Math.min(...durations) : null;
  const highHours = durations.length ? Math.max(...durations) : null;
  const selectedPlanned = selected.planned || selected.status === 'planned';
  const durationScroll = useScrollTrack();
  const overview = topicOverview(topic.name, locale);
  const courseOverview = overview
    || (selectedPlanned ? plannedBlurb(selected, locale) : (locale === 'es' ? (selected.descriptionEs || '') : selected.description));
  const matchHours = hourMatchPrompt(locale);
  return <div>
    <section className="cat-hero"><div className="cat-hero-inner"><div>
      <h1 className="cat-hero-title" id="topic-title" tabIndex={-1}>{topic.label}</h1>
    </div></div></section>
    {educationNotice(topic.name, locale) && <aside className="education-notice"><p>{educationNotice(topic.name, locale)}</p></aside>}
    <div className="duration-header">
      <h2 id="duration-label">{t("Choose your course length")}</h2>
      <ScrollButtons canLeft={durationScroll.canLeft} canRight={durationScroll.canRight} scrollByPage={durationScroll.scrollByPage} leftLabel={t('Scroll course lengths left')} rightLabel={t('Scroll course lengths right')} />
    </div>
    <p className="hour-match-prompt" id="hour-match-prompt">{matchHours}</p>
    {guidePathForTopic(topic.name, locale) && <p className="course-guide-link"><a href={guidePathForTopic(topic.name, locale)} onClick={event => { event.preventDefault(); onOpenPolicy(guidePathForTopic(topic.name, locale)); }}>{guideLinkLabel(locale)}</a></p>}
    <div className="duration-track" id="duration-options" role="group" aria-labelledby="duration-label" aria-describedby="hour-match-prompt" ref={durationScroll.track}>
      {choices.map(course => {
        const hoursName = course.demo ? t("Demo") : course.hours ? `${course.hours} ${locale === 'es' ? (course.hours === 1 ? 'hora' : 'horas') : (course.hours === 1 ? 'hour' : 'hours')}` : t("Hours pending");
        const blockedName = stateBlocked(course) && courtOrderState ? blockedCourseLine(courtOrderState, locale) : '';
        return <button key={course.id} className={'duration-card' + (selected.id === course.id ? ' selected' : '') + (course.sellable && !isWithdrawnCourse(course.id) ? '' : ' unavailable') + (stateBlocked(course) ? ' state-blocked' : '')} aria-pressed={selected.id === course.id} aria-label={blockedName ? `${hoursName}. ${blockedName}` : undefined} onClick={() => setSelectedId(course.id)}>
          <strong className="dur-hours">{hoursName}</strong>
          <small className="dur-meta">{stateBlocked(course) ? '' : course.sellable && !isWithdrawnCourse(course.id) ? t("Available") : t("Coming soon")}</small>
          {isPurchasable(course) && !course.demo && !isWithdrawnCourse(course.id) && <small className="dur-price">{price.format(coursePriceCents(course) / 100)}</small>}
        </button>;
      })}
    </div>
    <div className="enroll-panel"><div className="enroll-info" aria-live="polite">
      {locale === 'es' && !selected.titleEs && !selectedPlanned && <p>Algunas lecciones solo están disponibles en inglés.</p>}
      <h3 lang={locale}>{topic.label}</h3>
      {!selectedPlanned && locale !== 'es' && selected.description && <p lang="en">{selected.description}</p>}
      {!selectedPlanned && locale === 'es' && selected.descriptionEs && <p>{selected.descriptionEs}</p>}
      {selectedPlanned && <p>{plannedBlurb(selected, locale)}</p>}
      {selected.demo && <p>{t("Free demo · no court credit")}</p>}
      {isPurchasable(selected) && !selected.demo && !selectedBlocked && <p className="enroll-total-price">{selected.hours} {t(selected.hours === 1 ? "hour" : "hours")} · {price.format(coursePriceCents(selected) / 100)}</p>}
      {isPurchasable(selected) && !selected.demo && !selectedBlocked && selected.zelleEnabled && <p>{zelleLocale(locale).discount}</p>}
      {isPurchasable(selected) && !selected.demo && !selectedBlocked && selected.zelleEnabled && <p>{t('Save {percent}% with Zelle').replace('{percent}', ZELLE_DISCOUNT_PERCENT)} · {price.format(coursePriceCents(selected, 'zelle') / 100)}</p>}
      {isPurchasable(selected) && !selected.demo && !selectedBlocked && selected.zelleEnabled && <p>{zelleLocale(locale).payee}</p>}
      {isPurchasable(selected) && !selected.demo && !selectedBlocked && selected.zelleEnabled && <p>{zelleLocale(locale).timing}</p>}
      {!isPurchasable(selected) && <p>{t("Enrollment is currently unavailable for this option.")}</p>}
    </div>
    {selectedBlocked && <p className="course-state-block" role="status">{blockedCourseLine(courtOrderState, locale)}</p>}
    {isPurchasable(selected) && !selectedBlocked && <div className="enroll-actions">
      {!selected.demo && <p className="hour-match-prompt">{matchHours}</p>}
      {!selected.demo && <p>{t("Confirm that your court accepts the specific course before you enroll.")}</p>}
      {selected.demo && <button className="btn-primary" onClick={() => checkout(selected, 'demo')}>{t("Try demo")}</button>}
      {!selected.demo && <div className="payment-methods" role="group" aria-label={locale === 'es' ? 'Métodos de pago' : 'Payment methods'}>
        {selected.zelleEnabled && <button className="payment-method payment-method-zelle" onClick={() => checkout(selected, 'zelle')} aria-label={t('Enroll with Zelle')}><PaymentMark method="zelle" /><span>{t('Zelle')}</span></button>}
        {selected.cardEnabled && <button className="payment-method payment-method-wallets" onClick={() => checkout(selected, 'stripe')} aria-label={(locale === 'es' ? 'Tarjeta y billeteras' : 'Card + wallets') + ': ' + t('Card, Apple Pay or Google Pay')}><PaymentMark method="wallets" /><span>{locale === 'es' ? 'Tarjeta y billeteras' : 'Card + wallets'}</span></button>}
        {selected.paypalEnabled && <button className="payment-method payment-method-paypal" onClick={() => checkout(selected, 'paypal')} aria-label={t('Pay with PayPal')}><PaymentMark method="paypal" /><span>PayPal</span></button>}
      </div>}
      {!selected.demo && <p className="payment-assurance">{locale === 'es' ? refundSummaryEs : refundSummaryEn}{' '}
        <a href={refundPath(locale)} onClick={event => { event.preventDefault(); onOpenPolicy(refundPath(locale)); }}>{locale === 'es' ? 'Términos de reembolso' : 'Refund terms'}</a>
      </p>}
    </div>}</div>
    <section className="duration-details store-course-details" aria-label={t('Course details')}>
      <p className="store-course-meta">
        {lowHours !== null && highHours !== null
          ? `${lowHours}${lowHours === highHours ? '' : `–${highHours}`} ${locale === 'es' ? (highHours === 1 ? 'hora' : 'horas') : (highHours === 1 ? 'hour' : 'hours')}`
          : t('Hours pending')} · {t('Self-paced')} · {t('Read or listen')}{availableCourses.length ? ` · $1 ${locale === 'es' ? 'por hora' : 'per hour'}` : ''}
      </p>
      {courseOverview && <p>{courseOverview}</p>}
      <p>{hourLocale(locale).details}</p>
      <button type="button" className="link-action" onClick={onRequestCustomHours}>{hourLocale(locale).unlisted}</button>
      <strong>{t('Includes')}:</strong>
      <ul className="course-includes">
        <li>{t('Downloadable certificate with verification code')}</li>
        <li>{t('Ability to reprint the certificate anytime')}</li>
        <li>{locale === 'es' ? refundBulletEs : refundBulletEn}</li>
      </ul>
    </section>
    {availableCourses.length > 0 && <section className="course-faq" aria-label={courseFaqHeading(locale)}>
      <h2>{courseFaqHeading(locale)}</h2>
      {courseFaqPairs({ courses: availableCourses }, locale).map(([question, answer]) => <section key={question}>
        <h3>{question}</h3>
        <p>{answer}</p>
      </section>)}
    </section>}
    {availableCourses.length > 0 && <EnrollmentNextSteps locale={locale} />}
  </div>;
}

function topicFromHash(href) {
  const hash = String(href || '').includes('#') ? String(href).slice(String(href).indexOf('#') + 1) : '';
  return new URLSearchParams(hash).get('topic');
}

export default function Storefront({ catalog, checkout, categoryFor, query, clearSearch, locale, previewLesson, resumeOrder, onResume, onOpenPortal, onApplyForHelp, onRequestCustomHours, onOpenPolicy, activeTopic = null, onOpenTopic, onBrowseTopics, coursesPath = '/courses/', view = 'home', href = '', blockedCourseIds = [], courtOrderState = '' }) {
  const t = label => storeText(locale, label);
  const [showAll, setShowAll] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const shelfScroll = useScrollTrack();
  const hashTopic = topicFromHash(href);
  const selectedTopic = activeTopic || hashTopic;
  const term = query.trim();
  const indexPage = view === 'index' && !term;

  useEffect(() => {
    const inside = openedInsideSite();
    if (!selectedTopic || term) return;
    window.scrollTo(0, 0);
    // A direct visit starts at the top so Tab reaches the skip link. A course opened inside the site moves focus to its heading.
    if (inside) document.getElementById('topic-title')?.focus({ preventScroll: true });
  }, [selectedTopic, term, catalog.length]);
  const groups = new Map();
  for (const course of catalog) {
    if (isRawUuid(course.id) || isUnsellableCourseUuid(course.id, course.sellable)) continue;
    const name = regulatedDisplayLabel(course.demo ? course.title : categoryFor(course));
    if (!groups.has(name)) {
      groups.set(name, { name, label: t(name), courses: [] });
    }
    groups.get(name).courses.push(course);
  }

  const topics = Array.from(groups.values());
  for (const topic of topics) {
    const plannedCourse = course => course.planned || course.status === 'planned';
    const publishedDurations = new Set(topic.courses.filter(course => !plannedCourse(course)).map(course => course.hours));
    topic.courses = topic.courses.filter(course => !plannedCourse(course) || !publishedDurations.has(course.hours));
    const hourless = topic.courses.filter(course => plannedCourse(course) && !course.hours);
    if (hourless.length > 1) {
      const keep = hourless[0];
      topic.courses = topic.courses.filter(course => course === keep || !hourless.includes(course));
    }
    topic.courses.sort((first, second) => (first.hours || Infinity) - (second.hours || Infinity));
  }

  const matches = topics.filter(topic => textMatchesQuery([
    topic.name,
    storeText('en', topic.name),
    storeText('es', topic.name),
    ...searchAliasesForTopic(topic.name),
    ...topic.courses.flatMap(course => [course.title, course.titleEs, course.description, course.descriptionEs]),
  ], term));
  const current = term ? null : groups.get(selectedTopic);
  const openTopic = name => {
    clearSearch();
    if (onOpenTopic) onOpenTopic(name);
    else location.hash = new URLSearchParams({ topic: name }).toString();
  };
  if (current) return <div className="container catalog-topic">
    <div className="breadcrumb"><a href={coursesPath} onClick={event => { if (!onBrowseTopics) return; event.preventDefault(); onBrowseTopics(); }}>{t("← All course topics")}</a></div>
    {topicIsOffered(current)
      ? <DurationPicker key={current.name} topic={current} checkout={checkout} locale={locale} onRequestCustomHours={onRequestCustomHours} onOpenPolicy={onOpenPolicy} blockedCourseIds={blockedCourseIds} courtOrderState={courtOrderState} />
      : <UnavailableTopic key={current.name} topic={current} locale={locale} coursesPath={coursesPath} onBrowseTopics={onBrowseTopics} />}
  </div>;

  const ordered = [...matches].sort((left, right) => {
    const priority = topic => Object.keys(icons).indexOf(topic.name);
    return (priority(left) < 0 ? Infinity : priority(left)) - (priority(right) < 0 ? Infinity : priority(right));
  });
  const availableTopics = ordered.filter(topicIsOffered);
  const recommendations = availableTopics.filter(topic =>
    topic.courses.some(course => course.sellable === true && !course.demo && !isWithdrawnCourse(course.id))
  );
  const unavailableTopics = ordered.filter(topic => !topicIsOffered(topic));
  const defaultTopics = term ? ordered : availableTopics;
  const visibleTopics = term || indexPage || showAll ? defaultTopics : defaultTopics.slice(0, 6);

  return <>
    {!term && !indexPage && <section className="hero-band"><div className="container hero-grid">
      <div>
        <span className="hero-eyebrow">{locale === 'es' ? 'Educación en línea' : 'Online education'}</span>
        <h1 className="hero-title">{locale === 'es' ? 'Completa tus cursos ordenados por el tribunal donde quieras y cuando quieras — por $1 por hora.' : 'Complete your court-ordered courses anywhere, anytime — for $1 per hour.'}</h1>
        <p className="hero-copy">{locale === 'es' ? `A tu ritmo. Lee o escucha en cualquier dispositivo. ${heroRefundSummaryEs}` : `Self-paced. Read or listen on any device. ${heroRefundSummaryEn}`}{' '}<a href={refundPath(locale)} onClick={event => { event.preventDefault(); onOpenPolicy(refundPath(locale)); }}>{locale === 'es' ? 'Ver política completa.' : 'Read the full refund policy.'}</a></p>
        <div className="hero-ctas"><a className="btn-primary" href={coursesPath} onClick={event => { if (!onBrowseTopics) return; event.preventDefault(); onBrowseTopics(); }}>{t("Browse courses")}</a>{previewLesson && <button className="btn-secondary" onClick={previewLesson}>{locale === 'es' ? 'Curso de prueba gratuito · sin cuenta' : 'Free Trial Course · No Account Needed'}</button>}</div>
      </div>
      <div className="hero-art-card">
        {resumeOrder ? <>
          <h2 className="hero-art-title">{localizeCourseTitle(resumeOrder.courseTitle, locale, resumeOrder.courseTitleEs)}</h2>
          <div className="hero-art-meta">{t('Completed instructional time: {time}').replace('{time}', new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute' }).format(resumeOrder.completedMinutes))}</div>
          <div className="hero-art-meta">{t('Next checkpoint: {lesson}').replace('{lesson}', () => (locale === 'es' && resumeOrder.currentLessonTitleEs) || resumeOrder.currentLessonTitle || '')}</div>
          <button className="btn-secondary" onClick={onResume}>{t('Resume course')}</button>
        </> : <>
        <span className="hero-cert-badge">{t("Get your certificate")}</span>
        <div className="hero-art-title">{recommendations[0]?.label || (locale === 'es' ? 'Cursos a tu ritmo' : 'Self-paced courses')}</div>
        <div className="hero-art-meta">{locale === 'es' ? 'Lee o escucha en cualquier dispositivo.' : 'Read or listen on any device.'}</div>
        <div className="hero-mode-pills"><span className="hero-mode-pill"><BookIcon /> {locale === 'es' ? 'Leer' : 'Read Mode'}</span><span className="hero-mode-pill"><HeadphonesIcon /> {locale === 'es' ? 'Escuchar' : 'Audio Mode'}</span></div>
        </>}
      </div>
    </div></section>}
    {!term && !indexPage && <section className="trust-strip" aria-label={locale === 'es' ? 'Por qué CourtOrdered.me' : 'Why CourtOrdered.me'}><div className="container">
      <ul className="trust-grid">
        <li><strong>{locale === 'es' ? '$1 por hora' : '$1/hour'}</strong><span>{locale === 'es' ? 'Cursos en línea a tu propio ritmo.' : 'Self-paced online courses.'}</span></li>
        <li><strong>{locale === 'es' ? '100% propiedad de veteranos' : '100% veteran-owned'}</strong><span>{locale === 'es' ? 'CourtOrdered.me es una empresa independiente.' : 'CourtOrdered.me is an independent company.'}</span></li>
        <li><strong>{locale === 'es' ? 'Personas que han pasado por el sistema legal' : 'People who have been through the legal system'}</strong><span>{locale === 'es' ? 'Empleamos a personas que conocen estos requisitos de primera mano.' : 'We employ people who know these requirements firsthand.'}</span></li>
        <li><strong>{locale === 'es' ? 'Apoyo a la defensa legal' : 'Support for legal defense'}</strong><span>{locale === 'es' ? 'Donamos una parte de las ganancias a la defensa legal de personas que lo necesitan.' : 'We donate a portion of profits to legal defense for people in need.'}</span></li>
      </ul>
      <p className="trust-refund">{locale === 'es'
        ? 'Si la autoridad que ordenó el curso rechaza tu certificado después de completarlo, sube la carta de rechazo en tu portal de cliente dentro de 30 días de recibir el rechazo. El equipo revisa la solicitud y reembolsa el monto total pagado si se aprueba.'
        : 'If the authority that ordered the course rejects your certificate after you complete the course, upload the rejection letter in your client portal within 30 days of receiving the rejection. Staff review the request and refund approved requests in full.'}{' '}<a href={refundPath(locale)} onClick={event => { event.preventDefault(); onOpenPolicy(refundPath(locale)); }}>{locale === 'es' ? 'Ver política completa.' : 'Read the full refund policy.'}</a></p>
    </div></section>}
    {!term && !indexPage && recommendations.length > 0 && <section className="section-block"><div className="container">
      <div className="section-header"><div><h2 className="section-title">{locale === 'es' ? t("Recommended classes") : 'Recommended Classes'}</h2><p className="section-subtitle">{locale === 'es' ? 'Explora los temas destacados' : 'Browse featured course topics'}</p></div>
        <div className="shelf-header-actions">
          <ScrollButtons canLeft={shelfScroll.canLeft} canRight={shelfScroll.canRight} scrollByPage={shelfScroll.scrollByPage} leftLabel={locale === 'es' ? 'Desplazar los cursos recomendados a la izquierda' : 'Scroll recommended classes left'} rightLabel={locale === 'es' ? 'Desplazar los cursos recomendados a la derecha' : 'Scroll recommended classes right'} />
          <a className="link-action" href={coursesPath} onClick={event => { if (!onBrowseTopics) return; event.preventDefault(); onBrowseTopics(); }}>
            {locale === 'es' ? 'Ver todos los cursos' : 'Browse all courses'}
          </a>
        </div>
      </div>
      <div className="shelf-scroll" ref={shelfScroll.track} onFocus={showFocusedCard}>{recommendations.map(topic => {
        const [from, to, badge, badgeEs] = Object.hasOwn(covers, topic.name)
          ? covers[topic.name]
          : ['#075c62', '#10334a', 'Available', 'Disponible'];
        const href = topicHref(topic, locale);
        const card = <>
          <span className="course-cover" style={{ background: `linear-gradient(145deg, ${from}, ${to})` }}>
            <span className="cover-badge">{locale === 'es' ? badgeEs : badge}</span>
            <span><span className="cover-art-title">{topic.label}</span><span className="cover-art-hours">{durationLabel(topic, locale)}</span></span>
          </span>
          <span className="course-card-title">{topic.label}</span>
          <span className="course-card-meta">{t("Read or listen")}</span>
          {educationNotice(topic.name, locale) && <span className="course-card-meta">{locale === 'es' ? 'Solo educación. No es tratamiento ni asesoría legal.' : 'Education only. Not treatment or legal advice.'}</span>}
        </>;
        if (!href) return <button key={topic.name} className="course-card design-cover-button" onClick={() => openTopic(topic.name)}>{card}</button>;
        return <a key={topic.name} className="course-card design-cover-button" href={href} onClick={event => followTopicLink(event, openTopic, topic.name)}>{card}</a>;
      })}</div>
    </div></section>}
    {!term && !indexPage && <StorefrontSections locale={locale} catalog={catalog} onOpenPortal={onOpenPortal} onApplyForHelp={onApplyForHelp} onRequestCustomHours={onRequestCustomHours} />}
    {!term && !indexPage && <section className="benefits-strip"><div className="container benefits-grid">
      {[[t("Read or listen"),t("Choose how you work through each lesson.")],[t("Learn on your schedule"),t("Pick up where you left off.")],[t("Get your certificate"),t("Access and reprint it after completion.")]].map(([title, copy]) => <div className="benefit-block" key={title}><h3 className="benefit-title">{title}</h3><p className="benefit-desc">{copy}</p></div>)}
    </div></section>}
    <section id="course-topics" className="section-block"><div className="container">
      <div className="section-header">
        <div>{indexPage ? <h1 className="section-title">{locale === 'es' ? t("Choose your course") : 'Choose your course'}</h1> : <h2 className="section-title">{term ? t("Search results") : locale === 'es' ? t("Choose your course") : 'Course Categories'}</h2>}<p className="section-subtitle">{t("Choose your course length")}</p></div>
        {!term && !indexPage && availableTopics.length > 6 && <button className="link-action" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? (locale === 'es' ? 'Mostrar menos' : 'Show fewer categories') : (locale === 'es' ? 'Ver todas las categorías disponibles' : 'View all available categories')}</button>}
      </div>
      <div className="category-grid">{visibleTopics.map(topic => <TopicTile key={topic.name} topic={topic} open={openTopic} locale={locale} notice={educationNotice(topic.name, locale)} />)}</div>
      {!term && unavailableTopics.length > 0 && <div className="future-topics">
        <button className="link-action" aria-expanded={showUnavailable} aria-controls="future-course-topics" onClick={() => setShowUnavailable(value => !value)}>{showUnavailable ? (locale === 'es' ? 'Ocultar temas futuros' : 'Hide future topics') : (locale === 'es' ? `Ver ${unavailableTopics.length} temas futuros` : `View ${unavailableTopics.length} future topics`)}</button>
        {showUnavailable && <div id="future-course-topics" className="category-grid future-topic-grid">{unavailableTopics.map(topic => <TopicTile key={topic.name} topic={topic} open={openTopic} locale={locale} notice={educationNotice(topic.name, locale)} />)}</div>}
      </div>}
      {!ordered.length && <p>{term ? t("No topics match your search.") : t("No course topics are listed yet.")}</p>}
    </div></section>
  </>;
}

import React, { useEffect, useRef } from 'react';
import { coursePaths, guideCards, guideCopy, guideCtas, guidesIndexCopy } from './guide-copy.mjs';
import { openedInsideSite } from './inside-visit.mjs';

function useHeadingFocus(pageId) {
  const heading = useRef(null);
  useEffect(() => {
    if (openedInsideSite()) heading.current?.focus({ preventScroll: true });
  }, [pageId]);
  return heading;
}

function GuideLink({ href, children, onNavigate }) {
  return <a href={href} onClick={event => {
    // Ctrl, Cmd, Shift and Alt clicks keep the browser's own behavior, such as opening a new tab.
    if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(href);
  }}>{children}</a>;
}

function CtaList({ items, onNavigate }) {
  return <p className="guide-ctas">{items.map(item => (
    <GuideLink key={item.href} href={item.href} onNavigate={onNavigate}>{item.label}</GuideLink>
  ))}</p>;
}

export function GuidesIndexPage({ locale = 'en', onNavigate }) {
  const copy = guidesIndexCopy(locale);
  const paths = coursePaths(locale);
  const cards = guideCards(locale);
  const heading = useHeadingFocus('guides');
  return <main id="main-content" tabIndex={-1} className="container section-block guide-page">
    <h1 ref={heading} tabIndex={-1}>{copy.heading}</h1>
    <p>{copy.intro}</p>
    <section>
      <h2>{copy.directoryHeading}</h2>
      <div className="guide-card-grid">
        {cards.map(card => <article className="store-info-panel guide-card" key={card.id}>
          <h3><GuideLink href={card.path} onNavigate={onNavigate}>{card.heading}</GuideLink></h3>
          <p>{card.description}</p>
        </article>)}
      </div>
    </section>
    <section className="store-info-panel">
      <h2>{copy.coursesHeading}</h2>
      <p>{copy.coursesIntro}</p>
      <p className="guide-ctas">
        <GuideLink href={paths.courses} onNavigate={onNavigate}>{copy.allCourses}</GuideLink>
        <GuideLink href={paths.anger} onNavigate={onNavigate}>{copy.angerCourse}</GuideLink>
        <GuideLink href={paths.theft} onNavigate={onNavigate}>{copy.theftCourse}</GuideLink>
        <GuideLink href={paths.conflict} onNavigate={onNavigate}>{copy.conflictCourse}</GuideLink>
        <GuideLink href={paths.impulse} onNavigate={onNavigate}>{copy.impulseCourse}</GuideLink>
        <GuideLink href={paths.victim} onNavigate={onNavigate}>{copy.victimCourse}</GuideLink>
        <GuideLink href={paths.life} onNavigate={onNavigate}>{copy.lifeCourse}</GuideLink>
        <GuideLink href={paths.stress} onNavigate={onNavigate}>{copy.stressCourse}</GuideLink>
        <GuideLink href={paths.communication} onNavigate={onNavigate}>{copy.communicationCourse}</GuideLink>
        <GuideLink href={paths.cognitive} onNavigate={onNavigate}>{copy.cognitiveCourse}</GuideLink>
        <GuideLink href={paths.emotional} onNavigate={onNavigate}>{copy.emotionalCourse}</GuideLink>
        <GuideLink href={paths.accountability} onNavigate={onNavigate}>{copy.accountabilityCourse}</GuideLink>
        <GuideLink href={paths.bullying} onNavigate={onNavigate}>{copy.bullyingCourse}</GuideLink>
        <GuideLink href={paths.vandalism} onNavigate={onNavigate}>{copy.vandalismCourse}</GuideLink>
        <GuideLink href={paths.gambling} onNavigate={onNavigate}>{copy.gamblingCourse}</GuideLink>
        <GuideLink href={paths.socialMedia} onNavigate={onNavigate}>{copy.socialMediaCourse}</GuideLink>
        <GuideLink href={paths.truancy} onNavigate={onNavigate}>{copy.truancyCourse}</GuideLink>
        <GuideLink href={paths.childAbuse} onNavigate={onNavigate}>{copy.childAbuseCourse}</GuideLink>
        <GuideLink href={paths.ebike} onNavigate={onNavigate}>{copy.ebikeCourse}</GuideLink>
        <GuideLink href={paths.financial} onNavigate={onNavigate}>{copy.financialCourse}</GuideLink>
        <GuideLink href={paths.relationships} onNavigate={onNavigate}>{copy.relationshipsCourse}</GuideLink>
      </p>
    </section>
  </main>;
}

export function GuidePage({ locale = 'en', guideId, onNavigate }) {
  const heading = useHeadingFocus(guideId);
  const copy = guideCopy(guideId, locale);
  if (!copy) return null;
  const ctas = guideCtas(guideId, locale);
  return <main id="main-content" tabIndex={-1} className="container section-block guide-page">
    <p className="guide-back"><GuideLink href={coursePaths(locale).guides} onNavigate={onNavigate}>{locale === 'es' ? '← Todas las guías' : '← All guides'}</GuideLink></p>
    <article className="store-info-panel">
      <h1 ref={heading} tabIndex={-1}>{copy.heading}</h1>
      <p>{copy.intro}</p>
      <p>{copy.disclaimer}</p>
      {copy.checklist && <>
        <h2>{copy.checklistHeading}</h2>
        <p>{copy.checklistIntro}</p>
        <ol className="guide-checklist">{copy.checklist.map(item => <li key={item}>{item}</li>)}</ol>
      </>}
      {copy.howHeading && <><h2>{copy.howHeading}</h2><p>{copy.howBody}</p></>}
      {copy.hoursHeading && <><h2>{copy.hoursHeading}</h2><p>{copy.hoursBody}</p></>}
      {copy.confirmHeading && <><h2>{copy.confirmHeading}</h2><p>{copy.confirmBody}</p></>}
      {copy.formatHeading && <><h2>{copy.formatHeading}</h2><p>{copy.formatBody}</p></>}
      {copy.certificateHeading && <><h2>{copy.certificateHeading}</h2><p>{copy.certificateBody}</p></>}
      {copy.refundHeading && <><h2>{copy.refundHeading}</h2><p>{copy.refundBody}</p></>}
      <h2>{copy.ctaHeading}</h2>
      <CtaList items={ctas} onNavigate={onNavigate} />
    </article>
    <section className="course-faq" aria-label={copy.faqHeading}>
      <h2>{copy.faqHeading}</h2>
      {copy.faqs.map(([question, answer]) => <section key={question}>
        <h3>{question}</h3>
        <p>{answer}</p>
      </section>)}
    </section>
  </main>;
}

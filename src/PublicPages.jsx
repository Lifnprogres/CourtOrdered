import { faqFor } from './faq-copy.mjs';
import { aboutEn, aboutEs, acceptanceEn, acceptanceEs, refundParagraphEn, refundParagraphEs } from './public-copy.mjs';
import React from 'react';

export function FaqPage({ locale = 'en', catalog = [] }) {
  const es = locale === 'es';
  const pairs = faqFor(locale, catalog);
  return <main className="container section-block">
    <h1>{es ? 'Preguntas frecuentes' : 'Frequently Asked Questions'}</h1>
    <p>{es ? acceptanceEs : acceptanceEn}</p>
    <div className="store-info-panel store-faq">
      {pairs.map(([question, answer]) => <section key={question}><h2>{question}</h2><p>{answer}</p></section>)}
    </div>
  </main>;
}

export function AboutPage({ locale = 'en' }) {
  const es = locale === 'es';
  const paragraphs = es ? aboutEs : aboutEn;
  return <main className="container section-block">
    <h1>{es ? 'Acerca de CourtOrdered.me' : 'About CourtOrdered.me'}</h1>
    <article className="store-info-panel">
      {paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
    </article>
  </main>;
}

export function RefundPage({ locale = 'en' }) {
  const es = locale === 'es';
  return <main className="container section-block">
    <h1>{es ? 'Política de reembolso' : 'Refund policy'}</h1>
    <article className="store-info-panel">
      <p>{es ? acceptanceEs : acceptanceEn}</p>
      <p>{es ? refundParagraphEs : refundParagraphEn}</p>
    </article>
  </main>;
}

export function NotFoundPage({ locale = 'en' }) {
  const es = locale === 'es';
  return <main className="container section-block">
    <h1>{es ? 'Página no encontrada' : 'Page not found'}</h1>
    <p>{es ? 'Esa página no está disponible.' : 'That page is not available.'}</p>
    <p><a href={es ? '/es/' : '/'}>{es ? 'Inicio' : 'Home'}</a></p>
  </main>;
}

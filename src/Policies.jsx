import React from 'react';
import { policyCopy } from './policy-copy.mjs';

export default function Policies({ page, locale, onNavigate }) {
  const language = locale === 'es' ? 'es' : 'en';
  const policy = policyCopy[page]?.[language];
  if (!policy) return null;
  const links = [
    ['/privacy', 'privacy', language === 'es' ? 'Privacidad' : 'Privacy'],
    ['/terms', 'terms', language === 'es' ? 'Términos' : 'Terms'],
    ['/accessibility', 'accessibility', language === 'es' ? 'Accesibilidad' : 'Accessibility'],
  ];
  return <main className="container section-block policy-page">
    <h1>{policy.title}</h1>
    <p className="policy-updated">{language === 'es' ? 'Actualizado' : 'Updated'} {policy.updated}</p>
    <article className="store-info-panel">
      {policy.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
    </article>
    <nav className="policy-links" aria-label={language === 'es' ? 'Páginas de políticas' : 'Policy pages'}>
      {links.filter(([, id]) => id !== page).map(([href, id, label]) =>
        <a key={id} href={href} onClick={event => onNavigate(event, href)}>{label}</a>)}
    </nav>
  </main>;
}

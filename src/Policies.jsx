import React, { useEffect } from 'react';
import { policyCopy } from './policy-copy.mjs';

export default function Policies({ page, locale, onNavigate }) {
  const language = locale === 'es' ? 'es' : 'en';
  const policy = policyCopy[page]?.[language];
  useEffect(() => {
    const id = location.hash.replace(/^#/, '');
    if (!id) return undefined;
    const target = document.getElementById(id);
    if (!target) return undefined;
    target.scrollIntoView();
    if (id === 'refunds') target.focus({ preventScroll: true });
    return undefined;
  }, [page, language]);
  if (!policy) return null;
  const links = language === 'es'
    ? [
      ['/es/privacidad/', 'privacy', 'Privacidad'],
      ['/es/terminos/', 'terms', 'Términos'],
      ['/es/accesibilidad/', 'accessibility', 'Accesibilidad'],
    ]
    : [
      ['/privacy', 'privacy', 'Privacy'],
      ['/terms', 'terms', 'Terms'],
      ['/accessibility', 'accessibility', 'Accessibility'],
    ];
  return <main id="main-content" tabIndex={-1} className="container section-block policy-page">
    <h1>{policy.title}</h1>
    <p className="policy-updated">{language === 'es' ? 'Actualizado' : 'Updated'} {policy.updated}</p>
    <article className="store-info-panel">
      {policy.paragraphs.map(paragraph => {
        const refunds = /30/.test(paragraph) && /full amount paid|monto total pagado/i.test(paragraph);
        if (!refunds) return <p key={paragraph}>{paragraph}</p>;
        return <p key={paragraph} id="refunds" tabIndex={-1}>{paragraph}</p>;
      })}
    </article>
    <nav className="policy-links" aria-label={language === 'es' ? 'Páginas de políticas' : 'Policy pages'}>
      {links.filter(([, id]) => id !== page).map(([href, id, label]) =>
        <a key={id} href={href} onClick={event => onNavigate(event, href)}>{label}</a>)}
    </nav>
  </main>;
}

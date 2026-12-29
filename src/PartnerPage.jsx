import React, { useState } from 'react';
import { PortalCertificate } from './design/client/CertificateSheet.jsx';
import { partnerCopy, partnerRow, sampleCertificate } from './partner-copy.mjs';
import { sellableTopics } from './site-routes.mjs';

export function PartnerPage({ locale = 'en', catalog = [] }) {
  const es = locale === 'es';
  const copy = partnerCopy[es ? 'es' : 'en'];
  const rows = sellableTopics(catalog).map(topic => partnerRow(topic, locale));
  const [status, setStatus] = useState('');
  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(copy.message);
      setStatus(copy.copied);
    } catch {
      setStatus(copy.copyFailed);
    }
  };
  return <main id="main-content" tabIndex={-1} className="container section-block guide-page partner-kit">
    <h1>{copy.heading}</h1>
    <p>{copy.intro}</p>
    <p className="no-print"><button type="button" className="btn-secondary" onClick={() => window.print()}>{copy.print}</button></p>
    <section className="store-info-panel">
      <h2>{copy.stepsHeading}</h2>
      <ol>{copy.steps.map(step => <li key={step}>{step}</li>)}</ol>
      <p><a href={es ? '/es/guias/como-confirmar-aceptacion-del-tribunal/' : '/guides/how-to-confirm-court-acceptance/'}>{copy.guideLink}</a></p>
    </section>
    <section className="store-info-panel">
      <h2>{copy.catalogHeading}</h2>
      <p>{copy.catalogIntro}</p>
      {rows.length ? <table className="partner-table">
        <thead><tr>{copy.columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.href}>
          <th scope="row"><a href={row.href}>{row.name}</a></th><td>{row.hours}</td><td>{row.price}</td>
        </tr>)}</tbody>
      </table> : <p>{copy.empty}</p>}
    </section>
    <section className="store-info-panel">
      <h2>{copy.messageHeading}</h2>
      <blockquote className="partner-message">{copy.message}</blockquote>
      <p className="no-print"><button type="button" className="btn-secondary" onClick={copyMessage}>{copy.copy}</button> <span role="status">{status}</span></p>
    </section>
    <section className="store-info-panel partner-certificate">
      <h2>{copy.certificateHeading}</h2>
      <p>{copy.certificateIntro}</p>
      <PortalCertificate cert={sampleCertificate} locale={locale} pageLang={locale} />
      <h3>{copy.certificateFactsHeading}</h3>
      <ul>{copy.certificateFacts.map(fact => <li key={fact}>{fact}</li>)}</ul>
      <p><a href={es ? '/es/verificar/' : '/verify/'}>{copy.verify}</a></p>
    </section>
    <section className="store-info-panel">
      <h2>{copy.knowHeading}</h2>
      <ul>{copy.know.map(item => <li key={item}>{item}</li>)}</ul>
      <h2>{copy.contactHeading}</h2>
      <p>{copy.contact} <a href="mailto:support@courtordered.me">support@courtordered.me</a></p>
    </section>
  </main>;
}

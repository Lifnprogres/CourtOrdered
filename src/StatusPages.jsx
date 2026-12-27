import { localeFromPath } from './site-routes.mjs';
import { randomReferenceId, statusModel, STATUS_PAGE_CSS } from './status-pages.mjs';
import { BrandLogoIcon } from './design/shared/Icons.jsx';
import React, { useEffect, useRef } from 'react';

const FONT = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap';

function StatusCard({ model, onRetry }) {
  const heading = useRef(null);
  useEffect(() => {
    if (model.kind === 'not-found') return undefined;
    heading.current?.focus();
  }, [model.kind]);
  const actions = model.actions.map(action => {
    const className = 'status-btn' + (action.primary ? ' status-btn-primary' : '');
    if (action.retry && onRetry) {
      return <button key={action.label} type="button" className={className} onClick={onRetry}>{action.label}</button>;
    }
    return <a key={action.label} className={className} href={action.href}>{action.label}</a>;
  });
  return (
    <article className="status-card">
      <p className="status-eyebrow">{model.copy.eyebrow}</p>
      <h1 tabIndex={-1} ref={heading}>{model.copy.title}</h1>
      <p className="status-lead" aria-live="polite">{model.lead}</p>
      {model.kind === 'oops' && model.refId ? <p className="status-ref"><span className="status-ref-label">{model.copy.reference}</span><code>{model.refId}</code></p> : null}
      {model.kind === 'not-found'
        ? <nav className="status-links" aria-label={model.lang === 'es' ? 'Enlaces útiles' : 'Helpful links'}>{actions}</nav>
        : <div className="status-actions">{actions}</div>}
      <p className="status-support"><a href={'mailto:' + model.support}>{model.support}</a></p>
    </article>
  );
}

function alertsFromDocument() {
  return typeof document !== 'undefined' && document.querySelector('meta[name="co-error-alerts"]')?.content === 'on';
}

export function StatusScreen({ kind, locale, path = '/', refId = '', reportState = 'sent', alerted, embedded = false, onRetry, alerts }) {
  const model = statusModel({ kind, locale, path, refId, reportState, alerted, alerts: alerts ?? alertsFromDocument() });
  useEffect(() => {
    if (embedded) return undefined;
    const previousTitle = document.title;
    document.title = model.copy.documentTitle;
    document.documentElement.lang = model.lang;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    meta.dataset.statusPage = 'boundary';
    document.head.appendChild(meta);
    return () => {
      meta.remove();
      document.title = previousTitle;
    };
  }, [embedded, model.copy.documentTitle, model.lang]);
  if (embedded) {
    return (
      <main id="main-content" tabIndex={-1} className="status-root status-embedded container section-block" data-status={model.kind} lang={model.lang}>
        <style>{STATUS_PAGE_CSS}</style>
        <StatusCard model={model} onRetry={onRetry} />
      </main>
    );
  }
  return (
    <div className="status-root status-document" data-status={model.kind} lang={model.lang}>
      <link rel="stylesheet" href={FONT} />
      <style>{STATUS_PAGE_CSS}</style>
      <a className="skip-link" href="#main-content">{model.lang === 'es' ? 'Saltar al contenido principal' : 'Skip to main content'}</a>
      <header className="status-top">
        <a className="status-brand" href={model.home}>
          <span className="status-mark"><BrandLogoIcon /></span>
          <span>CourtOrdered<span className="status-dot">.me</span></span>
        </a>
        <nav className="status-lang" aria-label={model.lang === 'es' ? 'Idioma' : 'Language'}>
          {model.languages.map(language => (
            <a key={language.lang} href={language.href} lang={language.lang} aria-current={language.current ? 'page' : undefined}>{language.label}</a>
          ))}
        </nav>
      </header>
      <main id="main-content" tabIndex={-1} className="status-main">
        <StatusCard model={model} onRetry={onRetry} />
      </main>
      <footer className="status-foot">
        <p className="status-crisis">
          {model.crisis.text}{' '}
          <a href="tel:988">{model.crisis.call}</a>
          {' · '}
          <a href="sms:988">{model.crisis.text988}</a>
          {' · '}
          <a href="sms:838255">{model.crisis.veterans}</a>
        </p>
      </footer>
    </div>
  );
}

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { crashed: false, refId: '', locale: 'en', reportState: 'pending', alerted: false };
  }

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch() {
    if (this.sent) return;
    this.sent = true;
    const refId = randomReferenceId();
    const lang = document.documentElement.lang;
    const locale = lang === 'es' || lang === 'en' ? lang : localeFromPath(window.location.pathname);
    const route = String(window.location.pathname || '/').split('?')[0].split('#')[0].slice(0, 180);
    this.setState({ refId, locale, reportState: 'pending', alerted: false });
    fetch('/api/client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: 'CLIENT_RENDER', route, locale, refId }),
      keepalive: true,
    }).then(async response => {
      let body = null;
      try { body = await response.json(); } catch { body = null; }
      if (response.status !== 202 || body?.ok !== true) {
        this.setState({ reportState: 'failed', alerted: false });
        return;
      }
      this.setState({ reportState: 'sent', alerted: body.alerted === true });
    }).catch(() => {
      this.setState({ reportState: 'failed', alerted: false });
    });
  }

  retry = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('clientError');
    const next = url.pathname + (url.search ? '?' + url.searchParams.toString() : '') + url.hash;
    window.history.replaceState(null, '', next);
    this.sent = false;
    this.setState({ crashed: false, refId: '', locale: this.state.locale, reportState: 'pending', alerted: false });
  };

  render() {
    if (!this.state.crashed) return this.props.children;
    const path = typeof window === 'undefined' ? '/' : window.location.pathname;
    return <StatusScreen kind="oops" locale={this.state.locale} path={path} refId={this.state.refId} reportState={this.state.reportState} alerted={this.state.alerted} onRetry={this.retry} />;
  }
}

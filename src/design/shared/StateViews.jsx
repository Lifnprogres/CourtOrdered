import React from 'react';

export function LoadingState({ title = 'Loading data...' }) {
  return (
    <div className="card" role="status" aria-live="polite" style={{ padding: 28 }}>
      <p style={{ fontSize: 13, fontWeight: 700, color: 'var(--slate-500)', marginBottom: 16 }}>{title}</p>
      <div className="skeleton-row" style={{ width: '65%' }} />
      <div className="skeleton-row" style={{ width: '92%' }} />
      <div className="skeleton-row" style={{ width: '80%' }} />
      <div className="skeleton-row" style={{ width: '48%', marginBottom: 0 }} />
    </div>
  );
}

export function EmptyState({ title, description, actionLabel, onAction }) {
  return (
    <div className="state-box">
      <div style={{ fontSize: 32, marginBottom: 10 }}>&#128196;</div>
      <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>{title}</h3>
      <p style={{ fontSize: 14, color: 'var(--slate-500)', marginBottom: actionLabel ? 18 : 0 }}>
        {description}
      </p>
      {actionLabel && onAction && (
        <button className="btn-primary sm" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  );
}

export function ErrorState({ title = 'Unable to load records', description = 'Something went wrong while fetching data. Please try again.', onRetry }) {
  return (
    <div className="state-box" style={{ borderColor: '#fecaca', background: '#fef2f2' }}>
      <span className="badge badge-red" style={{ marginBottom: 12 }}>Connection Error</span>
      <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>{title}</h3>
      <p style={{ fontSize: 14, color: 'var(--slate-700)', marginBottom: 18 }}>{description}</p>
      {onRetry && (
        <button className="btn-navy" onClick={onRetry}>Retry Request</button>
      )}
    </div>
  );
}

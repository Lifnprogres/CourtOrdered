import React from 'react';

function stateText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function adminOrderStateParts(order) {
  const court = stateText(order?.courtOrderState);
  const acceptance = stateText(order?.acceptance?.state);
  if (court && acceptance && court !== acceptance) return { kind: 'both', court, acceptance };
  if (court) return { kind: 'court', court, acceptance: '' };
  if (acceptance) return { kind: 'legacy', court: '', acceptance };
  return { kind: 'none', court: '', acceptance: '' };
}

export function AdminOrderState({ order, label }) {
  const parts = adminOrderStateParts(order);
  if (parts.kind === 'both') {
    return React.createElement(React.Fragment, null,
      React.createElement('p', null, label('Court-order state'), ': ', parts.court),
      React.createElement('p', null, label('Acceptance state'), ': ', parts.acceptance),
    );
  }
  if (parts.kind === 'court') return React.createElement('p', null, label('Court-order state'), ': ', parts.court);
  if (parts.kind === 'legacy') return React.createElement('p', null, parts.acceptance, ' (', label('legacy'), ')');
  return null;
}

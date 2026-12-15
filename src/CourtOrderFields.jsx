import React from 'react';
import { US_STATES } from './course-state-gate.mjs';
import { storeText } from './store-language.js';

export function CourtOrderFields({ locale, state, county, onState, onCounty, prompt, blockedLine }) {
  const t = label => storeText(locale, label);
  return <>
    {prompt && <p className="court-order-prompt" role="status">{t('Add the state where your court order was issued before you continue.')}</p>}
    <label>{t('State where your court order was issued')}
      <select className="form-control court-order-control" name="courtOrderState" required value={state} onChange={event => onState(event.target.value)}>
        <option value=""></option>
        {US_STATES.map(item => <option key={item.code} value={item.code}>{locale === 'es' ? item.es : item.en}</option>)}
      </select>
    </label>
    <label>{t('County (optional)')}
      <input className="form-control court-order-control" name="courtOrderCounty" value={county} maxLength={80} onChange={event => onCounty(event.target.value)} autoComplete="off" />
    </label>
    {blockedLine && <p className="course-state-block" role="status">{blockedLine}</p>}
  </>;
}

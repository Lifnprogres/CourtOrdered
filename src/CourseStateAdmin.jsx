import React, { useEffect, useState } from 'react';
import { US_STATES } from './course-state-gate.mjs';
import { storeText } from './store-language.js';

export function CourseStateAdmin({ lang, onLoad, onSave, onDelete }) {
  const t = label => storeText(lang, label);
  const [rules, setRules] = useState([]);
  const [courseId, setCourseId] = useState('');
  const [state, setState] = useState('AL');
  const [status, setStatus] = useState('blocked');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    const data = await onLoad();
    setRules(Array.isArray(data?.rules) ? data.rules : []);
  }

  useEffect(() => {
    let active = true;
    onLoad().then(data => { if (active) setRules(Array.isArray(data?.rules) ? data.rules : []); }).catch(() => {
      if (active) setError(t('Could not load course availability.'));
    });
    return () => { active = false; };
  }, []);

  async function save(event) {
    event.preventDefault();
    setNotice('');
    setError('');
    try {
      await onSave({ courseId: courseId.trim(), state, status, reason });
      setReason('');
      await refresh();
      setNotice(t('Saved.'));
    } catch (err) {
      setError(err?.message || t('Could not save that rule.'));
    }
  }

  async function remove(rule) {
    setNotice('');
    setError('');
    try {
      await onDelete({ courseId: rule.courseId, state: rule.state });
      await refresh();
    } catch (err) {
      setError(err?.message || t('Could not remove that rule.'));
    }
  }

  return <section className="course-state-admin">
    <h1 className="page-title">{t('Course availability')}</h1>
    <p className="page-subtitle">{t('Block or allow a course for one state. Customers never see the internal note. An empty list allows every course.')}</p>
    <form className="card" data-clarity-mask="true" onSubmit={save} style={{ maxWidth: 640, display: 'grid', gap: 12 }}>
      <label>{t('Course id')}
        <input className="form-control" value={courseId} onChange={event => setCourseId(event.target.value)} required maxLength={80} pattern="[a-z0-9-]{1,80}" />
      </label>
      <label>{t('State')}
        <select className="form-control" value={state} onChange={event => setState(event.target.value)}>
          {US_STATES.map(item => <option key={item.code} value={item.code}>{item.code} · {lang === 'es' ? item.es : item.en}</option>)}
        </select>
      </label>
      <label>{t('Status')}
        <select className="form-control" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="blocked">{t('Blocked')}</option>
          <option value="allowed">{t('Allowed')}</option>
        </select>
      </label>
      <label>{t('Internal note (customers never see this)')}
        <input className="form-control" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} />
      </label>
      <button className="btn-primary" type="submit">{t('Save rule')}</button>
    </form>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {rules.length === 0 ? <p>{t('No course is blocked yet.')}</p> : <table className="admin-table">
      <thead><tr><th>{t('Course id')}</th><th>{t('State')}</th><th>{t('Status')}</th><th>{t('Internal note (customers never see this)')}</th><th></th></tr></thead>
      <tbody>
        {rules.map(rule => <tr key={rule.courseId + ':' + rule.state}>
          <td>{rule.courseId}</td>
          <td>{rule.state}</td>
          <td>{rule.status === 'blocked' ? t('Blocked') : t('Allowed')}</td>
          <td>{rule.reason || ''}</td>
          <td><button type="button" className="btn-secondary course-state-remove" onClick={() => remove(rule)}>{t('Remove')}</button></td>
        </tr>)}
      </tbody>
    </table>}
  </section>;
}

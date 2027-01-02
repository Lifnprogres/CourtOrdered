import Narration from '../../Narration.jsx';
import { localizeCourseTitle, localizeLesson } from '../../lesson-language.mjs';
import { storeText } from '../../store-language.js';
import React, { useEffect, useRef, useState } from 'react';
import { BrandLogoIcon } from '../shared/Icons';
import { EmptyState, ErrorState, LoadingState } from '../shared/StateViews';
import { money, revisionSavedWhileRefreshing } from '../adapters.js';
import { TRANSLATIONS } from '../translations.js';
import { CourseStateAdmin } from '../../CourseStateAdmin.jsx';
import { AdminOrderState } from '../../admin-order-state.mjs';
import { regulatedDisplayLabel } from '../../eligibility.mjs';

const paypalNotes = {
  not_paid: 'PayPal shows no completed payment for this order.',
  mismatch: 'PayPal shows a payment that does not match this order. Look up the PayPal order in your PayPal account.',
  not_found: 'PayPal no longer has this order. Look it up in your PayPal account before you close it.',
  failed: 'PayPal did not answer. Try again.',
};

export function AdminPortal({
  lang,
  onChangeLang,
  courses,
  onSaveCourse,
  onApproveCourse,
  onImportDrafts,
  onLoadCourse,
  onReviseCourses,
  onApproveRevision,
  onExportCourseFeedback,
  categories,
  orders,
  fetchReport,
  onConfirmPayment,
  onCheckPayPal,
  onMarkZelleRequestSent,
  onRecordRefund,
  onViewRefundEvidence,
  onRefreshInbox,
  threads,
  onAdminReply,
  onResolveThread,
  onExitAdmin,
  onLoadCourseStateRules,
  onSaveCourseStateRule,
  onDeleteCourseStateRule,
}) {
  const t = TRANSLATIONS[lang];
  const label = text => storeText(lang, text);
  const [section, setSection] = useState('dashboard'); // 'dashboard' | 'courses' | 'lessons' | 'inbox'
  const [report, setReport] = useState(null);
  const [reportError, setReportError] = useState(false);
  const [reportRevision, setReportRevision] = useState(0);

  // What PayPal last said about each pending order
  const [paypalChecks, setPaypalChecks] = useState({});
  async function checkPayPal(id) {
    setPaypalChecks(current => ({ ...current, [id]: 'checking' }));
    const answer = await onCheckPayPal(id);
    setPaypalChecks(current => ({ ...current, [id]: answer?.result || 'failed' }));
  }
  const paypalCheck = order => order.paypalOrder && !order.refundNeeded && !order.courtStateNeeded && <>
    <p>{label('PayPal order')} <code>{order.paypalOrder}</code></p>
    <button className="btn-secondary sm" disabled={paypalChecks[order.id] === 'checking'} onClick={() => checkPayPal(order.id)}>{label(paypalChecks[order.id] === 'checking' ? 'Checking payment…' : 'Check with PayPal')}</button>
    {paypalNotes[paypalChecks[order.id]] && <p role="status">{label(paypalNotes[paypalChecks[order.id]])}</p>}
  </>;

  // Dashboard filters
  const [dateRange, setDateRange] = useState('30d');
  useEffect(() => {
    let active = true;
    setReport(null);
    setReportError(false);
    fetchReport(dateRange).then(data => { if (active) setReport(data); })
      .catch(() => { if (active) setReportError(true); });
    return () => { active = false; };
  }, [dateRange, fetchReport, orders, reportRevision]);

  // Course Manager state
  const [editingCourse, setEditingCourse] = useState(null);
  const [previewCourse, setPreviewCourse] = useState(null);
  const importInput = useRef(null);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState('');
  const [importError, setImportError] = useState('');
  const revisionInput = useRef(null);
  const [revisionPreview, setRevisionPreview] = useState(null);
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [revisionNoticeKind, setRevisionNoticeKind] = useState('');
  const [revisionCount, setRevisionCount] = useState(0);
  const [revisionError, setRevisionError] = useState('');
  const [openingCourseId, setOpeningCourseId] = useState('');
  const [courseOpenError, setCourseOpenError] = useState(false);

  async function handleDraftUpload(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setImportSummary('');
    setImportError('');
    if (files.reduce((size, file) => size + file.size, 0) > 1_800_000) {
      setImportError(label('Split drafts into batches smaller than 1.8 MB.'));
      return;
    }
    setImporting(true);
    try {
      const contents = await Promise.all(files.map(async file => JSON.parse(await file.text())));
      const result = await onImportDrafts(contents.flat());
      if (result) setImportSummary(label('{added} drafts imported · {unchanged} already present')
        .replace('{added}', result.added.length).replace('{unchanged}', result.unchanged.length));
    } catch {
      setImportError(label('Choose valid JSON draft files.'));
    } finally {
      setImporting(false);
    }
  }

  async function handleRevisionUpload(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setRevisionPreview(null);
    setRevisionNoticeKind('');
    setRevisionError('');
    if (files.reduce((size, file) => size + file.size, 0) > 30_000_000) {
      setRevisionError(label('Split revisions into batches smaller than 30 MB.'));
      return;
    }
    setRevisionBusy(true);
    try {
      const contents = await Promise.all(files.map(async file => JSON.parse(await file.text())));
      const revisions = contents.flat().map(draft => {
        if (draft?.originalCourseId && draft.course) return draft;
        const matches = courses.filter(course => course.title === draft?.title &&
          course.category === draft.category && course.hours === draft.hours);
        if (matches.length !== 1) throw new Error(label('Each draft must match exactly one existing course by title, category and hours.'));
        return { originalCourseId: matches[0].id, course: draft };
      });
      const result = await onReviseCourses({ revisions });
      if (result) setRevisionPreview({ ...result, revisions });
    } catch (error) {
      setRevisionError(error instanceof SyntaxError ? label('Choose valid JSON draft files.') : error.message);
    } finally {
      setRevisionBusy(false);
    }
  }

  async function openFullCourse(id) {
    if (openingCourseId) return null;
    setCourseOpenError(false);
    setOpeningCourseId(id);
    try {
      return await onLoadCourse(id);
    } catch {
      setCourseOpenError(true);
      return null;
    } finally {
      setOpeningCourseId('');
    }
  }

  async function applyRevisions() {
    if (!revisionPreview) return;
    const { revisions, token } = revisionPreview;
    setRevisionBusy(true);
    setRevisionError('');
    try {
      const result = await onReviseCourses({ revisions, token });
      if (!result) return;
      setRevisionPreview(null);
      if (result.refreshPending || result.refreshFailed) {
        setRevisionNoticeKind('saved');
        return;
      }
      setRevisionCount(result.courses.length);
      setRevisionNoticeKind(result.courses?.some(course => course.status === 'pending') ? 'pending' : 'revised');
    } finally {
      setRevisionBusy(false);
    }
  }

  const revisionNotice = revisionNoticeKind === 'saved'
    ? label(revisionSavedWhileRefreshing)
    : revisionNoticeKind === 'pending'
      ? label('{count} course revisions saved for review. They are not live until you approve them.').replace('{count}', revisionCount)
      : revisionNoticeKind === 'revised'
        ? label('{count} existing courses revised').replace('{count}', revisionCount)
        : '';

  const [previewLocale, setPreviewLocale] = useState(lang);
  const [previewIndex, setPreviewIndex] = useState(0);
  const previewSource = previewCourse?.lessons?.[previewIndex];
  const previewLesson = previewSource && localizeLesson({
    ...previewSource, text: previewSource.readingText, narration: undefined,
    question: previewSource.checkpoint.question, options: previewSource.checkpoint.options,
  }, previewLocale);
  const previewLabel = text => storeText(previewLocale, text);

  // Lesson Editor state
  const [selectedCourseId, setSelectedCourseId] = useState(courses[0]?.id || '');
  const [openCourse, setOpenCourse] = useState(null);
  const [lessonStatus, setLessonStatus] = useState('idle');
  const loadCourseRef = useRef(onLoadCourse);
  loadCourseRef.current = onLoadCourse;
  useEffect(() => {
    if (section !== 'lessons' || !selectedCourseId) return undefined;
    let active = true;
    setOpenCourse(null);
    setLessonStatus('loading');
    loadCourseRef.current(selectedCourseId).then(course => {
      if (!active) return;
      if (!Array.isArray(course?.lessons)) {
        setLessonStatus('error');
        return;
      }
      setOpenCourse(course);
      setLessonStatus('ready');
    }).catch(() => {
      if (!active) return;
      setLessonStatus('error');
    });
    return () => { active = false; };
  }, [section, selectedCourseId]);
  const courseRow = courses.find((c) => c.id === selectedCourseId) || courses[0];
  const selectedCourse = openCourse && courseRow && openCourse.id === courseRow.id && Array.isArray(openCourse.lessons)
    ? openCourse
    : null;
  const [activeLessonIndex, setActiveLessonIndex] = useState(0);

  // Inbox state
  const [inboxFilter, setInboxFilter] = useState('all'); // 'all' | 'unread' | 'open' | 'resolved'
  const [selectedThreadId, setSelectedThreadId] = useState(threads[0]?.id || null);
  // One unsent reply per conversation, so text for one customer never reaches another.
  const [adminReplies, setAdminReplies] = useState({});
  const sendingReplies = useRef(new Set());

  const unreadCount = threads.filter((th) => th.status === 'unread').length;
  const filteredThreads = threads.filter((th) => (inboxFilter === 'all' ? true : th.status === inboxFilter));
  const activeThread = filteredThreads.find((th) => th.id === selectedThreadId) || filteredThreads[0];

  // Lesson Editor Helpers
  const [lessonDrafts, setLessonDrafts] = useState({});
  const lessonDraft = selectedCourse && lessonDrafts[selectedCourse.id];
  const lessons = lessonDraft || selectedCourse?.lessons || [];
  const activeLesson = lessons[activeLessonIndex] || null;
  const updateLessons = next => setLessonDrafts(drafts => ({ ...drafts, [selectedCourse.id]: next }));
  const saveLessons = async () => {
    if (!lessonDraft || !selectedCourse) return;
    const nextCourse = { ...selectedCourse, lessons: lessonDraft };
    if (!await onSaveCourse(nextCourse)) return;
    setOpenCourse(nextCourse);
    setLessonDrafts(drafts => {
      const next = { ...drafts };
      if (next[selectedCourse.id] === lessonDraft) delete next[selectedCourse.id];
      return next;
    });
  };

  const moveLesson = (index, direction) => {
    if (!selectedCourse) return;
    const target = index + direction;
    if (target < 0 || target >= lessons.length) return;
    const next = [...lessons];
    [next[index], next[target]] = [next[target], next[index]];
    updateLessons(next);
    setActiveLessonIndex(target);
  };

  const updateActiveLessonField = (patch) => {
    if (!selectedCourse || !activeLesson) return;
    const next = lessons.map((les, idx) =>
      idx === activeLessonIndex ? { ...les, ...patch } : les
    );
    updateLessons(next);
  };

  const addNewLesson = () => {
    if (!selectedCourse) return;
    const created = {
      id: `les-${Date.now()}`,
      title: `New Lesson ${lessons.length + 1}`,
      requiredMinutes: 15,
      readingText: '',
      narrationTitle: `Chapter ${lessons.length + 1}`,
      narrationScript: '',
      checkpoint: {
        question: 'Enter checkpoint question...',
        options: ['Option A', 'Option B', 'Option C'],
        correctIndex: 0,
      },
    };
    const next = [...lessons, created];
    updateLessons(next);
    setActiveLessonIndex(next.length - 1);
  };

  const handleOpenCreateCourse = () => {
    setEditingCourse({
      id: '',
      title: '',
      category: categories[0],
      hours: 8,
      price: 8,
      availability: 'Available',
      language: 'English',
      published: false,
      lessons: [],
    });
  };

  const handleSubmitCourse = async (e) => {
    e.preventDefault();
    if (await onSaveCourse({
      ...editingCourse,
      hours: Number(editingCourse.hours),
      price: Number(editingCourse.price),
    })) setEditingCourse(null);
  };

  const handleSendAdminReply = async (e) => {
    e.preventDefault();
    const id = activeThread?.id;
    const text = adminReplies[id] || '';
    if (!text.trim() || sendingReplies.current.has(id)) return;
    sendingReplies.current.add(id);
    try {
      // Text changed while the reply was on its way is a new reply, so it stays.
      if (await onAdminReply(id, text.trim())) setAdminReplies(current => current[id] === text ? { ...current, [id]: '' } : current);
    } finally {
      sendingReplies.current.delete(id);
    }
  };

  return (
    <div className="admin-shell">
      {/* Separate Admin Sidebar */}
      <aside className="admin-sidebar">
        <div className="admin-sidebar-navigation">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px 24px', borderBottom: '1px solid rgba(255,255,255,0.12)', marginBottom: 18 }}>
            <div className="brand-mark"><BrandLogoIcon /></div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 16 }}>CourtOrdered.me</div>
              <div style={{ fontSize: 11, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                {t.adminPortal}
              </div>
            </div>
          </div>

          <button className={`admin-nav-btn ${section === 'dashboard' ? 'active' : ''}`} onClick={() => setSection('dashboard')}>
            <span>{t.dashboard}</span>
          </button>
          <button className={`admin-nav-btn ${section === 'courses' ? 'active' : ''}`} onClick={() => setSection('courses')}>
            <span>{t.courseManager}</span>
          </button>
          <button className={`admin-nav-btn ${section === 'lessons' ? 'active' : ''}`} onClick={() => setSection('lessons')}>
            <span>{t.lessonEditor}</span>
          </button>
          <button className={`admin-nav-btn ${section === 'inbox' ? 'active' : ''}`} onClick={() => setSection('inbox')}>
            <span>{t.supportInbox}</span>
            {unreadCount > 0 && <span className="badge badge-amber">{unreadCount}</span>}
          </button>
          <button className={`admin-nav-btn ${section === 'availability' ? 'active' : ''}`} onClick={() => setSection('availability')}>
            <span>{label('Course availability')}</span>
          </button>
        </div>

        <button className="admin-nav-btn admin-exit-btn" type="button" onClick={onExitAdmin}>
          <span>&larr; Exit Admin View</span>
        </button>
      </aside>

      {/* Admin Main Area */}
      <div className="admin-main">
        <header className="admin-topbar">
          <strong>CourtOrdered.me · {t.adminPortal}</strong>
          <div className="lang-toggle">
            <button className={`lang-btn ${lang === 'en' ? 'active' : ''}`} onClick={() => onChangeLang('en')}>English</button>
            <button className={`lang-btn ${lang === 'es' ? 'active' : ''}`} onClick={() => onChangeLang('es')}>Español</button>
          </div>
        </header>

        <main id="main-content" className="admin-content" tabIndex={-1}>
          {/* 1. ADMIN DASHBOARD */}
          {section === 'dashboard' && (
            <section>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
                <div>
                  <h1 className="page-title">{t.dashboard}</h1>
                  <p className="page-subtitle">{label("Financial, enrollment, and completion overview")}</p>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <label style={{ fontSize: 13, fontWeight: 700 }}>{label("Date Range:")}</label>
                  <select className="form-control" style={{ width: 'auto' }} value={dateRange} onChange={(e) => setDateRange(e.target.value)}>
                    <option value="7d">{label("Last 7 Days")}</option>
                    <option value="30d">{label("Last 30 Days")}</option>
                    <option value="90d">{label("Last 90 Days")}</option>
                    <option value="ytd">{label("Year to Date")}</option>
                  </select>
                </div>
              </div>

              {reportError && <ErrorState title="Could not load business report" onRetry={() => setReportRevision(n => n + 1)} />}
              {!report && !reportError && <LoadingState title="Loading business report…" />}
              {report && <div className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-label">{t.revenue}</div>
                  <div className="kpi-value">{money(report.gross)}</div>
                  <div className="kpi-delta" style={{ color: 'var(--green)' }}>Net {money(report.net)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.refunds}</div>
                  <div className="kpi-value">{money(report.refunds)}</div>
                  <div className="kpi-delta" style={{ color: 'var(--slate-500)' }}>{label("Recorded refunds")}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.pendingPayments}</div>
                  <div className="kpi-value">{report.pending}</div>
                  <div className="kpi-delta" style={{ color: 'var(--amber)' }}>{label("Awaiting checkout")}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.enrollments}</div>
                  <div className="kpi-value">{report.enrollments}</div>
                  <div className="kpi-delta" style={{ color: 'var(--teal)' }}>{label("Active purchases")}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.completions}</div>
                  <div className="kpi-value">{report.completed}</div>
                  <div className="kpi-delta" style={{ color: 'var(--green)' }}>{label("Certificates issued")}</div>
                </div>
              </div>}

              {orders.some(order => !order.demo && order.refundNeeded && !order.refundSettled) && <section aria-label={label('Refund needed')}>
                <h2 className="section-title">{label('Refund needed')}</h2>
                <ul>
                  {orders.filter(order => !order.demo && order.refundNeeded && !order.refundSettled).map(order => <li key={order.id}>
                    <span className="badge badge-red">{label('Refund needed')}</span>
                    {' '}{order.name} · {regulatedDisplayLabel(order.title)}
                    {order.duplicatePayment ? <> · {label('Second payment for the same course')}</> : null}
                    {(order.refundDue || []).map(item => <p key={item.payment}>{money(item.amount)}{item.reference && <> · <code>{item.reference}</code></>}{' '}
                      <button className="btn-secondary sm" aria-label={[label('Record refund'), order.name, money(item.amount), item.reference].filter(Boolean).join(' · ')} onClick={() => onRecordRefund(order.id, item.payment)}>{label('Record refund')}</button></p>)}
                  </li>)}
                </ul>
              </section>}
              {orders.some(order => !order.demo && order.paymentUnconfirmed) && <section aria-label={label('PayPal payments to check')}>
                <h2 className="section-title">{label('PayPal payments to check')}</h2>
                <p>{label('PayPal did not confirm these payments in time. The buyer may have paid. Checking never charges the buyer.')}</p>
                <ul>
                  {orders.filter(order => !order.demo && order.paymentUnconfirmed).map(order => <li key={order.id}>
                    <strong>{order.name}</strong> · {regulatedDisplayLabel(order.title)} · {money(order.amount)}
                    {paypalCheck(order)}
                  </li>)}
                </ul>
              </section>}
              <h2 className="section-title">{label("Recent orders")}</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{label("Recent Client")}</th>
                      <th>{label("Course")}</th>
                      <th>{label("Hours")}</th>
                      <th>{label("Payment Status")}</th>
                      <th>{label("Course Progress")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.filter(order => !order.demo).slice().sort((a, b) => (b.created || '').localeCompare(a.created || '')).map(order => <tr key={order.id}>
                      <td><strong>{order.name}</strong></td>
                      <td>{regulatedDisplayLabel(order.title)}</td><td>{order.hours}h</td>
                      <td>{order.refundSettled
                          ? <span className="badge badge-slate">{label('Refunded')} · {money(order.amount)}</span>
                          : order.refundNeeded
                          ? <span className="badge badge-red">{label('Refund needed')} · {money(order.amount)}</span>
                          : order.courtStateNeeded
                            ? <span className="badge badge-amber">{label('Payment received')} · {label('Waiting for the court-order state')} · {money(order.amount)}</span>
                          : order.status === 'cancelled'
                            ? <span className="badge badge-slate">{label('Cancelled')} · {money(order.amount)}</span>
                          : order.paymentUnconfirmed
                            ? <span className="badge badge-amber">{label('Payment not confirmed')} · {money(order.amount)}</span>
                            : <span className={order.paid ? 'badge badge-green' : 'badge badge-amber'}>{order.paid ? 'Paid' : 'Pending'} · {money(order.amount)}</span>}
                        {order.receivedReference && <p><code>{order.receivedReference}</code></p>}
                        {!order.paymentUnconfirmed && paypalCheck(order)}
                        {order.method === 'zelle' && <p>{label('Order reference')} <code>{order.reference ?? order.id}</code></p>}
                        {order.method === 'zelle' && !order.paid && !order.refundNeeded && !order.courtStateNeeded && order.status !== 'cancelled' && <>
                          <p>{order.paymentEmail}</p>
                          {order.zelleRequestSentAt ? <p>{label('Zelle request sent')}</p> : <button className="btn-secondary sm" onClick={() => onMarkZelleRequestSent(order.id)}>{label('Mark Zelle request sent')}</button>}
                        </>}
                        {order.method === 'zelle' && !order.paid && !order.refundNeeded && !order.courtStateNeeded && <button className="btn-secondary sm" onClick={() => onConfirmPayment(order.id)}>{label("Confirm Zelle")}</button>}
                        {order.refund?.status === 'requested' && <>
                          {order.refund.evidenceName && <button className="btn-secondary sm" onClick={() => onViewRefundEvidence(order.id)}>{label('View rejection letter')}</button>}
                          <button className="btn-secondary sm" onClick={() => onRecordRefund(order.id)}>{label("Record refund")}</button>
                        </>}
                        {order.refund?.status === 'refunded' && <p>{label("Refunded")}</p>}
                        {order.refund?.reason && <p>{order.refund.reason}</p>}
                        {(order.acceptance || order.courtOrderState) && <details><summary>{label("Court acceptance")}</summary>{order.acceptance && <p>{order.acceptance.authority} · {order.acceptance.date}</p>}{order.acceptance?.city && <p>{order.acceptance.city}</p>}<AdminOrderState order={order} label={label} /></details>}
                      </td><td>{order.progress}%</td>
                    </tr>)}
                    {!orders.some(order => !order.demo) && <tr><td colSpan={5}>{label("No orders yet.")}</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 2. COURSE MANAGER */}
          {section === 'courses' && (
            <section>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14, marginBottom: 22 }}>
                <div>
                  <h1 className="page-title">{t.courseManager}</h1>
                  <p className="page-subtitle">{label("Create, edit, preview, and publish CourtOrdered.me courses.")}</p>
                </div>
                <div className="design-actions">
                  <input ref={importInput} type="file" accept=".json,application/json" multiple hidden onChange={handleDraftUpload} />
                  <button type="button" className="btn-secondary sm" disabled={importing} onClick={() => importInput.current.click()}>{label(importing ? 'Importing drafts…' : 'Import drafts')}</button>
                  <input ref={revisionInput} type="file" accept=".json,application/json" multiple hidden onChange={handleRevisionUpload} />
                  <button type="button" className="btn-secondary sm" disabled={revisionBusy} onClick={() => revisionInput.current.click()}>{label('Revise existing courses')}</button>
                  <button className="btn-primary sm" onClick={handleOpenCreateCourse}>{label("+ Create Course")}</button>
                </div>
              </div>
              {importSummary && <p role="status">{importSummary}</p>}
              {importError && <p className="design-error" role="alert">{importError}</p>}
              {revisionNotice && <p role="status" className={revisionNoticeKind === 'saved' ? 'revision-saved' : undefined}>{revisionNotice}</p>}
              {revisionError && <p className="design-error" role="alert">{revisionError}</p>}
              {openingCourseId && <p role="status">{label('Opening course…')}</p>}
              {courseOpenError && <p className="design-error" role="alert">{label('The course could not be opened. Reload and try again.')}</p>}
              {revisionPreview && <section aria-label={label('Review course revisions')}>
                <h2>{label('Review course revisions')}</h2>
                <p>{label('These lessons stay pending until you approve them. People who already enrolled keep the lessons they purchased.')}</p>
                <ul>
                  {revisionPreview.courses.map(course => <li key={course.id}>
                    <strong>{course.title}</strong> · {label('{hours}h · {questions} quiz questions')
                      .replace('{hours}', course.hours).replace('{questions}', course.questions)}
                    {course.narration === 'rerecord' && <span> · {label('Narration needs a new recording.')}</span>}
                    {course.narration === 'preserved' && <span> · {label('Narration audio stays with lessons whose script did not change.')}</span>}
                  </li>)}
                </ul>
                <div className="design-actions">
                  <button type="button" className="btn-secondary sm" disabled={revisionBusy} onClick={() => setRevisionPreview(null)}>{label('Cancel')}</button>
                  <button type="button" className="btn-primary sm" disabled={revisionBusy} onClick={applyRevisions}>{label(revisionBusy ? 'Applying revisions…' : 'Apply revisions')}</button>
                </div>
              </section>}

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{label("Course Title")}</th>
                      <th>{label("Category")}</th>
                      <th>{label("Hours")}</th>
                      <th>{label("Price")}</th>
                      <th>{label("Availability")}</th>
                      <th>{label("Language")}</th>
                      <th>{label("Status")}</th>
                      <th>{label("Actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {courses.map((crs) => (
                      <tr key={crs.id}>
                        <td>
                          <strong>{regulatedDisplayLabel(crs.title)}</strong>
                          <div className="course-lesson-count">{label('{count} lessons').replace('{count}', crs.lessonCount ?? 0)}</div>
                        </td>
                        <td>{regulatedDisplayLabel(crs.category)}</td>
                        <td>{crs.hours}h</td>
                        <td>{money(crs.price * 100)}</td>
                        <td>
                          <span className={`badge ${crs.availability === 'Available' ? 'badge-green' : 'badge-slate'}`}>
                            {crs.availability}
                          </span>
                        </td>
                        <td>{crs.language}</td>
                        <td>
                          <span className={`badge ${crs.published ? 'badge-teal' : 'badge-amber'}`}>
                            {crs.published ? 'Published' : 'Draft'}
                          </span>
                          {crs.revisionPending && <span className="badge badge-amber">{label(crs.pendingLessonCount ? 'Pending revision · {count} lessons' : 'Pending revision').replace('{count}', crs.pendingLessonCount || 0)}</span>}
                          {crs.narrationAttention && <p>{label('Narration needs a new recording.')}</p>}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button className="btn-secondary sm" disabled={openingCourseId === crs.id} onClick={async () => {
                              const full = await openFullCourse(crs.id);
                              if (full) setEditingCourse(full);
                            }}>{label("Edit")}</button>
                            <button className="btn-secondary sm" disabled={openingCourseId === crs.id} onClick={async () => {
                              const full = await openFullCourse(crs.id);
                              if (!full) return;
                              setPreviewCourse(full);
                              setPreviewIndex(0);
                              setPreviewLocale(lang);
                            }}>{label("Preview")}</button>
                            <button className="btn-secondary sm" onClick={() => onExportCourseFeedback(crs.id)}>{label('Export feedback')}</button>
                            {crs.revisionPending && <button
                              type="button"
                              className="btn-secondary sm approve-revision"
                              aria-label={label('Approve revision for {title}').replace('{title}', crs.title)}
                              onClick={() => {
                                const message = label('Publish the pending lessons for {title}? The current price, sales pause, and review status stay as they are. People who already enrolled keep the lessons they purchased.')
                                  .replace('{title}', crs.title);
                                if (window.confirm(message)) onApproveRevision?.(crs.id);
                              }}
                            >{label('Approve revision')}</button>}
                            {!crs.published && crs.titleEs && crs.hasSpanishLessons
                              ? <button className="btn-secondary sm" onClick={() => onApproveCourse(crs.id)}>{label('Approve and publish')}</button>
                              : <button className="btn-secondary sm" disabled={openingCourseId === crs.id} onClick={async () => {
                                const full = await openFullCourse(crs.id);
                                if (full) await onSaveCourse({ ...full, published: !full.published });
                              }}>
                                {crs.published ? 'Unpublish' : 'Publish'}
                              </button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 3. LESSON EDITOR */}
          {section === 'lessons' && (
            <section>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16, marginBottom: 22 }}>
                <div>
                  <h1 className="page-title">{t.lessonEditor}</h1>
                  <p className="page-subtitle">Reorder lessons, update reading/narration scripts, set required time, and configure checkpoints.</p>
                </div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <select
                    className="form-control"
                    style={{ width: 260 }}
                    value={courseRow?.id || ''}
                    onChange={(e) => {
                      setSelectedCourseId(e.target.value);
                      setActiveLessonIndex(0);
                    }}
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </select>
                  <button className="btn-primary sm" onClick={addNewLesson} disabled={!selectedCourse}>{label("+ Add Lesson")}</button>
                  {lessonDraft && <button className="btn-secondary sm" onClick={saveLessons}>{label("Save lesson changes")}</button>}
                </div>
              </div>

              {lessonStatus === 'error' ? (
                <p className="design-error" role="alert">{label('The course could not be opened. Reload and try again.')}</p>
              ) : !selectedCourse ? (
                <LoadingState title={label('Opening course…')} />
              ) : lessons.length === 0 ? (
                <EmptyState
                  title="No lessons in this course yet"
                  description="Add your first lesson to configure reading text, audio narration, required time, and checkpoint questions."
                  actionLabel="+ Add First Lesson"
                  onAction={addNewLesson}
                />
              ) : (
                <div className="inbox-layout">
                  {/* Ordered Lesson List */}
                  <div className="thread-list">
                    {lessons.map((les, idx) => (
                      <div
                        key={les.id}
                        className={`thread-item ${idx === activeLessonIndex ? 'active' : ''}`}
                        onClick={() => setActiveLessonIndex(idx)}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <div>
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--teal)' }}>
                              LESSON {idx + 1} &bull; {les.requiredMinutes} MIN
                            </div>
                            <div style={{ fontWeight: 700, fontSize: 14 }}>{les.title}</div>
                          </div>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn-secondary sm"
                              style={{ padding: '0 8px', height: 28 }}
                              onClick={(e) => { e.stopPropagation(); moveLesson(idx, -1); }}
                            >
                              &uarr;
                            </button>
                            <button
                              type="button"
                              className="btn-secondary sm"
                              style={{ padding: '0 8px', height: 28 }}
                              onClick={(e) => { e.stopPropagation(); moveLesson(idx, 1); }}
                            >
                              &darr;
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Active Lesson Form */}
                  {activeLesson && (
                    <div className="card">
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16 }}>
                        <div className="form-field">
                          <label className="form-label">{label("Lesson Title")}</label>
                          <input
                            className="form-control"
                            value={activeLesson.title}
                            onChange={(e) => updateActiveLessonField({ title: e.target.value })}
                          />
                        </div>
                        <div className="form-field">
                          <label className="form-label">{label("Required Time (Minutes)")}</label>
                          <input
                            type="number"
                            min={1}
                            className="form-control"
                            value={activeLesson.requiredMinutes}
                            onChange={(e) => updateActiveLessonField({ requiredMinutes: Number(e.target.value) })}
                          />
                        </div>
                      </div>

                      <div className="form-field">
                        <label className="form-label">{label("Reading Content (Read Tab)")}</label>
                        <textarea
                          className="form-control"
                          rows={4}
                          value={activeLesson.readingText}
                          onChange={(e) => updateActiveLessonField({ readingText: e.target.value })}
                        />
                      </div>

                      <div className="form-field">
                        <label className="form-label">{label("Narration Script &amp; Audio Notes (Listen Tab)")}</label>
                        <textarea
                          className="form-control"
                          rows={3}
                          value={activeLesson.narrationScript}
                          onChange={(e) => updateActiveLessonField({ narrationScript: e.target.value })}
                        />
                      </div>

                      <div style={{ background: 'var(--bg-subtle)', padding: 18, borderRadius: 12, border: '1px solid var(--border)' }}>
                        <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--teal)', textTransform: 'uppercase', marginBottom: 10 }}>
                          Knowledge Checkpoint Question
                        </div>
                        <div className="form-field">
                          <label className="form-label">{label("Question Prompt")}</label>
                          <input
                            className="form-control"
                            value={activeLesson.checkpoint.question}
                            onChange={(e) =>
                              updateActiveLessonField({
                                checkpoint: { ...activeLesson.checkpoint, question: e.target.value },
                              })
                            }
                          />
                        </div>
                        {activeLesson.checkpoint.options.map((opt, oIdx) => (
                          <div key={oIdx} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                            <input
                              type="radio"
                              name="correctOption"
                              checked={activeLesson.checkpoint.correctIndex === oIdx}
                              onChange={() =>
                                updateActiveLessonField({
                                  checkpoint: { ...activeLesson.checkpoint, correctIndex: oIdx },
                                })
                              }
                            />
                            <input
                              className="form-control"
                              value={opt}
                              onChange={(e) => {
                                const opts = [...activeLesson.checkpoint.options];
                                opts[oIdx] = e.target.value;
                                updateActiveLessonField({
                                  checkpoint: { ...activeLesson.checkpoint, options: opts },
                                });
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {section === 'availability' && <CourseStateAdmin lang={lang} onLoad={onLoadCourseStateRules} onSave={onSaveCourseStateRule} onDelete={onDeleteCourseStateRule} />}

          {/* 4. SUPPORT INBOX */}
          {section === 'inbox' && (
            <section>
              <h1 className="page-title">{t.supportInbox}</h1>
              <p className="page-subtitle">{label("Respond to client questions and mark resolved threads.")}</p><button className="btn-secondary sm" onClick={onRefreshInbox}>{label("Refresh inbox")}</button>

              <div className="filter-pills">
                {[
                  { key: 'all', label: 'All Threads' },
                  { key: 'unread', label: `Unread (${unreadCount})` },
                  { key: 'open', label: 'Open' },
                  { key: 'resolved', label: 'Resolved' },
                ].map((f) => (
                  <button
                    key={f.key}
                    className={`filter-pill ${inboxFilter === f.key ? 'active' : ''}`}
                    onClick={() => setInboxFilter(f.key)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredThreads.length === 0 ? (
                <EmptyState
                  title="Inbox filter is empty"
                  description="No support conversations currently match this status."
                  actionLabel="View All Threads"
                  onAction={() => setInboxFilter('all')}
                />
              ) : (
                <div className="inbox-layout">
                  <div className="thread-list">
                    {filteredThreads.map((th) => (
                      <button
                        key={th.id}
                        className={`thread-item ${activeThread?.id === th.id ? 'active' : ''}`}
                        onClick={() => setSelectedThreadId(th.id)}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                          <span className={`badge ${th.status === 'unread' ? 'badge-amber' : th.status === 'resolved' ? 'badge-green' : 'badge-blue'}`}>
                            {th.status.toUpperCase()}
                          </span>
                          <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>{new Date(th.updatedAt).toLocaleDateString()}</span>
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{th.clientName}</div>
                        <div style={{ fontSize: 13, color: 'var(--slate-700)', marginTop: 2 }}>{th.subject}</div>
                      </button>
                    ))}
                  </div>

                  {activeThread && (
                    <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid var(--border)', paddingBottom: 14, gap: 12 }}>
                          <div>
                            <h2 style={{ fontSize: 18, fontWeight: 800 }}>{activeThread.subject}</h2>
                            <div style={{ fontSize: 13, color: 'var(--slate-500)' }}>
                              {activeThread.clientName} ({activeThread.clientEmail}) &bull; {activeThread.courseContext}
                            </div>
                          </div>
                          {activeThread.status !== 'resolved' && (
                            <button className="btn-secondary sm" onClick={() => onResolveThread(activeThread.id)}>
                              Mark Resolved
                            </button>
                          )}
                        </div>

                        <div className="chat-stream">
                          {activeThread.messages.map((msg) => (
                            <div key={msg.id} className={`chat-bubble ${msg.sender === 'support' ? 'client' : 'support'}`}>
                              <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.8, marginBottom: 4 }}>
                                {msg.author} &bull; {new Date(msg.time).toLocaleString()}
                              </div>
                              <div>{msg.body}</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <form data-clarity-mask="true" onSubmit={handleSendAdminReply} style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', gap: 10 }}>
                        <input
                          key={activeThread.id}
                          className="form-control"
                          placeholder="Reply to client..."
                          value={adminReplies[activeThread.id] || ''}
                          onChange={(e) => setAdminReplies(current => ({ ...current, [activeThread.id]: e.target.value }))}
                        />
                        <button type="submit" className="btn-primary sm">{label("Send Reply")}</button>
                      </form>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* Create / Edit Course Modal */}
      {editingCourse && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 16 }}>
              {editingCourse.id ? 'Edit Course' : 'Create New Course'}
            </h2>
            <form data-clarity-mask="true" onSubmit={handleSubmitCourse}>
              <div className="form-field">
                <label className="form-label">{label("Course Title")}</label>
                <input
                  className="form-control"
                  required
                  value={regulatedDisplayLabel(editingCourse.title)}
                  onChange={(e) => setEditingCourse({ ...editingCourse, title: e.target.value })}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div className="form-field">
                  <label className="form-label">{label("Category")}</label>
                  <select
                    className="form-control"
                    value={editingCourse.category}
                    onChange={(e) => setEditingCourse({ ...editingCourse, category: e.target.value })}
                  >
                    {[...new Set([editingCourse.category, ...categories].filter(Boolean))].map((c) => <option key={c} value={c}>{regulatedDisplayLabel(c)}</option>)}
                  </select>
                </div>
                <div className="form-field">
                  <label className="form-label">{label("Course Language")}</label>
                  <select
                    className="form-control"
                    value={editingCourse.language}
                    onChange={(e) => setEditingCourse({ ...editingCourse, language: e.target.value })}
                  >
                    <option value="English">English</option>
                    <option value="Español">Español</option>
                    <option value="English / Español">English / Español</option>
                  </select>
                </div>
                <div className="form-field">
                  <label className="form-label">{label("Instructional Hours")}</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className="form-control"
                    value={editingCourse.hours}
                    onChange={(e) => setEditingCourse({ ...editingCourse, hours: e.target.value })}
                  />
                </div>
                <div className="form-field">
                  <label className="form-label">{label("Price ($ USD)")}</label>
                  <input
                    type="number"
                    min={1}
                    className="form-control"
                    step="0.01"
                    value={editingCourse.price}
                    onChange={(e) => setEditingCourse({ ...editingCourse, price: e.target.value })}
                  />
                </div>
              </div>
              <div className="form-field">
                <label className="form-label">{label("Availability")}</label>
                <select
                  className="form-control"
                  value={editingCourse.availability}
                  onChange={(e) => setEditingCourse({ ...editingCourse, availability: e.target.value })}
                >
                  <option value="Available">{label("Available")}</option>
                  <option value="Unavailable">{label("Unavailable")}</option>
                </select>
              </div>
              <label className="design-checkbox"><input type="checkbox" checked={editingCourse.reviewed === true} onChange={event => setEditingCourse({ ...editingCourse, reviewed: event.target.checked })} /> Content reviewed for enrollment</label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn-secondary sm" onClick={() => setEditingCourse(null)}>{label("Cancel")}</button>
                <button type="submit" className="btn-primary sm">{label("Save Course")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Course Preview Modal */}
      {previewCourse && (
        <div className="modal-backdrop">
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="course-preview-title" style={{ maxHeight: '85vh', overflowY: 'auto' }}>
            <span className="badge badge-teal" style={{ marginBottom: 10 }}>{label("Course preview")}</span>
            <h2 id="course-preview-title" style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{localizeCourseTitle(regulatedDisplayLabel(previewCourse.title), previewLocale, previewCourse.titleEs)}</h2>
            <p style={{ fontSize: 14, color: 'var(--slate-500)', marginBottom: 18 }}>
              {regulatedDisplayLabel(previewCourse.category)} &bull; {previewCourse.hours} Instructional Hours &bull; {previewCourse.language}
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 18, background: 'var(--bg-subtle)', borderRadius: 12, marginBottom: 18 }}>
              <span className={`badge ${previewCourse.availability === 'Available' ? 'badge-green' : 'badge-slate'}`}>
                {previewCourse.availability}
              </span>
              <strong style={{ fontSize: 24 }}>{money(Math.round(previewCourse.price * 100))}</strong>
            </div>
            {previewLesson && <section>
              <div className="lang-toggle" aria-label={label('Language')} role="group">
                <button type="button" className={`lang-btn ${previewLocale === 'en' ? 'active' : ''}`} aria-pressed={previewLocale === 'en'} onClick={() => setPreviewLocale('en')}>English</button>
                <button type="button" className={`lang-btn ${previewLocale === 'es' ? 'active' : ''}`} aria-pressed={previewLocale === 'es'} onClick={() => setPreviewLocale('es')}>Español</button>
              </div>
              <label htmlFor="review-lesson">{previewLabel('Lesson')}</label>
              <select className="form-control" id="review-lesson" value={previewIndex} onChange={event => setPreviewIndex(Number(event.target.value))}>
                {previewCourse.lessons.map((lesson, index) => <option key={lesson.id} value={index}>
                  {index + 1}. {localizeLesson(lesson, previewLocale).title} · {lesson.requiredMinutes} min
                </option>)}
              </select>
              <p className="read-body lesson-reading">{previewLesson.text}</p>
              <Narration key={previewIndex + ':' + previewLocale} locale={previewLocale} lesson={previewLesson} />
              <h3>{previewLabel(previewLesson.quiz ? 'Hourly quiz' : 'Knowledge Checkpoint')}</h3>
              {(previewLesson.quiz ?? [previewLesson]).map((question, questionIndex) => {
                const correct = previewSource.quiz?.[questionIndex]?.correct ?? previewSource.checkpoint.correctIndex;
                return <div key={questionIndex}>
                  <p>{question.question}</p>
                  <ol>{question.options.map((option, index) => <li key={index}>
                    {option}{index === correct && <strong> · {previewLabel('Correct answer')}</strong>}
                  </li>)}</ol>
                </div>;
              })}
            </section>}
            <button className="btn-navy" onClick={() => setPreviewCourse(null)}>{label("Close Preview")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

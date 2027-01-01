import { storeText } from '../../store-language.js';
import { cancelledOrderNotice, stateLabel } from '../../course-state-gate.mjs';
import { prepareRefundEvidence } from '../../prepare-refund-file.js';
import { calendarDay, validateRefundReason, validateRejectionDate } from '../../refund-evidence.mjs';
import { cycleDialogFocus, dialogFocusable } from '../../dialog-focus.js';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EmptyState } from '../shared/StateViews';
import { TRANSLATIONS } from '../translations.js';
import { normalizeCaseNumber } from '../../case-number.mjs';
import { certificateDisplayLocale } from '../../certificate-public.mjs';
import { PortalCertificate, certificateChipLabel } from './CertificateSheet.jsx';
import { regulatedDisplayLabel } from '../../eligibility.mjs';

export function ClientPortal({
  lang,
  activeTab,
  setActiveTab,
  onBrowse,
  onRefresh,
  onManageCertificate,
  enrollments,
  certificates,
  threads,
  onResumeCourse,
  onPayPending,
  onCreateThread,
  onSendClientReply,
  onRequestRefund,
  onRefundOpened,
  onSaveCaseNumber,
  helpApplicationRequest,
  supportDraft,
  onMessageDraftOpened,
  refundRequestId,
}) {
  const t = TRANSLATIONS[lang];
  const label = text => storeText(lang, text);
  const courseName = item => regulatedDisplayLabel((lang === 'es' && item.courseTitleEs) || item.courseTitle);
  // Two copies of one course look the same without the state that issued each court order.
  const courtStateLine = (item, Tag) => {
    const name = item.status === 'course_state_blocked' ? '' : stateLabel(item.courtOrderState, lang);
    return name ? <Tag className="court-state-line">{label('Court-order state')}: {name}</Tag> : null;
  };
  const [statusFilter, setStatusFilter] = useState('all');
  const [certificateId, setCertificateId] = useState(null);
  const selectedCert = certificates.find(cert => cert.id === certificateId) ?? certificates[0];
  const setSelectedCert = cert => setCertificateId(cert.id);

  // Messaging state
  const [activeThreadId, setActiveThreadId] = useState(threads[0]?.id || null);
  // One unsent reply per conversation, so it never goes to another one.
  const [replyDrafts, setReplyDrafts] = useState({});
  const [showNewMsgModal, setShowNewMsgModal] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newMsgError, setNewMsgError] = useState('');
  const [replyError, setReplyError] = useState('');
  const [sending, setSending] = useState(false);
  // State changes too late to stop the second click of a double click.
  const sendingNow = useRef(false);
  const messageDialog = useRef(null);
  const messageTrigger = useRef(null);
  const messageError = useRef(null);
  const [refundEnrollment, setRefundEnrollment] = useState(null);
  const [refundDate, setRefundDate] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundFile, setRefundFile] = useState(null);
  const [refundError, setRefundError] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const [caseDraft, setCaseDraft] = useState('');
  const [caseError, setCaseError] = useState('');
  const [caseBusy, setCaseBusy] = useState(false);
  const refundDialog = useRef(null);
  const refundTrigger = useRef(null);

  function closeRefund() {
    setRefundEnrollment(null);
    setRefundError('');
  }

  // Before the window is painted, or Escape and Tab do nothing for the first moment it is on screen.
  useLayoutEffect(() => {
    if (!refundEnrollment) return undefined;
    if (!refundTrigger.current || !document.contains(refundTrigger.current)) refundTrigger.current = document.activeElement;
    const dialog = refundDialog.current;
    const items = dialogFocusable(dialog);
    items[0]?.focus();
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRefund();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const next = cycleDialogFocus(dialogFocusable(dialog), document.activeElement, event.shiftKey);
      if (!next) return;
      event.preventDefault();
      next.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const trigger = refundTrigger.current;
      refundTrigger.current = null;
      if (trigger && document.contains(trigger)) trigger.focus();
    };
  }, [refundEnrollment]);

  function openNewMessage(event) {
    messageTrigger.current = event.currentTarget;
    setNewMsgError('');
    setShowNewMsgModal(true);
  }

  // Before the window is painted, or Escape and Tab do nothing for the first moment it is on screen.
  useLayoutEffect(() => {
    if (!showNewMsgModal) return undefined;
    if (!messageTrigger.current || !document.contains(messageTrigger.current)) messageTrigger.current = document.activeElement;
    const dialog = messageDialog.current;
    dialogFocusable(dialog)[0]?.focus();
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShowNewMsgModal(false);
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const next = cycleDialogFocus(dialogFocusable(dialog), document.activeElement, event.shiftKey);
      if (!next) return;
      event.preventDefault();
      next.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const trigger = messageTrigger.current;
      messageTrigger.current = null;
      if (trigger && document.contains(trigger)) trigger.focus();
    };
  }, [showNewMsgModal]);

  // On a phone the reply box can be at the bottom edge, with the error below it.
  useEffect(() => {
    if (newMsgError || replyError) messageError.current?.scrollIntoView({ block: 'nearest' });
  }, [newMsgError, replyError]);

  // Sends one message at a time. Returns the saved conversation, or null after showing what went wrong.
  async function sendOnce(send, setError) {
    if (sendingNow.current) return null;
    sendingNow.current = true;
    setSending(true);
    setError('');
    try {
      const result = await send();
      if (result?.ok) return result.thread;
      setError(result?.error || 'The connection failed. Check your network and try again.');
      return null;
    } finally {
      sendingNow.current = false;
      setSending(false);
    }
  }

  useEffect(() => {
    if (!helpApplicationRequest) return;
    setActiveTab('messages');
    setNewSubject(label('Course assistance application'));
    setNewBody(label('I am requesting help covering the cost of a required course.\n\nCourse and required hours:\n\nBriefly describe your financial hardship:\n\nI have confirmed that my supervising authority accepts this course format:'));
    setNewMsgError('');
    setShowNewMsgModal(true);
    // The request is used up, or the window would open again at every later visit to the portal.
    onMessageDraftOpened?.();
  }, [helpApplicationRequest]);

  useEffect(() => {
    if (!supportDraft?.nonce) return;
    setActiveTab('messages');
    setNewSubject(label(supportDraft.subject));
    setNewBody(label(supportDraft.body));
    setNewMsgError('');
    setShowNewMsgModal(true);
    onMessageDraftOpened?.();
  }, [supportDraft]);

  useEffect(() => {
    if (!refundRequestId) return;
    // The request is used up, or the form would open again at a later visit to the portal.
    onRefundOpened?.();
    const item = enrollments.find(entry => entry.id === refundRequestId);
    if (!item || item.demo || item.refundStatus) return;
    setRefundEnrollment(item);
    setRefundDate('');
    setRefundReason('');
    setRefundFile(null);
    setRefundError('');
    setActiveTab('classes');
  }, [refundRequestId, enrollments]);

  const filteredEnrollments = enrollments.filter((e) =>
    statusFilter === 'all' ? true : e.status === statusFilter
  );

  const activeThread = threads.find((th) => th.id === activeThreadId) || threads[0];
  const replyText = replyDrafts[activeThread?.id] ?? '';
  const setReplyDraft = (id, text) => setReplyDrafts(current => ({ ...current, [id]: text }));

  const shownCertId = useRef(null);
  useEffect(() => {
    shownCertId.current = selectedCert?.id;
    setCaseDraft(selectedCert?.caseNumber || '');
    setCaseError('');
  }, [selectedCert?.id, selectedCert?.caseNumber]);

  const saveCaseNumber = async event => {
    event.preventDefault();
    if (!selectedCert?.orderId || caseBusy) return;
    const parsed = normalizeCaseNumber(caseDraft);
    if (!parsed.ok) {
      setCaseError(parsed.error);
      return;
    }
    setCaseError('');
    setCaseBusy(true);
    // The student may open another certificate before the answer arrives. It must not get this number.
    const stillShown = () => shownCertId.current === selectedCert.id;
    try {
      const result = await onSaveCaseNumber(selectedCert.orderId, parsed.value);
      if (stillShown()) setCaseDraft(result?.caseNumber || '');
    } catch (error) {
      if (stillShown()) setCaseError(error?.message || 'The connection failed. Check your network and try again.');
    } finally {
      setCaseBusy(false);
    }
  };

  const handleTriggerPrintPdf = (cert) => {
    setSelectedCert(cert);
    setTimeout(() => window.print(), 100);
  };

  const handleSubmitNewThread = async (e) => {
    e.preventDefault();
    if (!newSubject.trim() || !newBody.trim()) return;
    const created = await sendOnce(() => onCreateThread({ subject: newSubject.trim(), body: newBody.trim() }), setNewMsgError);
    if (!created) return;
    setActiveThreadId(created.id);
    setNewSubject('');
    setNewBody('');
    setShowNewMsgModal(false);
  };

  const handleSubmitReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() || !activeThread) return;
    const { id } = activeThread;
    const showError = text => setReplyError(text && { id, text });
    if (!await sendOnce(() => onSendClientReply(id, replyText.trim()), showError)) return;
    // Text written while the reply was on its way stays.
    setReplyDrafts(current => current[id] === replyText ? { ...current, [id]: '' } : current);
  };

  const handleSubmitRefund = async (e) => {
    e.preventDefault();
    if (!refundEnrollment || !refundFile || refundBusy) return;
    const dateError = validateRejectionDate(refundDate, new Date(), calendarDay());
    const reasonError = validateRefundReason(refundReason.trim());
    if (dateError || reasonError) {
      setRefundError(label(dateError || reasonError));
      return;
    }
    setRefundError('');
    setRefundBusy(true);
    try {
      const evidence = await prepareRefundEvidence(refundFile);
      const result = await onRequestRefund(refundEnrollment.id, {
        rejectionDate: refundDate,
        reason: refundReason.trim(),
        evidence,
      });
      if (!result?.ok) {
        setRefundError(label(result?.error || 'The refund request could not be submitted. Try again.'));
        return;
      }
      setRefundDate('');
      setRefundReason('');
      setRefundFile(null);
      closeRefund();
    } catch (error) {
      setRefundError(label(error?.message || 'The refund request could not be submitted. Try again.'));
    } finally {
      setRefundBusy(false);
    }
  };

  return (
    <main id="main-content" tabIndex={-1}>
      {/* Client Portal Navigation Bar (Separate from Admin) */}
      <nav className="portal-subnav no-print" aria-label={label("Client portal navigation")}>
        <div className="container">
          <div className="portal-tabs">
            <button className={`portal-tab ${activeTab === 'classes' ? 'active' : ''}`} aria-current={activeTab === 'classes' ? 'page' : undefined} onClick={() => setActiveTab('classes')}>
              {t.myClasses}
              <span className="badge badge-teal">{enrollments.length}</span>
            </button>
            <button className={`portal-tab ${activeTab === 'certificates' ? 'active' : ''}`} aria-current={activeTab === 'certificates' ? 'page' : undefined} onClick={() => setActiveTab('certificates')}>
              {t.certificates}
              <span className="badge badge-green">{certificates.length}</span>
            </button>
            <button className={`portal-tab ${activeTab === 'messages' ? 'active' : ''}`} aria-current={activeTab === 'messages' ? 'page' : undefined} onClick={() => setActiveTab('messages')}>
              {t.messages}
              <span className="badge badge-slate">{threads.length}</span>
            </button>
          <button className={`portal-tab ${activeTab === 'billing' ? 'active' : ''}`} aria-current={activeTab === 'billing' ? 'page' : undefined} onClick={() => setActiveTab('billing')}>{label("Billing information")}</button>
          <button className="portal-tab" onClick={onRefresh}>{label("Refresh")}</button>
          <button className="portal-tab" onClick={onBrowse}>{label("Browse courses")}</button>
          </div>
        </div>
      </nav>

      <div className="container portal-main">
        {activeTab === 'billing' && <section>
          <h1 className="page-title">{label('Billing information')}</h1>
          <p className="page-subtitle">{label('Review your course payments and open any pending checkout.')}</p>
          {enrollments.some(item => !item.demo) ? <div className="table-wrap"><table className="data-table stack-phone">
            <thead><tr><th>{label('Course')}</th><th>{label('Payment method')}</th><th>{label('Amount')}</th><th>{label('Payment Status')}</th><th>{label('Actions')}</th></tr></thead>
            <tbody>{enrollments.filter(item => !item.demo).map(item => <tr key={item.id}>
              <td data-label={label('Course')}>{courseName(item)}{courtStateLine(item, 'span')}</td>
              <td data-label={label('Payment method')}>{item.method === 'zelle' ? 'Zelle' : item.method === 'stripe' ? 'Stripe' : item.method === 'paypal' ? 'PayPal' : label('Unavailable')}</td>
              <td data-label={label('Amount')}>{item.status === 'course_state_blocked' || item.status === 'coming_soon' ? '' : item.amountDue}</td>
              <td data-label={label('Payment Status')}>{item.status === 'course_state_blocked' ? <span className="course-state-block">{cancelledOrderNotice(item.courtOrderState, lang)}</span> : label(item.status === 'coming_soon' ? (item.paymentReceived ? 'Payment received, under review for a refund' : 'Coming soon') : item.status === 'duplicate_payment' ? 'Second payment under review' : item.refundStatus === 'refunded' ? 'Refunded' : item.refundStatus === 'requested' ? 'Refund requested' : item.courtStateNeeded ? 'Payment received' : item.status === 'pending_payment' ? 'Pending payment' : 'Paid')}</td>
              <td data-label={label('Actions')}>{item.status === 'pending_payment' && <button className="btn-secondary sm" onClick={() => onPayPending(item.id)}>{label(item.courtStateNeeded ? 'Choose court order state' : 'Open checkout')}</button>}</td>
            </tr>)}</tbody>
          </table></div> : <p>{label('No course payments yet.')}</p>}
        </section>}

        {/* TAB 1: MY CLASSES */}
        {activeTab === 'classes' && (
          <section>
            <h1 className="page-title">{t.myClasses}</h1>
            <p className="page-subtitle">{label('Manage your enrolled programs, complete pending payments, or resume your lessons.')}</p>

            <div className="filter-pills">
              {[
                { key: 'all', label: t.all },
                { key: 'in_progress', label: t.inProgress },
                { key: 'pending_payment', label: t.pendingPayment },
                { key: 'completed', label: t.completed },
              ].map((pill) => (
                <button
                  key={pill.key}
                  className={`filter-pill ${statusFilter === pill.key ? 'active' : ''}`}
                  onClick={() => setStatusFilter(pill.key)}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {filteredEnrollments.length === 0 ? (
              <EmptyState
                title={label('No classes match this filter')}
                description={label('Select another status filter or browse the course catalog to enroll.')}
                actionLabel={label('Show All Classes')}
                onAction={() => setStatusFilter('all')}
              />
            ) : (
              <div className="enrollment-grid">
                {filteredEnrollments.map((item) => (
                  <div key={item.id} className={item.status === 'pending_payment' ? 'card enrollment-card-pending' : 'card'} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 18 }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--teal)', textTransform: 'uppercase' }}>
                          {label(regulatedDisplayLabel(item.category))}
                        </span>
                        {item.status === 'in_progress' && <span className="badge badge-teal">{t.inProgress}</span>}
                        {item.status === 'pending_payment' && <span className="badge badge-slate">{label(item.courtStateNeeded ? 'Payment received' : 'Awaiting payment')}</span>}
                        {item.status === 'coming_soon' && <span className={item.paymentReceived ? 'badge badge-amber' : 'badge badge-slate'}>{label(item.paymentReceived ? 'Payment received' : 'Coming soon')}</span>}
                        {item.status === 'duplicate_payment' && <span className="badge badge-slate">{label('Second payment under review')}</span>}
                        {item.status === 'completed' && <span className="badge badge-green">{t.completed}</span>}
                      </div>

                      <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>{courseName(item)}</h2>
                      <div style={{ fontSize: 14, color: 'var(--slate-500)', marginBottom: 14 }}>
                        {t.purchasedHours}: <strong style={{ color: 'var(--navy)' }}>{item.purchasedHours} {lang === 'es' ? (item.purchasedHours === 1 ? 'hora' : 'horas') : 'Hours'}</strong>
                        {courtStateLine(item, 'div')}
                      </div>

                      {item.status === 'in_progress' && (
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                            <span>{t.progress}: {label('{done} of {total} lessons').replace('{done}', item.completedLessons).replace('{total}', item.totalLessons)}</span>
                            <span>{item.progressPercent}%</span>
                          </div>
                          <div className="progress-track">
                            <div className="progress-fill" style={{ width: `${item.progressPercent}%` }} />
                          </div>
                          <div style={{ fontSize: 13, color: 'var(--slate-500)', marginTop: 8 }}>
                            {label('Completed instructional time: {time}').replace('{time}', new Intl.NumberFormat(lang, { style: 'unit', unit: 'minute' }).format(item.completedMinutes))}
                            <br />
                            {label('Next checkpoint: {lesson}').replace('{lesson}', () => (lang === 'es' && item.currentLessonTitleEs) || item.currentLessonTitle || '')}
                          </div>
                        </div>
                      )}

                      {item.status === 'pending_payment' && (
                        <div style={{ background: 'var(--amber-bg)', color: 'var(--amber)', padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 600 }}>
                          {item.courtStateNeeded ? label("We received your payment. You won't be charged again. Tell us which state issued your court order to open your course.") : label('Balance due ({amount}) before lesson access unlocks.').replace('{amount}', () => item.amountDue)}
                        </div>
                      )}
                      {item.paymentReceived && (
                        <p role="status" style={{ fontSize: 14 }}>{label("We received your payment, but this course isn't available. Our team will review it for a refund. You don't need to pay again.")}</p>
                      )}
                      {item.status === 'duplicate_payment' && (
                        <p role="status" style={{ fontSize: 14 }}>{label("We received a second payment for a course you already have. Our team will review it for a refund. You don't need to pay again.")}</p>
                      )}
                      {item.status === 'course_state_blocked' && (
                        <p className="course-state-block" role="status">{cancelledOrderNotice(item.courtOrderState, lang)}</p>
                      )}

                      {item.status === 'completed' && (
                        <div style={{ fontSize: 13, color: 'var(--green)', fontWeight: 600 }}>
                          {label('Completed on {date} • Certificate #{id}').replace('{date}', item.completedDate).replace('{id}', item.certificateId)}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                      {item.status === 'in_progress' && (
                        <button className="btn-primary sm" onClick={() => onResumeCourse(item)}>
                          {label('Resume course')} &rarr;
                        </button>
                      )}
                      {item.status === 'pending_payment' && (
                        <button className="btn-navy" onClick={() => onPayPending(item.id)}>
                          {label(item.courtStateNeeded ? 'Choose court order state' : item.method === 'stripe' ? 'Payment options' : 'Check payment status')}
                        </button>
                      )}
                      {item.status === 'completed' && (
                        <button
                          className="btn-secondary sm"
                          onClick={() => {
                            const found = certificates.find((c) => c.id === item.certificateId);
                            if (found) setSelectedCert(found);
                            setActiveTab('certificates');
                          }}
                        >
                          {t.viewCertificate}
                        </button>
                      )}
                      {item.status === 'completed' && !item.demo && item.refundStatus !== 'requested' && item.refundStatus !== 'refunded' && <button className="btn-secondary sm" onClick={event => { refundTrigger.current = event.currentTarget; setRefundEnrollment(item); setRefundDate(''); setRefundReason(''); setRefundFile(null); setRefundError(''); }}>{label('Apply for Refund')}</button>}
                      {item.status === 'completed' && item.refundStatus === 'requested' && <span className="badge badge-amber">{label('Refund request under review')}</span>}
                      {item.status === 'completed' && item.refundStatus === 'refunded' && <span className="badge badge-green">{label('Refunded')}</span>}
                      {item.status === 'completed' && !item.demo && <button className="btn-secondary sm" onClick={() => onResumeCourse(item)}>{label('Rate this course (optional)')}</button>}

                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: CERTIFICATES */}
        {activeTab === 'certificates' && (
          <section>
            <div className="no-print" style={{ marginBottom: 24 }}>
              <h1 className="page-title">{t.certificates}</h1>
              <p className="page-subtitle">{label('View, print, or save your completion certificates.')}</p>
            </div>

            {certificates.length === 0 ? (
              <EmptyState
                title={label('No certificates issued yet')}
                description={label('Once you finish 100% of your required instructional hours and checkpoints, your certificate will appear here.')}
              />
            ) : (
              <div style={{ display: 'grid', gap: 24 }}>
                <div className="no-print" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {certificates.map((cert) => (
                    <button
                      key={cert.id}
                      className={`filter-pill ${selectedCert?.id === cert.id ? 'active' : ''}`}
                      onClick={() => setSelectedCert(cert)}
                    >
                      {certificateChipLabel(cert, lang)}
                    </button>
                  ))}
                </div>

                {selectedCert && (
                  <>
                    <div className="no-print" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                      <button className="btn-primary" onClick={() => handleTriggerPrintPdf(selectedCert)}>
                        {t.savePdf}
                      </button>
                      <button className="btn-secondary" onClick={() => handleTriggerPrintPdf(selectedCert)}>
                        {t.printCert}
                      </button>
                    </div>

                    <form className="no-print card" onSubmit={saveCaseNumber} style={{ padding: 16 }}>
                      <label htmlFor="case-number">{label('Case number')}</label>
                      <input className="form-control" id="case-number" disabled={caseBusy} value={caseDraft} maxLength={40} autoComplete="off" aria-invalid={caseError ? 'true' : undefined} aria-describedby={caseError ? 'case-number-help case-number-error' : 'case-number-help'} onChange={event => { setCaseDraft(event.target.value); setCaseError(''); }} />
                      <p id="case-number-help" style={{ marginTop: 8, fontSize: 13, color: 'var(--slate-500)' }}>{label('Optional. If you enter one, it is printed on your certificate. Use letters (including accented letters), digits, spaces, and - / . # ( ) :.')}</p>
                      {caseError && <p id="case-number-error" role="alert" style={{ color: 'var(--red)', fontSize: 13, marginTop: 8 }}>{label(caseError)}</p>}
                      <button className="btn-primary sm" type="submit" disabled={caseBusy} style={{ marginTop: 12 }}>{label('Save case number')}</button>
                    </form>

                    <PortalCertificate cert={selectedCert} locale={certificateDisplayLocale(selectedCert, lang)} pageLang={lang} />
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* TAB 3: MESSAGES */}
        {activeTab === 'messages' && (
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 22 }}>
              <div>
                <h1 className="page-title">{t.messages}</h1>
                <p className="page-subtitle">{label("Contact CourtOrdered.me support and track replies.")}</p>
              </div>
              <button className="btn-primary sm" onClick={openNewMessage}>
                + {t.contactSupport}
              </button>
            </div>

            {threads.length === 0 ? (
              <EmptyState
                title={label('No support conversations yet')}
                description={label('Have a question about your court paperwork, payment, or lessons? Start a thread with our team.')}
                actionLabel={t.contactSupport}
                onAction={openNewMessage}
              />
            ) : (
              <div className="inbox-layout">
                <div className="thread-list">
                  {threads.map((th) => (
                    <button
                      key={th.id}
                      className={`thread-item ${activeThread?.id === th.id ? 'active' : ''}`}
                      onClick={() => { setActiveThreadId(th.id); setReplyError(''); }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span className={`badge ${th.status === 'resolved' ? 'badge-green' : 'badge-teal'}`}>
                          {lang === 'es' ? (th.status === 'resolved' ? 'Resuelta' : 'Abierta') : th.status === 'resolved' ? 'Resolved' : 'Open'}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>{new Date(th.updatedAt).toLocaleDateString(lang === 'es' ? 'es-US' : undefined)}</span>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{th.subject}</div>
                      <div style={{ fontSize: 12, color: 'var(--slate-500)' }}>{th.courseContext}</div>
                    </button>
                  ))}
                </div>

                {activeThread && (
                  <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: 14 }}>
                        <h2 style={{ fontSize: 18, fontWeight: 800 }}>{activeThread.subject}</h2>
                        <div style={{ fontSize: 13, color: 'var(--slate-500)' }}>{activeThread.courseContext}</div>
                      </div>

                      <div className="chat-stream">
                        {activeThread.messages.map((msg) => (
                          <div key={msg.id} className={`chat-bubble ${msg.sender}`}>
                            <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.8, marginBottom: 4 }}>
                              {msg.author} &bull; {new Date(msg.time).toLocaleString(lang === 'es' ? 'es-US' : undefined)}
                            </div>
                            <div>{msg.body}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <form onSubmit={handleSubmitReply} style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      <input
                        style={{ flex: '1 1 0', minWidth: 0 }}
                        className="form-control"
                        placeholder={label('Write a reply...')}
                        aria-label={label('Write a reply...')}
                        value={replyText}
                        onChange={(e) => setReplyDraft(activeThread.id, e.target.value)}
                      />
                      <button type="submit" className="btn-primary sm" aria-disabled={sending || undefined}>{t.sendReply}</button>
                      {replyError?.id === activeThread.id && !showNewMsgModal && <p ref={messageError} className="design-error" role="alert" style={{ flex: '1 0 100%' }}>{label(replyError.text)}</p>}
                    </form>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {/* New Support Message Modal */}
      {showNewMsgModal && (
        <div className="modal-backdrop">
          <div className="modal-card" ref={messageDialog} role="dialog" aria-modal="true" aria-labelledby="new-message-title">
            <h2 id="new-message-title" style={{ fontSize: 20, fontWeight: 800, marginBottom: 14 }}>{t.contactSupport}</h2>
            <form onSubmit={handleSubmitNewThread}>
              <div className="form-field">
                <label className="form-label" htmlFor="support-subject">{label("Subject")}</label>
                <input
                  className="form-control"
                  id="support-subject"
                  name="subject"
                  required
                  placeholder={label("e.g., Need updated enrollment letter")}
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="support-message">{label("Message")}</label>
                <textarea
                  id="support-message"
                  className="form-control"
                  rows={4}
                  required
                  placeholder={label("Describe how our support team can help...")}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                />
              </div>
              {newMsgError && <p ref={messageError} className="design-error" role="alert">{label(newMsgError)}</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <button type="button" className="btn-secondary sm" onClick={() => setShowNewMsgModal(false)}>{label("Cancel")}</button>
                <button type="submit" className="btn-primary sm" aria-disabled={sending || undefined}>{label("Send Message")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {refundEnrollment && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-card" ref={refundDialog} role="dialog" aria-modal="true" aria-labelledby="refund-title">
            <h2 id="refund-title" style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>{label('Apply for Refund')}</h2>
            <p className="page-subtitle">{label('Course')}: {courseName(refundEnrollment)}. {label('A refund request is available only after you complete the course.')} {label('Submit within 30 days of receiving the rejection. Requests are reviewed; approved requests receive a full refund of the amount paid.')}</p>
            <form onSubmit={handleSubmitRefund}>
              <div className="form-field">
                <label className="form-label" htmlFor="refund-date">{label('Date you received the rejection')}</label>
                <input className="form-control" id="refund-date" type="date" required aria-describedby="refund-date-help" value={refundDate} onChange={e => setRefundDate(e.target.value)} />
                <p id="refund-date-help" style={{ fontSize: 13, color: 'var(--slate-500)', margin: '6px 0 0' }}>{label("The day after you receive the rejection is day 1. The form stays open until day 30 ends in Hawaii: 5 a.m. Eastern the next morning, or 6 a.m. during daylight saving time.")}</p>
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="refund-reason">{label('Authority contact information and details')}</label>
                <textarea className="form-control" id="refund-reason" rows={3} required maxLength={2000} value={refundReason} onChange={e => setRefundReason(e.target.value)} placeholder={label('Include the authority name and a contact method, if available.')} />
              </div>
              <div className="form-field">
                <label className="form-label" htmlFor="refund-evidence">{label('Upload rejection letter (PDF, JPG, PNG, or HEIC photo; up to 10 MB)')}</label>
                <input className="form-control" id="refund-evidence" type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif" required onChange={e => { setRefundFile(e.target.files?.[0] || null); setRefundError(''); }} />
              </div>
              <p style={{ fontSize: 13, color: 'var(--slate-500)' }}>{label('Photos are resized on this device before upload. We will review your request and contact you through your account. A request is not an automatic refund.')}</p>
              {refundError && <p className="design-error" role="alert">{refundError}</p>}
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
                <button type="button" className="btn-secondary sm" onClick={closeRefund}>{label('Cancel')}</button>
                <button type="submit" className="btn-primary sm" disabled={!refundFile || refundBusy}>{label(refundBusy ? 'Preparing upload…' : 'Submit refund request')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}

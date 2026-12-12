import { storeText } from '../../store-language.js';
import { prepareRefundEvidence } from '../../prepare-refund-file.js';
import { validateRefundReason, validateRejectionDate } from '../../refund-evidence.mjs';
import { cycleDialogFocus, dialogFocusable } from '../../dialog-focus.js';
import React, { useEffect, useRef, useState } from 'react';
import { OfficialSealSvg } from '../shared/Icons';
import { EmptyState } from '../shared/StateViews';
import { TRANSLATIONS } from '../translations.js';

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
  onRefundClosed,
  helpApplicationRequest,
  supportDraft,
  refundRequestId,
}) {
  const t = TRANSLATIONS[lang];
  const label = text => storeText(lang, text);
  const [statusFilter, setStatusFilter] = useState('all');
  const [certificateId, setCertificateId] = useState(null);
  const selectedCert = certificates.find(cert => cert.id === certificateId) ?? certificates[0];
  const setSelectedCert = cert => setCertificateId(cert.id);

  // Messaging state
  const [activeThreadId, setActiveThreadId] = useState(threads[0]?.id || null);
  const [replyText, setReplyText] = useState('');
  const [showNewMsgModal, setShowNewMsgModal] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newBody, setNewBody] = useState('');
  const [refundEnrollment, setRefundEnrollment] = useState(null);
  const [refundDate, setRefundDate] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundFile, setRefundFile] = useState(null);
  const [refundError, setRefundError] = useState('');
  const [refundBusy, setRefundBusy] = useState(false);
  const openedRefund = useRef(null);
  const refundDialog = useRef(null);
  const refundTrigger = useRef(null);

  function closeRefund() {
    openedRefund.current = null;
    setRefundEnrollment(null);
    setRefundError('');
    onRefundClosed?.();
  }

  useEffect(() => {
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

  useEffect(() => {
    if (!helpApplicationRequest) return;
    setActiveTab('messages');
    setNewSubject('Course assistance application');
    setNewBody('I am requesting help covering the cost of a required course.\n\nCourse and required hours:\n\nBriefly describe your financial hardship:\n\nI have confirmed that my supervising authority accepts this course format:');
    setShowNewMsgModal(true);
  }, [helpApplicationRequest]);

  useEffect(() => {
    if (!supportDraft?.nonce) return;
    setActiveTab('messages');
    setNewSubject(supportDraft.subject);
    setNewBody(supportDraft.body);
    setShowNewMsgModal(true);
  }, [supportDraft]);

  useEffect(() => {
    if (!refundRequestId || openedRefund.current === refundRequestId) return;
    const item = enrollments.find(entry => entry.id === refundRequestId);
    if (!item || item.demo || item.refundStatus) return;
    openedRefund.current = refundRequestId;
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

  const handleTriggerPrintPdf = (cert) => {
    setSelectedCert(cert);
    setTimeout(() => window.print(), 100);
  };

  const handleSubmitNewThread = async (e) => {
    e.preventDefault();
    if (!newSubject.trim() || !newBody.trim()) return;
    const created = await onCreateThread({ subject: newSubject.trim(), body: newBody.trim() });
    if (!created) return;
    setActiveThreadId(created.id);
    setNewSubject('');
    setNewBody('');
    setShowNewMsgModal(false);
  };

  const handleSubmitReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() || !activeThread) return;
    if (await onSendClientReply(activeThread.id, replyText.trim())) setReplyText('');
  };

  const handleSubmitRefund = async (e) => {
    e.preventDefault();
    if (!refundEnrollment || !refundFile || refundBusy) return;
    const dateError = validateRejectionDate(refundDate);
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
    <div>
      {/* Client Portal Navigation Bar (Separate from Admin) */}
      <nav className="portal-subnav no-print" aria-label="Client portal navigation">
        <div className="container">
          <div className="portal-tabs">
            <button className={`portal-tab ${activeTab === 'classes' ? 'active' : ''}`} onClick={() => setActiveTab('classes')}>
              {t.myClasses}
              <span className="badge badge-teal">{enrollments.length}</span>
            </button>
            <button className={`portal-tab ${activeTab === 'certificates' ? 'active' : ''}`} onClick={() => setActiveTab('certificates')}>
              {t.certificates}
              <span className="badge badge-green">{certificates.length}</span>
            </button>
            <button className={`portal-tab ${activeTab === 'messages' ? 'active' : ''}`} onClick={() => setActiveTab('messages')}>
              {t.messages}
              <span className="badge badge-slate">{threads.length}</span>
            </button>
          <button className={`portal-tab ${activeTab === 'billing' ? 'active' : ''}`} onClick={() => setActiveTab('billing')}>{label("Billing information")}</button>
          <button className="portal-tab" onClick={onRefresh}>{label("Refresh")}</button>
          <button className="portal-tab" onClick={onBrowse}>{label("Browse courses")}</button>
          </div>
        </div>
      </nav>

      <div className="container portal-main">
        {activeTab === 'billing' && <section>
          <h1 className="page-title">{label('Billing information')}</h1>
          <p className="page-subtitle">{label('Review your course payments and open any pending checkout.')}</p>
          {enrollments.some(item => !item.demo) ? <div className="table-wrap"><table className="data-table">
            <thead><tr><th>{label('Course')}</th><th>{label('Payment method')}</th><th>{label('Amount')}</th><th>{label('Payment Status')}</th><th>{label('Actions')}</th></tr></thead>
            <tbody>{enrollments.filter(item => !item.demo).map(item => <tr key={item.id}>
              <td>{item.courseTitle}</td>
              <td>{item.method === 'zelle' ? 'Zelle' : item.method === 'stripe' ? 'Stripe' : item.method === 'paypal' ? 'PayPal' : label('Unavailable')}</td>
              <td>{item.amountDue}</td>
              <td>{label(item.refundStatus === 'refunded' ? 'Refunded' : item.refundStatus === 'requested' ? 'Refund requested' : item.status === 'pending_payment' ? 'Pending payment' : 'Paid')}</td>
              <td>{item.status === 'pending_payment' && <button className="btn-secondary sm" onClick={() => onPayPending(item.id)}>{label('Open checkout')}</button>}</td>
            </tr>)}</tbody>
          </table></div> : <p>{label('No course payments yet.')}</p>}
        </section>}

        {/* TAB 1: MY CLASSES */}
        {activeTab === 'classes' && (
          <section>
            <h1 className="page-title">{t.myClasses}</h1>
            <p className="page-subtitle">Manage your enrolled programs, complete pending payments, or resume your lessons.</p>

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
                title="No classes match this filter"
                description="Select another status filter or browse the course catalog to enroll."
                actionLabel="Show All Classes"
                onAction={() => setStatusFilter('all')}
              />
            ) : (
              <div className="enrollment-grid">
                {filteredEnrollments.map((item) => (
                  <div key={item.id} className={item.status === 'pending_payment' ? 'card enrollment-card-pending' : 'card'} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 18 }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--teal)', textTransform: 'uppercase' }}>
                          {item.category}
                        </span>
                        {item.status === 'in_progress' && <span className="badge badge-teal">{t.inProgress}</span>}
                        {item.status === 'pending_payment' && <span className="badge badge-slate">{label('Awaiting payment')}</span>}
                        {item.status === 'completed' && <span className="badge badge-green">{t.completed}</span>}
                      </div>

                      <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>{item.courseTitle}</h2>
                      <div style={{ fontSize: 14, color: 'var(--slate-500)', marginBottom: 14 }}>
                        {t.purchasedHours}: <strong style={{ color: 'var(--navy)' }}>{item.purchasedHours} Hours</strong>
                      </div>

                      {item.status === 'in_progress' && (
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                            <span>{t.progress}: {item.completedLessons} of {item.totalLessons} lessons</span>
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
                          Balance due ({item.amountDue}) before lesson access unlocks.
                        </div>
                      )}

                      {item.status === 'completed' && (
                        <div style={{ fontSize: 13, color: 'var(--green)', fontWeight: 600 }}>
                          Completed on {item.completedDate} &bull; Certificate #{item.certificateId}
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
                          {label('Check payment status')}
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
              <p className="page-subtitle">View, print, or save your official court-ready completion certificates as PDFs.</p>
            </div>

            {certificates.length === 0 ? (
              <EmptyState
                title="No certificates issued yet"
                description="Once you finish 100% of your required instructional hours and checkpoints, your certificate will appear here."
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
                      {cert.courseTitle} ({cert.hoursCompleted}h)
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

                    <div className="certificate-printable">
                      <div className="certificate-inner-frame">
                        <OfficialSealSvg size={76} />
                        <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--teal)', marginTop: 12 }}>
                          {selectedCert.demo ? 'Sample Certificate' : 'Certificate of Completion'}
                        </div>
                        <div style={{ fontSize: 14, color: 'var(--slate-500)', margin: '8px 0 18px' }}>
                          {selectedCert.demo ? 'Demonstration only · no instructional credit' : 'Issued by CourtOrdered.me Online Education'}
                        </div>
                        <div style={{ fontSize: 14, color: 'var(--slate-700)' }}>{label("This certifies that")}</div>
                        <div style={{ fontSize: 32, fontWeight: 800, color: 'var(--navy)', margin: '8px 0' }}>
                          {selectedCert.clientName}
                        </div>
                        <div style={{ fontSize: 15, color: 'var(--slate-700)', maxWidth: 520, margin: '0 auto 22px' }}>
                          has successfully completed all required coursework, instructional hours, and knowledge checkpoints for
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--teal)', marginBottom: 6 }}>
                          {selectedCert.courseTitle}
                        </div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--navy)', marginBottom: 28 }}>
                          {selectedCert.demo ? 'No instructional credit' : selectedCert.hoursCompleted + ' Instructional Hours Completed'}
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, borderTop: '1px solid var(--border)', paddingTop: 18, fontSize: 13, color: 'var(--slate-500)' }}>
                          <span>Completion Date: <strong style={{ color: 'var(--navy)' }}>{selectedCert.completionDate}</strong></span>
                          <span>Certificate ID: <strong style={{ color: 'var(--navy)' }}>{selectedCert.id}</strong></span>
                          <a href={'/?verify=' + selectedCert.id}>{label("Verify this certificate")}</a>
                        </div>
                      </div>
                    </div>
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
              <button className="btn-primary sm" onClick={() => setShowNewMsgModal(true)}>
                + {t.contactSupport}
              </button>
            </div>

            {threads.length === 0 ? (
              <EmptyState
                title="No support conversations yet"
                description="Have a question about your court paperwork, payment, or lessons? Start a thread with our team."
                actionLabel={t.contactSupport}
                onAction={() => setShowNewMsgModal(true)}
              />
            ) : (
              <div className="inbox-layout">
                <div className="thread-list">
                  {threads.map((th) => (
                    <button
                      key={th.id}
                      className={`thread-item ${activeThread?.id === th.id ? 'active' : ''}`}
                      onClick={() => setActiveThreadId(th.id)}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span className={`badge ${th.status === 'resolved' ? 'badge-green' : 'badge-teal'}`}>
                          {th.status === 'resolved' ? 'Resolved' : 'Open'}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--slate-500)' }}>{new Date(th.updatedAt).toLocaleDateString()}</span>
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
                              {msg.author} &bull; {new Date(msg.time).toLocaleString()}
                            </div>
                            <div>{msg.body}</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <form onSubmit={handleSubmitReply} style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', gap: 10 }}>
                      <input
                        className="form-control"
                        placeholder="Write a reply..."
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                      />
                      <button type="submit" className="btn-primary sm">{t.sendReply}</button>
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
          <div className="modal-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 14 }}>{t.contactSupport}</h2>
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
                <label className="form-label">{label("Message")}</label>
                <textarea
                  className="form-control"
                  rows={4}
                  required
                  placeholder={label("Describe how our support team can help...")}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn-secondary sm" onClick={() => setShowNewMsgModal(false)}>{label("Cancel")}</button>
                <button type="submit" className="btn-primary sm">{label("Send Message")}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {refundEnrollment && (
        <div className="modal-backdrop" role="presentation">
          <div className="modal-card" ref={refundDialog} role="dialog" aria-modal="true" aria-labelledby="refund-title">
            <h2 id="refund-title" style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>{label('Apply for Refund')}</h2>
            <p className="page-subtitle">{label('Course')}: {refundEnrollment.courseTitle}. {label('A refund request is available only after you complete the course.')} {label('Submit within 30 days of receiving the rejection. Requests are reviewed; approved requests receive a full refund of the course price.')}</p>
            <form onSubmit={handleSubmitRefund}>
              <div className="form-field">
                <label className="form-label" htmlFor="refund-date">{label('Date you received the rejection')}</label>
                <input className="form-control" id="refund-date" type="date" required value={refundDate} onChange={e => setRefundDate(e.target.value)} />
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
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn-secondary sm" onClick={closeRefund}>{label('Cancel')}</button>
                <button type="submit" className="btn-primary sm" disabled={!refundFile || refundBusy}>{label(refundBusy ? 'Preparing upload…' : 'Submit refund request')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

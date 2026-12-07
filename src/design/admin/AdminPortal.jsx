import React, { useEffect, useState } from 'react';
import { BrandLogoIcon } from '../shared/Icons';
import { EmptyState, ErrorState, LoadingState } from '../shared/StateViews';
import { money } from '../adapters.js';
import { TRANSLATIONS } from '../translations.js';

export function AdminPortal({
  lang,
  onChangeLang,
  courses,
  onSaveCourse,
  categories,
  orders,
  fetchReport,
  onConfirmPayment,
  onRecordRefund,
  onRefreshInbox,
  threads,
  onAdminReply,
  onResolveThread,
  onExitAdmin,
}) {
  const t = TRANSLATIONS[lang];
  const [section, setSection] = useState('dashboard'); // 'dashboard' | 'courses' | 'lessons' | 'inbox'
  const [report, setReport] = useState(null);
  const [reportError, setReportError] = useState(false);
  const [reportRevision, setReportRevision] = useState(0);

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

  // Lesson Editor state
  const [selectedCourseId, setSelectedCourseId] = useState(courses[0]?.id || '');
  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || courses[0];
  const [activeLessonIndex, setActiveLessonIndex] = useState(0);

  // Inbox state
  const [inboxFilter, setInboxFilter] = useState('all'); // 'all' | 'unread' | 'open' | 'resolved'
  const [selectedThreadId, setSelectedThreadId] = useState(threads[0]?.id || null);
  const [adminReplyText, setAdminReplyText] = useState('');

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
    if (!lessonDraft || !await onSaveCourse({ ...selectedCourse, lessons })) return;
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
    const next = [...selectedCourse.lessons, created];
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
    if (!adminReplyText.trim() || !activeThread) return;
    if (await onAdminReply(activeThread.id, adminReplyText.trim())) setAdminReplyText('');
  };

  return (
    <div className="admin-shell">
      {/* Separate Admin Sidebar */}
      <aside className="admin-sidebar">
        <div>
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
        </div>

        <button className="admin-nav-btn" onClick={onExitAdmin} style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 14 }}>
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

        <div className="admin-content">
          {/* 1. ADMIN DASHBOARD */}
          {section === 'dashboard' && (
            <section>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
                <div>
                  <h1 className="page-title">{t.dashboard}</h1>
                  <p className="page-subtitle">Financial, enrollment, and completion overview</p>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <label style={{ fontSize: 13, fontWeight: 700 }}>Date Range:</label>
                  <select className="form-control" style={{ width: 'auto' }} value={dateRange} onChange={(e) => setDateRange(e.target.value)}>
                    <option value="7d">Last 7 Days</option>
                    <option value="30d">Last 30 Days</option>
                    <option value="90d">Last 90 Days</option>
                    <option value="ytd">Year to Date</option>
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
                  <div className="kpi-delta" style={{ color: 'var(--slate-500)' }}>Recorded refunds</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.pendingPayments}</div>
                  <div className="kpi-value">{report.pending}</div>
                  <div className="kpi-delta" style={{ color: 'var(--amber)' }}>Awaiting checkout</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.enrollments}</div>
                  <div className="kpi-value">{report.enrollments}</div>
                  <div className="kpi-delta" style={{ color: 'var(--teal)' }}>Active purchases</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">{t.completions}</div>
                  <div className="kpi-value">{report.completed}</div>
                  <div className="kpi-delta" style={{ color: 'var(--green)' }}>Certificates issued</div>
                </div>
              </div>}

              <h2 className="section-title">Recent orders</h2>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Recent Client</th>
                      <th>Course</th>
                      <th>Hours</th>
                      <th>Payment Status</th>
                      <th>Course Progress</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.filter(order => !order.demo).slice().sort((a, b) => (b.created || '').localeCompare(a.created || '')).map(order => <tr key={order.id}>
                      <td><strong>{order.name}</strong></td>
                      <td>{order.title}</td><td>{order.hours}h</td>
                      <td><span className={order.paid ? 'badge badge-green' : 'badge badge-amber'}>{order.paid ? 'Paid' : 'Pending'} · {money(order.amount)}</span>
                        {order.method === 'zelle' && <p>Order reference <code>{order.reference ?? order.id}</code></p>}
                        {order.method === 'zelle' && !order.paid && <button className="btn-secondary sm" onClick={() => onConfirmPayment(order.id)}>Confirm Zelle</button>}
                        {order.refund?.status === 'requested' && <button className="btn-secondary sm" onClick={() => onRecordRefund(order.id)}>Record refund</button>}
                        {order.refund?.status === 'refunded' && <p>Refunded</p>}
                        {order.refund?.reason && <p>{order.refund.reason}</p>}
                        {order.acceptance && <details><summary>Court acceptance</summary><p>{order.acceptance.authority} · {order.acceptance.date}</p><p>{order.acceptance.city}, {order.acceptance.state}</p></details>}
                      </td><td>{order.progress}%</td>
                    </tr>)}
                    {!orders.some(order => !order.demo) && <tr><td colSpan={5}>No orders yet.</td></tr>}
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
                  <p className="page-subtitle">Create, edit, preview, and publish CourtOrdered.me courses.</p>
                </div>
                <button className="btn-primary sm" onClick={handleOpenCreateCourse}>+ Create Course</button>
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Course Title</th>
                      <th>Category</th>
                      <th>Hours</th>
                      <th>Price</th>
                      <th>Availability</th>
                      <th>Language</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {courses.map((crs) => (
                      <tr key={crs.id}>
                        <td><strong>{crs.title}</strong></td>
                        <td>{crs.category}</td>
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
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button className="btn-secondary sm" onClick={() => setEditingCourse(crs)}>Edit</button>
                            <button className="btn-secondary sm" onClick={() => setPreviewCourse(crs)}>Preview</button>
                            <button className="btn-secondary sm" onClick={() => onSaveCourse({ ...crs, published: !crs.published })}>
                              {crs.published ? 'Unpublish' : 'Publish'}
                            </button>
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
                    value={selectedCourse?.id || ''}
                    onChange={(e) => {
                      setSelectedCourseId(e.target.value);
                      setActiveLessonIndex(0);
                    }}
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </select>
                  <button className="btn-primary sm" onClick={addNewLesson} disabled={!selectedCourse}>+ Add Lesson</button>
                  {lessonDraft && <button className="btn-secondary sm" onClick={saveLessons}>Save lesson changes</button>}
                </div>
              </div>

              {!selectedCourse || lessons.length === 0 ? (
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
                          <label className="form-label">Lesson Title</label>
                          <input
                            className="form-control"
                            value={activeLesson.title}
                            onChange={(e) => updateActiveLessonField({ title: e.target.value })}
                          />
                        </div>
                        <div className="form-field">
                          <label className="form-label">Required Time (Minutes)</label>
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
                        <label className="form-label">Reading Content (Read Tab)</label>
                        <textarea
                          className="form-control"
                          rows={4}
                          value={activeLesson.readingText}
                          onChange={(e) => updateActiveLessonField({ readingText: e.target.value })}
                        />
                      </div>

                      <div className="form-field">
                        <label className="form-label">Narration Script &amp; Audio Notes (Listen Tab)</label>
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
                          <label className="form-label">Question Prompt</label>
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

          {/* 4. SUPPORT INBOX */}
          {section === 'inbox' && (
            <section>
              <h1 className="page-title">{t.supportInbox}</h1>
              <p className="page-subtitle">Respond to client questions and mark resolved threads.</p><button className="btn-secondary sm" onClick={onRefreshInbox}>Refresh inbox</button>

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

                      <form onSubmit={handleSendAdminReply} style={{ borderTop: '1px solid var(--border)', paddingTop: 14, display: 'flex', gap: 10 }}>
                        <input
                          className="form-control"
                          placeholder="Reply to client..."
                          value={adminReplyText}
                          onChange={(e) => setAdminReplyText(e.target.value)}
                        />
                        <button type="submit" className="btn-primary sm">Send Reply</button>
                      </form>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Create / Edit Course Modal */}
      {editingCourse && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 16 }}>
              {editingCourse.id ? 'Edit Course' : 'Create New Course'}
            </h2>
            <form onSubmit={handleSubmitCourse}>
              <div className="form-field">
                <label className="form-label">Course Title</label>
                <input
                  className="form-control"
                  required
                  value={editingCourse.title}
                  onChange={(e) => setEditingCourse({ ...editingCourse, title: e.target.value })}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div className="form-field">
                  <label className="form-label">Category</label>
                  <select
                    className="form-control"
                    value={editingCourse.category}
                    onChange={(e) => setEditingCourse({ ...editingCourse, category: e.target.value })}
                  >
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="form-field">
                  <label className="form-label">Course Language</label>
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
                  <label className="form-label">Instructional Hours</label>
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
                  <label className="form-label">Price ($ USD)</label>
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
                <label className="form-label">Availability</label>
                <select
                  className="form-control"
                  value={editingCourse.availability}
                  onChange={(e) => setEditingCourse({ ...editingCourse, availability: e.target.value })}
                >
                  <option value="Available">Available</option>
                  <option value="Unavailable">Unavailable</option>
                </select>
              </div>
              <label className="design-checkbox"><input type="checkbox" checked={editingCourse.reviewed === true} onChange={event => setEditingCourse({ ...editingCourse, reviewed: event.target.checked })} /> Content reviewed for enrollment</label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn-secondary sm" onClick={() => setEditingCourse(null)}>Cancel</button>
                <button type="submit" className="btn-primary sm">Save Course</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Course Preview Modal */}
      {previewCourse && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <span className="badge badge-teal" style={{ marginBottom: 10 }}>Storefront Preview</span>
            <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{previewCourse.title}</h2>
            <p style={{ fontSize: 14, color: 'var(--slate-500)', marginBottom: 18 }}>
              {previewCourse.category} &bull; {previewCourse.hours} Instructional Hours &bull; {previewCourse.language}
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 18, background: 'var(--bg-subtle)', borderRadius: 12, marginBottom: 18 }}>
              <span className={`badge ${previewCourse.availability === 'Available' ? 'badge-green' : 'badge-slate'}`}>
                {previewCourse.availability}
              </span>
              <strong style={{ fontSize: 24 }}>${previewCourse.price}.00</strong>
            </div>
            <button className="btn-navy" onClick={() => setPreviewCourse(null)}>Close Preview</button>
          </div>
        </div>
      )}
    </div>
  );
}

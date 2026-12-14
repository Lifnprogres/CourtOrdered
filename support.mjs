import { randomUUID } from 'node:crypto';

export function publicSupportList(threads) {
  return [...threads].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map(thread => ({
    id: thread.id,
    subject: thread.subject,
    status: thread.status,
    updatedAt: thread.updatedAt,
    messages: thread.messages,
  }));
}

export function mountSupport(app, db, save, notify, options = {}) {
  const threads = () => db.supportThreads ??= {};
  const timestamp = () => new Date().toISOString();
  const view = (thread, staff = false) => ({
    id: thread.id,
    subject: thread.subject,
    status: thread.status,
    updatedAt: thread.updatedAt,
    messages: thread.messages,
    ...(staff && {
      clientName: db.users[thread.owner]?.name,
      clientEmail: db.users[thread.owner]?.email,
    }),
  });
  const list = (req, staff) => {
    const visible = Object.values(threads()).filter(thread => staff || thread.owner === req.user.id);
    if (!staff) return publicSupportList(visible);
    return visible.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(thread => view(thread, true));
  };
  const message = (req, body, staff) => ({
    id: randomUUID(), time: timestamp(), body,
    sender: staff ? 'support' : 'client',
    author: staff ? 'Support' : req.user.name,
  });

  async function addReply(req, res, staff) {
    const thread = Object.hasOwn(threads(), req.params.id) && threads()[req.params.id];
    if (!thread || (!staff && thread.owner !== req.user.id)) return res.status(404).json({ error: 'Conversation not found' });
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 4000) return res.status(400).json({ error: 'Enter a message of up to 4,000 characters' });
    const reply = message(req, body, staff);
    thread.messages.push(reply);
    thread.status = staff ? 'open' : 'unread';
    thread.updatedAt = reply.time;
    if (staff) await notify('support', db.users[thread.owner]?.email);
    save();
    res.json(view(thread, staff));
  }

  app.get('/api/support', (req, res) => res.json(list(req, false)));
  app.post('/api/support', (req, res) => {
    const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!subject || subject.length > 160 || !body || body.length > 4000) {
      return res.status(400).json({ error: 'Enter a subject of up to 160 characters and a message of up to 4,000 characters' });
    }
    const first = message(req, body, false);
    const thread = { id: randomUUID(), owner: req.user.id, subject, status: 'unread', updatedAt: first.time, messages: [first] };
    threads()[thread.id] = thread;
    save();
    res.status(201).json(view(thread));
  });
  const reply = staff => (req, res, next) => {
    Promise.resolve(addReply(req, res, staff)).catch(error => { if (!res.headersSent) next(error); });
  };
  app.post('/api/support/:id/reply', reply(false));
  app.get('/api/admin/support', (req, res, next) => {
    if (typeof options.readAdminSupport !== 'function') return res.json(list(req, true));
    Promise.resolve()
      .then(() => options.readAdminSupport())
      .then(body => { if (!res.headersSent) res.json(body); })
      .catch(error => { if (!res.headersSent) next(error); });
  });
  app.post('/api/admin/support/:id/reply', reply(true));
  app.post('/api/admin/support/:id/resolve', (req, res) => {
    const thread = Object.hasOwn(threads(), req.params.id) && threads()[req.params.id];
    if (!thread) return res.status(404).json({ error: 'Conversation not found' });
    thread.status = 'resolved';
    thread.updatedAt = timestamp();
    save();
    res.json(view(thread, true));
  });
}

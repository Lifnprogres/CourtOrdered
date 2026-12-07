import { randomUUID } from 'node:crypto';

const messages = {
  welcome: ['Welcome to CourtOrdered.me', 'Your account is ready. Sign in to browse courses and manage your account.'],
  support: ['You have a support reply', 'Sign in to CourtOrdered.me to read your reply.'],
  payment: ['Your enrollment is ready', 'Your payment was confirmed. Sign in to CourtOrdered.me to open your course.'],
};

export function configureEmail(storage) {
  if (process.env.ENABLE_EMAIL !== 'true') return { enqueue() {}, start() {} };

  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from || !process.env.DATABASE_URL) {
    throw new Error('Automated email requires PostgreSQL, RESEND_API_KEY and EMAIL_FROM');
  }

  function enqueue(kind, to) {
    if (!to) return;
    const id = randomUUID();
    const [subject, text] = messages[kind];
    storage.db.emailOutbox[id] = { id, from, to, subject, text, attempts: 0, next: Date.now() };
    storage.save();
  }

  let busy = false;
  async function deliver() {
    if (busy) return;
    busy = true;
    let message;
    try {
      await storage.change(snapshot => {
        const now = Date.now();
        const item = Object.values(snapshot.emailOutbox ?? {}).find(item => item.next <= now);
        if (!item) return false;
        if (item.attempts >= 6 || (item.firstAttempt && now - item.firstAttempt >= 12 * 60 * 60 * 1000)) {
          delete item.next;
          item.failedAt = now;
          return true;
        }
        item.firstAttempt ??= now;
        item.attempts++;
        item.next = now + Math.min(60, 2 ** item.attempts) * 60000;
        message = structuredClone(item);
        return true;
      });
      if (!message) return;
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'courtordered/' + message.id,
        },
        body: JSON.stringify({ from: message.from, to: [message.to], subject: message.subject, text: message.text }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        console.error('Transactional email provider returned', response.status);
        return;
      }
      await response.body?.cancel();
      await storage.change(snapshot => {
        delete snapshot.emailOutbox[message.id];
      });
    } catch {
      console.error('Transactional email delivery attempt failed');
    } finally {
      busy = false;
    }
  }

  return {
    enqueue,
    start() {
      setInterval(() => { void deliver(); }, 5000).unref();
    },
  };
}

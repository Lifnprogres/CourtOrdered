import { randomUUID } from 'node:crypto';
import { checkoutCourseTitle } from './src/pricing.mjs';

const messages = {
  welcome: ['Welcome to CourtOrdered.me', 'Your account is ready. Sign in to browse courses and manage your account.'],
  support: ['You have a support reply', 'Sign in to CourtOrdered.me to read your reply.'],
  payment: ['Your enrollment is ready', 'Your payment was confirmed. Sign in to CourtOrdered.me to open your course.'],
};

function zelleMessage(kind, order) {
  const spanish = order.paymentLocale === 'es';
  const course = checkoutCourseTitle(order.course, order.paymentLocale);
  const amount = new Intl.NumberFormat(spanish ? 'es-US' : 'en-US', {
    style: 'currency', currency: 'USD'
  }).format(order.amount / 100);
  const reference = order.paymentCode ?? order.id;
  const sent = kind === 'zelleRequestSent';
  if (spanish) {
    return [
      sent ? 'Tu solicitud de pago por Zelle · CourtOrdered.me' : 'Recibimos tu pedido por Zelle · CourtOrdered.me',
      course + ' · ' + amount + '\nReferencia: ' + reference + '\n\n' +
      (sent
        ? 'Company Pro LLC marcó tu solicitud de pago por Zelle como enviada. Revisa tu banco o aplicación de Zelle.'
        : 'Company Pro LLC enviará una solicitud de pago a través de Zelle. Espera a recibir esa solicitud antes de pagar.')
    ];
  }
  return [
    sent ? 'Your Zelle payment request · CourtOrdered.me' : 'We received your Zelle order · CourtOrdered.me',
    course + ' · ' + amount + '\nOrder reference: ' + reference + '\n\n' +
    (sent
      ? 'Company Pro LLC marked your Zelle payment request as sent. Check your bank or Zelle app.'
      : 'Company Pro LLC will send a payment request through Zelle. Wait for that request before paying.')
  ];
}

export function configureEmail(storage) {
  if (process.env.ENABLE_EMAIL !== 'true') return { enqueue() { return false; }, start() {} };

  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from || !process.env.DATABASE_URL) {
    throw new Error('Automated email requires PostgreSQL, RESEND_API_KEY and EMAIL_FROM');
  }

  function enqueue(kind, to, order) {
    if (!to) return false;
    const id = randomUUID();
    const [subject, text] = order ? zelleMessage(kind, order) : messages[kind];
    storage.db.emailOutbox[id] = { id, from, to, subject, text, attempts: 0, next: Date.now() };
    storage.save();
    return true;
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

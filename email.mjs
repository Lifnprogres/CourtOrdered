import { randomUUID } from 'node:crypto';
import { checkoutCourseTitle } from './src/pricing.mjs';
import { zelleCopy } from './src/zelle-copy.mjs';

const messages = {
  welcome: ['Welcome to CourtOrdered.me', 'Your account is ready. Sign in to browse courses and manage your account.'],
  support: ['You have a support reply', 'Sign in to CourtOrdered.me to read your reply.'],
  payment: ['Your enrollment is ready', 'Your payment was confirmed. Sign in to CourtOrdered.me to open your course.'],
};

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, character => entities[character]);
}

function emailButton(url, label) {
  return '<p><a href="' + escapeHtml(url.href) + '" style="display:inline-block;padding:12px 20px;background:#0b666a;color:#ffffff;border-radius:8px;font-weight:bold;text-decoration:none">' + escapeHtml(label) + '</a></p>';
}

function passwordResetMessage(url) {
  const link = new URL(url);
  const text = 'Use this link to choose a new CourtOrdered.me password. It expires in one hour and works once.\n\n' + link.href + '\n\nIf you did not request this, you can ignore this email.';
  return {
    subject: 'Reset your CourtOrdered.me password',
    text,
    html: '<p>Use this link to choose a new CourtOrdered.me password. It expires in one hour and works once.</p>' + emailButton(link, 'Choose a new password') + '<p>If you did not request this, you can ignore this email.</p>',
  };
}

function enrollmentReady(base) {
  const [subject, message] = messages.payment;
  const url = new URL('/', base);
  url.searchParams.set('library', '1');
  return {
    subject,
    text: message + '\n\nOpen My Classes: ' + url.href,
    html: '<p>' + escapeHtml(message) + '</p>' + emailButton(url, 'Open My Classes')
  };
}

function zelleMessage(kind, order, base, recipient) {
  const spanish = order.paymentLocale === 'es';
  const course = checkoutCourseTitle(order.course, order.paymentLocale);
  const amount = new Intl.NumberFormat(spanish ? 'es-US' : 'en-US', {
    style: 'currency', currency: 'USD'
  }).format(order.amount / 100);
  const reference = order.paymentCode ?? order.id;
  const sent = kind === 'zelleRequestSent';
  const url = new URL('/', base);
  url.searchParams.set('order', order.id);
  const subject = spanish
    ? (sent ? 'Tu solicitud de pago por Zelle · CourtOrdered.me' : 'Recibimos tu pedido por Zelle · CourtOrdered.me')
    : (sent ? 'Your Zelle payment request · CourtOrdered.me' : 'We received your Zelle order · CourtOrdered.me');
  const linkLabel = spanish ? 'Paga aquí' : 'Pay here';
  const copy = spanish ? zelleCopy.es : zelleCopy.en;
  const lines = spanish ? [
    course + ' · ' + amount,
    'Referencia del pedido: ' + reference,
    'Abre Zelle en la aplicación de tu banco. Envía ' + amount + ' a ' + recipient + ' y escribe ' + reference + ' en la nota del pago.',
    copy.payee,
    copy.discount,
    copy.timing,
    'Si ya pagaste o estás pagando una solicitud existente, evita enviar un segundo pago.'
  ] : [
    course + ' · ' + amount,
    'Order number: ' + reference,
    'Open Zelle in your banking app. Send ' + amount + ' to ' + recipient + ' and enter ' + reference + ' in the payment memo or notes.',
    copy.payee,
    copy.discount,
    copy.timing,
    'If you already paid or are paying an existing request, avoid sending a second payment.'
  ];
  const text = [...lines.slice(0, 2), linkLabel + ': ' + url.href, ...lines.slice(2)].join('\n\n');
  const html = [
    ...lines.slice(0, 2).map(line => '<p>' + escapeHtml(line) + '</p>'),
    emailButton(url, linkLabel),
    ...lines.slice(2).map(line => '<p>' + escapeHtml(line) + '</p>')
  ].join('');
  return { subject, text, html };
}

export function configureEmail(storage, base = 'https://courtordered.me') {
  if (process.env.ENABLE_EMAIL !== 'true') {
    return { enqueue() { return false; }, async sendPasswordReset() { return false; }, start() {} };
  }

  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from || !process.env.DATABASE_URL) {
    throw new Error('Automated email requires PostgreSQL, RESEND_API_KEY and EMAIL_FROM');
  }

  function enqueue(kind, to, order) {
    if (!to) return false;
    const id = randomUUID();
    const recipient = process.env.ZELLE_RECIPIENT?.trim();
    if (kind === 'passwordReset') return false;
    if (order && !recipient) return false;
    const content = order
      ? zelleMessage(kind, order, base, recipient)
      : kind === 'payment' ? enrollmentReady(base) : { subject: messages[kind][0], text: messages[kind][1] };
    storage.db.emailOutbox[id] = { id, from, to, ...content, attempts: 0, next: Date.now() };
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
        body: JSON.stringify({ from: message.from, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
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

  async function sendPasswordReset(to, resetUrl) {
    if (!to || typeof resetUrl !== 'string' || !resetUrl.startsWith(base)) return false;
    const content = passwordResetMessage(resetUrl);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject: content.subject, text: content.text, html: content.html }),
        signal: AbortSignal.timeout(10000),
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      console.error('Password reset email could not be sent');
      return false;
    }
  }

  return {
    enqueue,
    sendPasswordReset,
    start() {
      setInterval(() => { void deliver(); }, 5000).unref();
    },
  };
}

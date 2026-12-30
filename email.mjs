import { randomUUID } from 'node:crypto';
import { checkoutCourseTitle } from './src/pricing.mjs';
import { zelleCopy } from './src/zelle-copy.mjs';

const messages = {
  welcome: ['Welcome to CourtOrdered.me', 'Your account is ready. Sign in to browse courses and manage your account.'],
  support: ['You have a support reply', 'Sign in to CourtOrdered.me to read your reply.'],
  payment: ['Your enrollment is ready', 'Your payment was confirmed. Sign in to CourtOrdered.me to open your course.'],
};
const spanishMessages = {
  welcome: ['Te damos la bienvenida a CourtOrdered.me', 'Tu cuenta está lista. Inicia sesión para ver los cursos y administrar tu cuenta.'],
  payment: ['Tu inscripción está lista', 'Confirmamos tu pago. Inicia sesión en CourtOrdered.me para abrir tu curso.'],
};
const retryWindowMs = 12 * 60 * 60 * 1000;

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, character => entities[character]);
}

function emailButton(url, label) {
  return '<p><a href="' + escapeHtml(url.href) + '" style="display:inline-block;padding:12px 20px;background:#0b666a;color:#ffffff;border-radius:8px;font-weight:bold;text-decoration:none">' + escapeHtml(label) + '</a></p>';
}

function passwordResetMessage(url, locale) {
  const link = new URL(url);
  const [subject, message, label, ignore] = locale === 'es' ? [
    'Restablece tu contraseña de CourtOrdered.me',
    'Usa este enlace para elegir una contraseña nueva de CourtOrdered.me. Vence en una hora y se usa una sola vez.',
    'Elegir una contraseña nueva',
    'Si no lo solicitaste, puedes ignorar este correo.',
  ] : [
    'Reset your CourtOrdered.me password',
    'Use this link to choose a new CourtOrdered.me password. It expires in one hour and works once.',
    'Choose a new password',
    'If you did not request this, you can ignore this email.',
  ];
  return {
    subject,
    text: message + '\n\n' + link.href + '\n\n' + ignore,
    html: '<p>' + escapeHtml(message) + '</p>' + emailButton(link, label) + '<p>' + escapeHtml(ignore) + '</p>',
  };
}

function enrollmentReady(base, locale) {
  const spanish = locale === 'es';
  const [subject, message] = (spanish ? spanishMessages : messages).payment;
  const label = spanish ? 'Abrir Mis clases' : 'Open My Classes';
  const url = new URL(spanish ? '/es/' : '/', base);
  url.searchParams.set('library', '1');
  return {
    subject,
    text: message + '\n\n' + label + ': ' + url.href,
    html: '<p>' + escapeHtml(message) + '</p>' + emailButton(url, label)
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
  const url = new URL(spanish ? '/es/' : '/', base);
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

export function emailFailureFields(error) {
  const status = Number(error?.status ?? error?.statusCode);
  const fields = {
    name: typeof error?.name === 'string' && error.name ? error.name.slice(0, 80) : 'Error',
  };
  if (error?.code !== undefined && error?.code !== null && error?.code !== '') fields.code = String(error.code).slice(0, 40);
  if (Number.isInteger(status)) fields.status = status;
  return fields;
}

export function configureEmail(storage, base = 'https://courtordered.me') {
  if (process.env.ENABLE_EMAIL !== 'true') {
    return { enqueue() { return false; }, async sendPasswordReset() { return false; }, start() {}, async poll() {} };
  }

  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from || !process.env.DATABASE_URL) {
    throw new Error('Automated email requires PostgreSQL, RESEND_API_KEY and EMAIL_FROM');
  }
  if (typeof storage.peekDueEmail !== 'function' || typeof storage.enqueueEmail !== 'function') {
    throw new Error('Automated email requires the PostgreSQL email outbox');
  }

  async function enqueue(kind, to, order, locale = 'en') {
    if (!to) return false;
    const id = randomUUID();
    const recipient = process.env.ZELLE_RECIPIENT?.trim();
    if (kind === 'passwordReset') return false;
    if (order && !recipient) return false;
    const plain = (locale === 'es' && spanishMessages[kind]) || messages[kind];
    const content = order
      ? zelleMessage(kind, order, base, recipient)
      : kind === 'payment' ? enrollmentReady(base, locale) : { subject: plain[0], text: plain[1] };
    await storage.enqueueEmail({ id, from, to, ...content, attempts: 0, next: Date.now() });
    return true;
  }

  let busy = false;
  async function deliver() {
    if (busy) return;
    busy = true;
    try {
      const now = Date.now();
      const due = await storage.peekDueEmail(now);
      if (!due) return;
      if (due.attempts >= 6 || (due.firstAttempt && now - Number(due.firstAttempt) >= retryWindowMs)) {
        await storage.failEmail(due.id, now);
        return;
      }
      const attempts = Number(due.attempts) + 1;
      const next = now + Math.min(60, 2 ** attempts) * 60000;
      const message = await storage.claimEmail(due.id, attempts, next, now, Number(due.attempts));
      if (!message) return;
      const payload = { from: message.from, to: [message.to], subject: message.subject, text: message.text };
      if (typeof message.html === 'string' && message.html.length > 0) payload.html = message.html;
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'courtordered/' + message.id,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        console.error('Transactional email provider returned', { status: response.status });
        return;
      }
      await response.body?.cancel();
      await storage.completeEmail(message.id);
    } catch (error) {
      console.error('Transactional email delivery attempt failed', emailFailureFields(error));
    } finally {
      busy = false;
    }
  }

  async function sendPasswordReset(to, resetUrl, locale = 'en') {
    if (!to || typeof resetUrl !== 'string' || !resetUrl.startsWith(base)) return false;
    const content = passwordResetMessage(resetUrl, locale);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject: content.subject, text: content.text, html: content.html }),
        signal: AbortSignal.timeout(10000),
      });
      await response.body?.cancel();
      return response.ok;
    } catch (error) {
      console.error('Password reset email could not be sent', emailFailureFields(error));
      return false;
    }
  }

  return {
    enqueue,
    sendPasswordReset,
    poll: deliver,
    start() {
      void storage.migrateEmailOutbox().catch(error => {
        console.error('Transactional email outbox setup failed', emailFailureFields(error));
      });
      setInterval(() => { void deliver(); }, 5000).unref();
    },
  };
}

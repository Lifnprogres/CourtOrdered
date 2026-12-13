import crypto from 'node:crypto';
import { validateRejectionDate, validateRefundReason, refundErrors } from './src/refund-evidence.mjs';
import { inspectRefundEvidence } from './refund-bytes.mjs';

export function sessionUser(snapshot, cookie) {
  const token = String(cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session = token ? snapshot?.sessions?.[token] : null;
  if (!session || session.expires <= Date.now()) return null;
  return snapshot.users?.[session.user] || null;
}

export function refundBlock(order, userId) {
  if (!order || order.user !== userId) return { status: 404, error: 'Order not found' };
  const lessons = order.course?.lessons;
  const complete = Array.isArray(lessons) && order.index >= lessons.length;
  if (!order.paid || order.course?.demo || !complete || order.refund) {
    return { status: 400, error: 'Refund request unavailable' };
  }
  return null;
}

export function originAllowed(req, { base, demo, allowed = [] }) {
  if (!req.headers?.origin) return true;
  if ([base, ...allowed].includes(req.headers.origin)) return true;
  return demo === true && req.headers.origin === 'http://localhost:5173';
}

export async function prepareRefundUpload({
  req,
  res,
  readSnapshot,
  saveEvidence,
  parseBody,
  throttle,
  err,
  base,
  demo,
  allowedOrigins = [],
  getSession,
}) {
  const allowed = await new Promise(resolve => {
    throttle(req, res, () => resolve(true));
    if (res.headersSent) resolve(false);
  });
  if (!allowed || res.headersSent) return false;
  if (!originAllowed(req, { base, demo, allowed: allowedOrigins })) {
    err(res, 'Origin not allowed', 403);
    return false;
  }
  const orderId = String(req.path || '').match(/^\/order\/([^/]+)\/refund$/)?.[1];
  const snapshot = await readSnapshot(value => value);
  let user = sessionUser(snapshot, req.headers?.cookie);
  if (!user && typeof getSession === 'function') {
    const token = String(req.headers?.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (token) {
      const session = await getSession(token);
      if (session && Number(session.expires) > Date.now()) user = snapshot.users?.[session.user] || null;
    }
  }
  if (!user) {
    err(res, 'Sign in first', 401);
    return false;
  }
  const blocked = refundBlock(snapshot.orders?.[orderId], user.id);
  if (blocked) {
    err(res, blocked.error, blocked.status);
    return false;
  }
  let body;
  try {
    body = await parseBody(req, res);
  } catch (error) {
    const tooLarge = error?.status === 413 || error?.type === 'entity.too.large';
    err(res, tooLarge ? refundErrors.tooLarge : 'Choose a valid refund request.', error?.status || 400);
    return false;
  }
  if (res.headersSent) return false;
  const dateError = validateRejectionDate(body?.rejectionDate);
  if (dateError) { err(res, dateError); return false; }
  const reasonError = validateRefundReason(body?.reason);
  if (reasonError) { err(res, reasonError); return false; }
  const inspected = inspectRefundEvidence(body?.evidence);
  if (inspected.error) { err(res, inspected.error); return false; }
  const bytes = Buffer.from(inspected.evidence.data, 'base64');
  const evidenceId = crypto.randomUUID();
  await saveEvidence({
    id: evidenceId,
    name: inspected.evidence.name,
    mime: inspected.evidence.type,
    ext: inspected.evidence.ext,
    bytes,
  });
  req.refundPrepared = {
    orderId,
    userId: user.id,
    reason: String(body.reason).trim(),
    rejectionDate: body.rejectionDate,
    evidenceId,
    evidenceName: inspected.evidence.name,
    evidenceMime: inspected.evidence.type,
    evidenceBytes: bytes.length,
  };
  return true;
}

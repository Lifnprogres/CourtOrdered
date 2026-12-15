import { courseStateDecision, normalizeStateCode } from './course-state-gate.mjs';

export const COURSE_STATE_BLOCK_REASON = 'course_state_blocked';

function clip(value, max = 200) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

export function orderSnapshottedState(order) {
  return normalizeStateCode(order?.courtOrderState);
}

export function orderMatchesCourseState(order, courseId, state) {
  if (!order || typeof courseId !== 'string' || order.course?.id !== courseId) return false;
  const code = normalizeStateCode(state);
  return Boolean(code) && orderSnapshottedState(order) === code;
}

// Paid enrollments stay paid. A matching unpaid order is cancelled. An order
// already flagged for refund keeps its payment record.
export function paymentAccessDenied(order, rules) {
  if (!order || order.paid === true) return false;
  if (order.cancelReason === COURSE_STATE_BLOCK_REASON) return true;
  return courseStateDecision(rules, order.course?.id, order.courtOrderState).blocked === true;
}

export function stripeExpireAlreadyClosed(error) {
  const message = String(error?.raw?.message || error?.message || '');
  if (/status of `(?:complete|expired)`/i.test(message)) return true;
  if (/already expired/i.test(message)) return true;
  if (/only checkout sessions with a status of `open` can be expired/i.test(message)) return true;
  return false;
}

export function paymentIntentReference(session) {
  const intent = session?.payment_intent;
  if (typeof intent === 'string') return clip(intent);
  if (intent && typeof intent.id === 'string') return clip(intent.id);
  return null;
}

export function recordBlockedPayment(order, payment, now = new Date().toISOString()) {
  if (!order || order.paid === true) return { changed: false };
  if (order.status === 'refund_needed' && order.refundNeeded === true) return { changed: false };
  const reference = clip(payment?.reference);
  const sessionId = clip(payment?.sessionId);
  const method = payment?.method === 'zelle' || payment?.method === 'stripe' || payment?.method === 'paypal'
    ? payment.method
    : (typeof order.method === 'string' ? order.method : null);
  order.blockedPayment = {
    method,
    reference,
    sessionId,
    amount: Number.isInteger(payment?.amount) ? payment.amount : (Number.isInteger(order.amount) ? order.amount : null),
    receivedAt: now,
  };
  if (reference) order.receivedReference = reference;
  if (method === 'paypal' && reference) order.paypalCapture = reference;
  order.status = 'refund_needed';
  order.refundNeeded = true;
  if (!order.refundNeededAt) order.refundNeededAt = now;
  if (!order.cancelReason) order.cancelReason = COURSE_STATE_BLOCK_REASON;
  return { changed: true };
}

export function logCourseStateRefundNeeded(order, log = console.error) {
  log(JSON.stringify({
    event: 'course_state_refund_needed',
    orderId: typeof order?.id === 'string' ? order.id : null,
    courseId: typeof order?.course?.id === 'string' ? order.course.id : null,
    state: orderSnapshottedState(order),
    method: typeof order?.method === 'string' ? order.method : null,
    amount: Number.isInteger(order?.amount) ? order.amount : null,
  }));
}

function expireFailureCode(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  return /^[A-Za-z0-9_.:-]{1,40}$/.test(code) ? code : 'expire_failed';
}

export async function enforceBlockedCourseOrders(orders, rule, {
  expireSession,
  now = new Date().toISOString(),
  log = console.error,
  afterCancel,
} = {}) {
  const counts = {
    cancelled: 0,
    alreadyCancelled: 0,
    zelleCancelled: 0,
    stripeExpired: 0,
    stripeExpireTolerated: 0,
    stripeExpireFailed: 0,
  };
  const courseId = rule?.courseId;
  const state = normalizeStateCode(rule?.state);
  if (rule?.status !== 'blocked' || typeof courseId !== 'string' || !state) return counts;
  const stripeTargets = [];
  for (const order of Object.values(orders || {})) {
    if (!orderMatchesCourseState(order, courseId, state) || order.paid === true) continue;
    if (order.refundNeeded === true || order.status === 'refund_needed') continue;
    if (order.status === 'cancelled' && order.cancelReason === COURSE_STATE_BLOCK_REASON) {
      counts.alreadyCancelled += 1;
      if (order.method === 'stripe' && typeof order.checkout === 'string' && order.checkout) stripeTargets.push(order);
      continue;
    }
    order.status = 'cancelled';
    order.cancelReason = COURSE_STATE_BLOCK_REASON;
    if (!order.cancelledAt) order.cancelledAt = now;
    counts.cancelled += 1;
    if (order.method === 'zelle') counts.zelleCancelled += 1;
    if (order.method === 'stripe' && typeof order.checkout === 'string' && order.checkout) stripeTargets.push(order);
  }
  if (counts.cancelled > 0 && typeof afterCancel === 'function') afterCancel();
  for (const order of stripeTargets) {
    if (typeof expireSession !== 'function') {
      counts.stripeExpireFailed += 1;
      log(JSON.stringify({
        event: 'stripe_session_expire_failed',
        orderId: order.id,
        courseId,
        state,
        code: 'stripe_unconfigured',
      }));
      continue;
    }
    try {
      await expireSession(order.checkout);
      counts.stripeExpired += 1;
    } catch (error) {
      if (stripeExpireAlreadyClosed(error)) {
        counts.stripeExpireTolerated += 1;
        continue;
      }
      counts.stripeExpireFailed += 1;
      log(JSON.stringify({
        event: 'stripe_session_expire_failed',
        orderId: order.id,
        courseId,
        state,
        code: expireFailureCode(error),
      }));
    }
  }
  return counts;
}

// Rule write commits first. Checkout expiration runs after that save and cannot
// roll the rule back. File and Postgres orders both live on the request snapshot.
export async function saveBlockedCourseRule(body, { writeRule, orders, expireSession, save, now, log }) {
  const result = await writeRule(body);
  if (!result || result.error || result.status !== 'blocked') return result;
  const enforcement = await enforceBlockedCourseOrders(orders, result, {
    expireSession,
    now,
    log,
    afterCancel: save,
  });
  return { ...result, enforcement };
}

export function zelleReferenceTaken(orders, orderId, reference) {
  if (!reference) return false;
  return Object.values(orders || {}).some(order => {
    if (!order || order.id === orderId || order.method !== 'zelle') return false;
    if (order.paid !== true && order.refundNeeded !== true) return false;
    return order.reference === reference || order.receivedReference === reference;
  });
}

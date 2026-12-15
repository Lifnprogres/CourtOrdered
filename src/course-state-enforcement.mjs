import { courseStateDecision, normalizeStateCode } from './course-state-gate.mjs';
import { isWithdrawnCourse, withdrawnCourseIds } from './unsellable-courses.mjs';

export const COURSE_STATE_BLOCK_REASON = 'course_state_blocked';
export const WITHDRAWN_SALE_REASON = 'sale_withdrawn';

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
  if (!order.cancelReason) {
    order.cancelReason = payment?.cancelReason === WITHDRAWN_SALE_REASON
      ? WITHDRAWN_SALE_REASON
      : COURSE_STATE_BLOCK_REASON;
  }
  return { changed: true };
}

export function unpaidSaleWithdrawn(order) {
  if (!order || order.paid === true) return false;
  if (order.cancelReason === WITHDRAWN_SALE_REASON) return true;
  return isWithdrawnCourse(order.course?.id);
}

export function customerComingSoon(order) {
  if (!unpaidSaleWithdrawn(order) || order.cancelReason !== WITHDRAWN_SALE_REASON) return false;
  return order.status === 'cancelled' || order.status === 'refund_needed' || order.refundNeeded === true;
}

export function logWithdrawnRefundNeeded(order, log = console.error) {
  log(JSON.stringify({
    event: 'unsellable_course_refund_needed',
    orderId: typeof order?.id === 'string' ? order.id : null,
    courseId: typeof order?.course?.id === 'string' ? order.course.id : null,
    method: typeof order?.method === 'string' ? order.method : null,
    amount: Number.isInteger(order?.amount) ? order.amount : null,
  }));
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

export function customerCourseStateBlock(order) {
  if (order?.cancelReason !== COURSE_STATE_BLOCK_REASON) return null;
  if (order.status !== 'cancelled' && order.status !== 'refund_needed' && order.refundNeeded !== true) return null;
  const state = orderSnapshottedState(order);
  if (!state) return null;
  return { courtOrderState: state };
}

export function cancelUnpaidOrders(orders, rule, now = new Date().toISOString()) {
  const counts = { cancelled: 0, alreadyCancelled: 0, zelleCancelled: 0 };
  const sessionIds = [];
  const courseId = rule?.courseId;
  const state = normalizeStateCode(rule?.state);
  if (rule?.status !== 'blocked' || typeof courseId !== 'string' || !state) {
    return { changed: false, counts, sessionIds, courseId: null, state: null };
  }
  for (const order of Object.values(orders || {})) {
    if (!orderMatchesCourseState(order, courseId, state) || order.paid === true) continue;
    if (order.refundNeeded === true || order.status === 'refund_needed') continue;
    const checkout = order.method === 'stripe' && typeof order.checkout === 'string' && order.checkout ? order.checkout : null;
    if (order.status === 'cancelled' && order.cancelReason === COURSE_STATE_BLOCK_REASON) {
      counts.alreadyCancelled += 1;
      if (checkout) sessionIds.push({ orderId: order.id, checkout });
      continue;
    }
    order.status = 'cancelled';
    order.cancelReason = COURSE_STATE_BLOCK_REASON;
    if (!order.cancelledAt) order.cancelledAt = now;
    counts.cancelled += 1;
    if (order.method === 'zelle') counts.zelleCancelled += 1;
    if (checkout) sessionIds.push({ orderId: order.id, checkout });
  }
  return { changed: counts.cancelled > 0, counts, sessionIds, courseId, state };
}

export async function expireCheckoutSessions(targets, { expireSession, log = console.error, courseId, state } = {}) {
  const counts = { stripeExpired: 0, stripeExpireTolerated: 0, stripeExpireFailed: 0 };
  for (const target of targets || []) {
    if (typeof expireSession !== 'function') {
      counts.stripeExpireFailed += 1;
      log(JSON.stringify({
        event: 'stripe_session_expire_failed',
        orderId: target.orderId,
        courseId,
        state,
        code: 'stripe_unconfigured',
      }));
      continue;
    }
    try {
      await expireSession(target.checkout);
      counts.stripeExpired += 1;
    } catch (error) {
      if (stripeExpireAlreadyClosed(error)) {
        counts.stripeExpireTolerated += 1;
        continue;
      }
      counts.stripeExpireFailed += 1;
      log(JSON.stringify({
        event: 'stripe_session_expire_failed',
        orderId: target.orderId,
        courseId,
        state,
        code: expireFailureCode(error),
      }));
    }
  }
  return counts;
}

export async function enforceBlockedCourseOrders(orders, rule, {
  expireSession,
  now = new Date().toISOString(),
  log = console.error,
  afterCancel,
} = {}) {
  const cancelled = cancelUnpaidOrders(orders, rule, now);
  if (cancelled.changed && typeof afterCancel === 'function') afterCancel();
  const stripe = await expireCheckoutSessions(cancelled.sessionIds, {
    expireSession, log, courseId: cancelled.courseId, state: cancelled.state,
  });
  return { ...cancelled.counts, ...stripe };
}

// Persist the rule and the cancellations first. Stripe expiration is best-effort
// and runs only after that save. On Postgres, respondAfterCommit runs it after
// the snapshot transaction commits and the connection is released.
export async function applyCourseStateBlock({
  writeRule,
  orders,
  save,
  expireSession,
  respondAfterCommit,
  now,
  log,
}) {
  const result = await writeRule();
  if (!result || result.error || result.status !== 'blocked') return { deferred: false, body: result };
  const cancelled = cancelUnpaidOrders(orders, result, now);
  if (cancelled.changed && typeof save === 'function') save();
  const finish = async () => {
    const stripe = await expireCheckoutSessions(cancelled.sessionIds, {
      expireSession,
      log,
      courseId: cancelled.courseId,
      state: cancelled.state,
    });
    return { ...result, enforcement: { ...cancelled.counts, ...stripe } };
  };
  if (typeof respondAfterCommit === 'function' && respondAfterCommit(finish)) return { deferred: true };
  return { deferred: false, body: await finish() };
}

export async function saveBlockedCourseRule(body, { writeRule, orders, expireSession, save, now, log }) {
  const applied = await applyCourseStateBlock({
    writeRule: () => writeRule(body),
    orders,
    save,
    expireSession,
    now,
    log,
    respondAfterCommit: () => false,
  });
  return applied.body;
}

export function cancelUnpaidWithdrawnOrders(orders, ids = withdrawnCourseIds, now = new Date().toISOString()) {
  const idSet = ids instanceof Set ? ids : new Set(ids || []);
  const counts = { cancelled: 0, alreadyCancelled: 0, zelleCancelled: 0 };
  const sessionIds = [];
  for (const order of Object.values(orders || {})) {
    const courseId = order?.course?.id;
    if (!isWithdrawnCourse(courseId) || !idSet.has(courseId) || order.paid === true) continue;
    if (order.refundNeeded === true || order.status === 'refund_needed') continue;
    const checkout = order.method === 'stripe' && typeof order.checkout === 'string' && order.checkout ? order.checkout : null;
    if (order.status === 'cancelled' && order.cancelReason === WITHDRAWN_SALE_REASON) {
      counts.alreadyCancelled += 1;
      if (checkout) sessionIds.push({ orderId: order.id, checkout });
      continue;
    }
    if (order.status === 'cancelled') continue;
    order.status = 'cancelled';
    order.cancelReason = WITHDRAWN_SALE_REASON;
    if (!order.cancelledAt) order.cancelledAt = now;
    counts.cancelled += 1;
    if (order.method === 'zelle') counts.zelleCancelled += 1;
    if (checkout) sessionIds.push({ orderId: order.id, checkout });
  }
  return { changed: counts.cancelled > 0, counts, sessionIds };
}

// Persist cancellations first. Stripe expiration runs only after `change` commits.
export async function withdrawUnsellableOpenOrders(change, {
  ids = withdrawnCourseIds,
  now = new Date().toISOString(),
  expireSession,
  log = console.error,
} = {}) {
  let sessionIds = [];
  let counts = { cancelled: 0, alreadyCancelled: 0, zelleCancelled: 0 };
  await change(async snapshot => {
    const cancelled = cancelUnpaidWithdrawnOrders(snapshot?.orders, ids, now);
    sessionIds = cancelled.sessionIds;
    counts = cancelled.counts;
    if (!cancelled.changed) return false;
  });
  const stripe = await expireCheckoutSessions(sessionIds, { expireSession, log });
  return { ...counts, ...stripe };
}

export function zelleReferenceTaken(orders, orderId, reference) {
  if (!reference) return false;
  return Object.values(orders || {}).some(order => {
    if (!order || order.id === orderId || order.method !== 'zelle') return false;
    if (order.paid !== true && order.refundNeeded !== true) return false;
    return order.reference === reference || order.receivedReference === reference;
  });
}

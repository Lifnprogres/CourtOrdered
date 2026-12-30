import { courseStateDecision, normalizeStateCode } from './course-state-gate.mjs';
import { isWithdrawnCourse, withdrawnCourseIds } from './unsellable-courses.mjs';

export const COURSE_STATE_BLOCK_REASON = 'course_state_blocked';
export const WITHDRAWN_SALE_REASON = 'sale_withdrawn';
export const DUPLICATE_PAYMENT_REASON = 'duplicate_payment';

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
    receivedAt: payment?.receivedAt || now,
  };
  if (reference) order.receivedReference = reference;
  if (method === 'paypal' && reference) order.paypalCapture = reference;
  order.status = 'refund_needed';
  order.refundNeeded = true;
  if (!order.refundNeededAt) order.refundNeededAt = now;
  if (!order.cancelReason) {
    order.cancelReason = [WITHDRAWN_SALE_REASON, DUPLICATE_PAYMENT_REASON].includes(payment?.cancelReason)
      ? payment.cancelReason
      : COURSE_STATE_BLOCK_REASON;
  }
  return { changed: true };
}

// An order opened before the court order state was asked can still be paid by card, PayPal or Zelle.
// Keep the payment on the order and the course closed until the buyer declares the state.
export function holdStatelessPayment(order, payment, { now = new Date().toISOString(), log = console.error } = {}) {
  if (!order || order.paid === true || order.heldPayment || order.refundNeeded === true) return false;
  if (order.course?.demo === true || normalizeStateCode(order.courtOrderState)) return false;
  order.heldPayment = {
    method: payment?.method || order.method, reference: clip(payment?.reference), sessionId: clip(payment?.sessionId),
    amount: Number.isInteger(payment?.amount) ? payment.amount : order.amount, receivedAt: now,
  };
  log(JSON.stringify({ event: 'payment_waiting_for_court_state', orderId: order.id, courseId: order.course?.id, method: order.heldPayment.method, amount: order.heldPayment.amount }));
  return true;
}

// A further payment on an order that is already flagged for a refund, for example a second bank transfer.
// Keep every distinct reference so staff can refund each one. The same payment reported again changes nothing.
export function keepLaterPayment(order, payment, { now = new Date().toISOString(), log = console.error } = {}) {
  if (!order || order.paid === true || order.refundNeeded !== true) return false;
  const reference = clip(payment?.reference), sessionId = clip(payment?.sessionId);
  if (!reference && !sessionId) return false;
  const same = known => known && ((reference && known.reference === reference) || (sessionId && known.sessionId === sessionId));
  if (order.receivedReference === reference || same(order.blockedPayment) || (order.laterPayments || []).some(same)) return false;
  const method = payment?.method || order.method;
  order.laterPayments = [...(order.laterPayments || []), {
    method, reference, sessionId, amount: Number.isInteger(payment?.amount) ? payment.amount : null, receivedAt: payment?.receivedAt || now,
  }];
  log(JSON.stringify({ event: 'later_payment_refund_needed', orderId: order.id, courseId: order.course?.id, method, count: order.laterPayments.length }));
  return true;
}

// Two orders can belong to one court order unless each names a different state.
// An older paid copy with no recorded state counts for every state. Only the owner can settle which
// court order it was for; the buyer's word alone never opens a second payment.
function sameCourtOrder(a, b) {
  const one = orderSnapshottedState(a), two = orderSnapshottedState(b);
  return !one || !two || one === two;
}

// An order the buyer could still pay, whichever payment method it uses.
export function stillPayable(order) {
  if (!order || order.paid === true || order.refundNeeded === true || order.course?.demo === true) return false;
  return order.method === 'zelle' ? order.cancelReason !== 'course_state_blocked' : !order.cancelReason && order.status !== 'cancelled';
}

// Unpaid orders a new request may continue: the same state first, then one that never named a state.
// An unpaid order for another state is a different court order. It is never renamed.
// orders: the ones this payment method can continue (none for PayPal, which always starts a new order).
// payable: every order for this course the buyer could still pay, by any method. When several of them never
// named a state there is no safe choice, so ambiguous is true: nothing is picked and nothing new is started.
export function reusableOrders(orders, state, payable) {
  const code = normalizeStateCode(state);
  const same = code ? orders.filter(order => orderSnapshottedState(order) === code) : [];
  if (same.length) return { orders: same, ambiguous: false };
  const unnamed = list => list.filter(order => !orderSnapshottedState(order));
  return unnamed(payable).length > 1 ? { orders: [], ambiguous: true } : { orders: unnamed(orders), ambiguous: false };
}
export const UNCLEAR_UNPAID_ORDERS = "You have more than one unpaid order for this course, and they don't show a state. Nothing new was charged. Email support@courtordered.me so we can sort them out before you pay.";

// Another order that already gives this buyer the same course for the same court order state.
// Two orders that name different states can be two court orders, so they are not duplicates.
export function paidSibling(orders, order) {
  if (!order?.user || !order.course?.id || order.course.demo === true) return null;
  return Object.values(orders || {}).find(other => other && other.id !== order.id && other.paid === true &&
    other.user === order.user && other.course?.id === order.course.id && sameCourtOrder(order, other)) || null;
}

// A second payment for a course the buyer already has never opens a second copy.
// Keep its reference and flag it for staff to refund. Safe to call again.
export function recordDuplicatePayment(order, payment, { now = new Date().toISOString(), log = console.error } = {}) {
  const { changed } = recordBlockedPayment(order, { ...payment, cancelReason: DUPLICATE_PAYMENT_REASON }, now);
  if (order?.refundNeeded === true) delete order.heldPayment;
  if (changed) log(JSON.stringify({ event: 'duplicate_payment_refund_needed', orderId: order.id, courseId: order.course?.id, method: order.blockedPayment.method, amount: order.blockedPayment.amount }));
  return changed;
}

// Once one order is paid, any other payment still waiting for the same course is a duplicate.
export function flagWaitingDuplicates(orders, paid, options) {
  let changed = false;
  if (paid?.paid !== true) return changed;
  for (const order of Object.values(orders || {})) {
    if (!order?.heldPayment || order.paid === true || order.id === paid.id) continue;
    if (order.user !== paid.user || order.course?.id !== paid.course?.id || !sameCourtOrder(order, paid)) continue;
    if (recordDuplicatePayment(order, order.heldPayment, options)) changed = true;
  }
  return changed;
}

// The payments on a flagged order that staff have not sent back yet, oldest first.
export function refundDue(order) {
  if (!order || order.paid === true || order.refundNeeded !== true) return [];
  const first = order.blockedPayment || { reference: order.receivedReference };
  const sent = new Set((order.refundsSent || []).map(item => item.payment));
  return [first, ...(order.laterPayments || [])].map(payment => ({
    payment: clip(payment.reference) || clip(payment.sessionId) || order.id,
    reference: clip(payment.reference) || clip(payment.sessionId),
    amount: Number.isInteger(payment.amount) ? payment.amount : order.amount,
  })).filter(item => !sent.has(item.payment));
}

// Record that staff sent one of those payments back. The order stays flagged, so it can never be opened or paid,
// its bank reference stays used, and a further payment on it asks for its own refund.
export function recordRefundSent(order, { payment, reference, by }, now = new Date().toISOString()) {
  const due = refundDue(order).find(item => item.payment === payment);
  const sentAs = clip(reference);
  if (!due || !sentAs) return false;
  order.refundsSent = [...(order.refundsSent || []), { payment: due.payment, amount: due.amount, reference: sentAs, refundedAt: now, by }];
  return true;
}

export function customerDuplicatePayment(order) {
  return order?.paid !== true && order?.refundNeeded === true && order.cancelReason === DUPLICATE_PAYMENT_REASON;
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
    if (order.heldPayment) {
      // Already paid for: this needs a refund, not a silent cancellation.
      recordBlockedPayment(order, { ...order.heldPayment, cancelReason: WITHDRAWN_SALE_REASON }, now);
      delete order.heldPayment;
      logWithdrawnRefundNeeded(order);
      counts.cancelled += 1;
      continue;
    }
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
    if (order.paid !== true && order.refundNeeded !== true && !order.heldPayment) return false;
    return order.reference === reference || order.receivedReference === reference || (order.laterPayments || []).some(later => later.reference === reference);
  });
}

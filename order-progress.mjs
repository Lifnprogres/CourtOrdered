import { creditRecordedListening } from './recorded-timing.mjs';
import { publicCertificate, storedCaseNumber } from './src/certificate-public.mjs';
import { customerComingSoon, customerCourseStateBlock, customerDuplicatePayment, orderSnapshottedState } from './src/course-state-enforcement.mjs';
import { regulatedDisplayLabel } from './src/eligibility.mjs';

export function publicRefund(refund) {
  if (!refund) return undefined;
  const { evidence, evidenceId, ...safe } = refund;
  return { ...safe, evidenceName: refund.evidenceName || evidence?.name };
}

export function orderCompleted(order) {
  return order.index >= order.course.lessons.length;
}

export function lessonRequiredSeconds(order) {
  return order.course.demo ? 15 : order.course.lessons[order.index]?.minutes * 60 || 0;
}

export function publicOrderSummary(order) {
  const lessons = order.course.lessons;
  const required = lessonRequiredSeconds(order);
  const block = customerCourseStateBlock(order);
  const comingSoon = !block && customerComingSoon(order);
  const courtOrderState = order.course.demo || comingSoon ? null : orderSnapshottedState(order);
  return {
    id: order.id,
    courseId: order.course.id,
    ...(courtOrderState ? { courtOrderState } : {}),
    title: regulatedDisplayLabel(order.course.title),
    hours: order.course.hours,
    category: regulatedDisplayLabel(order.course.category),
    demo: order.course.demo,
    progress: orderCompleted(order) ? 100 : Math.min(99, Math.floor(100 * (order.index + (order.elapsed / (required || 1))) / lessons.length)),
    paid: order.paid,
    method: order.method,
    ...(order.heldPayment ? { courtStateNeeded: true } : {}),
    ...(customerDuplicatePayment(order) ? { duplicatePayment: true } : {}),
    ...(block ? { courseStateBlocked: true, courtOrderState: block.courtOrderState } : {}),
    ...(comingSoon ? { comingSoon: true, ...(order.refundNeeded === true ? { paymentReceived: true } : {}) } : {}),
    amount: block || comingSoon ? undefined : order.amount,
    totalLessons: lessons.length,
    completedLessons: order.index,
    currentLessonTitle: order.paid ? lessons[order.index]?.title : undefined,
    currentLessonTitleEs: order.paid ? lessons[order.index]?.es?.title : undefined,
    titleEs: order.course.titleEs,
    lastActivity: Math.max(order.lastActivity || 0, order.last || 0),
    completedMinutes: lessons.slice(0, order.index).reduce((sum, lesson) => sum + lesson.minutes, 0),
    refund: publicRefund(order.refund),
    completed: orderCompleted(order),
    cert: publicCertificate(order.cert),
    caseNumber: storedCaseNumber(order.caseNumber),
  };
}

export function applyOrderTick(order, body, now = Date.now()) {
  const next = structuredClone(order);
  if (!next.paid || next.cert || orderCompleted(next)) return { order: next, changed: false };
  const report = body?.recorded;
  if (report) {
    const lesson = next.course.lessons[next.index];
    const tracks = report.language === 'es' ? lesson?.es?.narration : lesson?.narration;
    const changed = !next.course.demo && ['female', 'male', 'googleFemale'].includes(report.voice) &&
      typeof tracks?.[report.voice] === 'string' &&
      creditRecordedListening(next, report, lessonRequiredSeconds(next), now);
    return { order: next, changed: Boolean(changed) };
  }
  if (next.recordedTiming) {
    delete next.recordedTiming;
    next.last = now;
    return { order: next, changed: true };
  }
  const delta = now - next.last;
  if (delta >= 4000) {
    if (delta <= 10000) {
      next.elapsed = Math.min(lessonRequiredSeconds(next), next.elapsed + Math.floor(Math.min(delta, 5000) / 1000));
    }
    next.last = now;
    return { order: next, changed: true };
  }
  return { order: next, changed: false };
}

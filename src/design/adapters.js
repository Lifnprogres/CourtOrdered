const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = cents => currency.format(Number(cents || 0) / 100);

export function clientOrder(order) {
  const blocked = order.courseStateBlocked === true;
  const comingSoon = order.comingSoon === true && !blocked;
  const duplicate = order.duplicatePayment === true;
  return {
    id: order.id, category: order.category, courseTitle: order.title, purchasedHours: order.hours,
    status: blocked ? 'course_state_blocked' : comingSoon ? 'coming_soon' : duplicate ? 'duplicate_payment' : (order.cert || order.completed) ? 'completed' : order.paid ? 'in_progress' : 'pending_payment',
    completedLessons: order.completedLessons, totalLessons: order.totalLessons, progressPercent: order.progress,
    courseTitleEs: order.titleEs, currentLessonTitle: order.currentLessonTitle, currentLessonTitleEs: order.currentLessonTitleEs,
    completedMinutes: order.completedMinutes ?? 0, amountDue: blocked || comingSoon ? undefined : money(order.amount),
    courtOrderState: order.courtOrderState,
    courtStateNeeded: order.courtStateNeeded === true, paymentReceived: order.paymentReceived === true, demo: order.demo, method: order.method, refundStatus: order.refund?.status,
    completedDate: order.cert?.date, certificateId: order.cert?.id,
  };
}

export function certificateFromApi(cert, extra = {}) {
  return {
    id: cert.id, courseTitle: cert.title, clientName: cert.name, hoursCompleted: cert.hours,
    completionDate: cert.date, verificationCode: cert.id, demo: cert.demo,
    courseTitleEs: cert.titleEs || extra.titleEs, language: cert.language,
    category: extra.category, caseNumber: extra.caseNumber || null, orderId: extra.orderId, courtOrderState: extra.courtOrderState,
  };
}

export function adminCourseFromApi(course) {
  const lessons = Array.isArray(course.lessons) ? course.lessons : null;
  const narrationFlags = course.pendingRevision?.narration;
  const summary = {
    ...course, price: (course.priceCents ?? course.hours * 100) / 100,
    language: course.language || 'English',
    availability: course.salesPaused ? 'Unavailable' : 'Available',
    lessonsLoaded: Boolean(lessons),
    pendingVersion: Number.isInteger(course.pendingVersion) ? course.pendingVersion : null,
    revisionPending: Boolean(course.pendingVersion || course.pendingRevision),
    narrationAttention: course.narrationAttention === true || (Array.isArray(narrationFlags) && narrationFlags.some(flag => flag.status === 'rerecord')),
    lessonCount: lessons ? lessons.length : (Number(course.lessonCount) || 0),
    hasSpanishLessons: lessons
      ? lessons.some(lesson => lesson?.es)
      : course.hasSpanishLessons === true,
  };
  if (!lessons) {
    delete summary.lessons;
    return summary;
  }
  summary.lessons = lessons.map((lesson, index) => ({
    ...lesson, id: lesson.id || 'lesson-' + index, requiredMinutes: lesson.minutes,
    readingText: lesson.text, narrationTitle: lesson.narrationTitle || '',
    narrationScript: lesson.narrationScript || '',
    checkpoint: { question: lesson.question, options: lesson.options, correctIndex: lesson.correct },
  }));
  return summary;
}

export function adminCourseToApi(course) {
  const {
    availability, price, lessons, lessonsLoaded, revisionPending, pendingVersion, narrationAttention,
    lessonCount, lessonMinutes, pendingRevision, pendingLessonCount, version, contentHash, hasSpanishLessons, ...fields
  } = course;
  if (!Array.isArray(lessons)) throw new Error('Open the course before saving it.');
  return {
    ...fields, id: fields.id || 'course-' + crypto.randomUUID(), title: fields.title.trim(),
    salesPaused: availability === 'Unavailable', priceCents: Math.round(Number(price) * 100),
    lessons: (lessons || []).map(lesson => {
      const { requiredMinutes, readingText, checkpoint, ...rest } = lesson;
      return { ...rest, title: lesson.title.trim(), minutes: Number(requiredMinutes), text: readingText, question: checkpoint.question, options: checkpoint.options, correct: checkpoint.correctIndex };
    }),
  };
}

export const revisionSavedWhileRefreshing = 'Saved. The admin is refreshing; reload in a minute.';

export async function commitRevisionRefresh(result, refresh) {
  try {
    await refresh();
    return result;
  } catch {
    const saved = result && typeof result === 'object' ? result : {};
    return { ...saved, refreshPending: true };
  }
}

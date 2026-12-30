import { hasSpanishLessonsSql, courseHasSpanishLessons } from './course-library.mjs';
import { lessonRequiredSeconds, orderCompleted, publicRefund } from './order-progress.mjs';
import { refundDue } from './src/course-state-enforcement.mjs';

// Read-only admin payloads. The HTTP JSON is built here so the file store and
// the targeted Postgres reads share one shape. Postgres never selects the whole
// snapshot row for these routes.

const table = 'courtordered_state';

const slimOrderValue = `(
  CASE
    WHEN jsonb_typeof(purchase.value #> '{course,lessons}') = 'array'
    THEN jsonb_set(
      purchase.value,
      '{course,lessons}',
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('minutes', lesson.value -> 'minutes') ORDER BY lesson.ord)
        FROM jsonb_array_elements(purchase.value #> '{course,lessons}') WITH ORDINALITY AS lesson(value, ord)
      ), '[]'::jsonb)
    )
    ELSE purchase.value
  END
) #- '{refund,evidence,data}'`;

const ordersAgg = `(
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('key', purchase.key, 'value', ${slimOrderValue})
    ORDER BY purchase.ord
  ), '[]'::jsonb)
  FROM jsonb_each(COALESCE(snapshot -> 'orders', '{}'::jsonb)) WITH ORDINALITY AS purchase(key, value, ord)
)`;

const usersAgg = `(
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', usr.key,
    'name', usr.value -> 'name',
    'has_name', usr.value ? 'name',
    'email', usr.value -> 'email',
    'has_email', usr.value ? 'email'
  ) ORDER BY usr.ord), '[]'::jsonb)
  FROM jsonb_each(COALESCE(snapshot -> 'users', '{}'::jsonb)) WITH ORDINALITY AS usr(key, value, ord)
)`;

// Fields copied onto an admin course summary. Lesson bodies stay out of this list.
export const courseSummaryFields = [
  'id', 'title', 'titleEs', 'category', 'hours', 'priceCents', 'published',
  'reviewed', 'salesPaused', 'demo', 'language', 'description', 'icon', 'color',
];

const courseSummarySql = `jsonb_strip_nulls(jsonb_build_object(
    ${courseSummaryFields.map(field => `'${field}', course.value -> '${field}'`).join(',\n    ')},
    'lessonCount', CASE
      WHEN jsonb_typeof(course.value -> 'lessons') = 'array'
      THEN to_jsonb(jsonb_array_length(course.value -> 'lessons'))
      ELSE '0'::jsonb
    END,
    'hasSpanishLessons', ${hasSpanishLessonsSql(`course.value -> 'lessons'`)}
  ))`;

export const adminHomeSql = `SELECT
  CASE
    WHEN course_library = 'external' THEN COALESCE((
      SELECT jsonb_object_agg(
        stored.id,
        CASE
          WHEN stored.summary ? 'hasSpanishLessons' THEN stored.summary
          ELSE stored.summary || jsonb_build_object(
            'hasSpanishLessons', ${hasSpanishLessonsSql(`version.body -> 'lessons'`)}
          )
        END
      )
      FROM courses AS stored
      LEFT JOIN course_versions AS version
        ON version.course_id = stored.id AND version.version = stored.live_version
    ), '{}'::jsonb)
    ELSE COALESCE((
      SELECT jsonb_object_agg(
        catalog.key,
        CASE
          WHEN stored.pending_version IS NULL THEN catalog.summary
          ELSE catalog.summary || jsonb_build_object(
            'pendingVersion', stored.pending_version,
            'narrationAttention', COALESCE(stored.summary -> 'narrationAttention', 'false'::jsonb)
          )
        END
      )
      FROM (
        SELECT course.key, ${courseSummarySql} AS summary
        FROM jsonb_each(COALESCE(snapshot -> 'courses', '{}'::jsonb)) AS course(key, value)
      ) AS catalog
      LEFT JOIN courses AS stored ON stored.id = catalog.key
    ), '{}'::jsonb)
  END AS courses,
  ${ordersAgg} AS orders,
  ${usersAgg} AS users
FROM ${table}
WHERE id = 1`;

// One course, including lessons. Admin only, and only after a summary list.
export const adminCourseSql = `SELECT snapshot #> ARRAY['courses', $1::text] AS course
FROM ${table}
WHERE id = 1`;

export function validAdminCourseId(id) {
  return typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id);
}

const courseUiFields = ['lessonCount', 'hasSpanishLessons', 'price', 'availability'];

// Summary rows omit lessons. An empty lesson list is rejected for any existing
// course that already has lessons, published or not. A course with no stored
// lessons may still be saved empty.
export function courseForSave(body, existing) {
  const course = { ...(body && typeof body === 'object' ? body : {}) };
  for (const field of courseUiFields) delete course[field];
  const liveLessons = Array.isArray(existing?.lessons) ? existing.lessons.length : 0;
  if (liveLessons > 0 && (!Array.isArray(course.lessons) || course.lessons.length === 0)) return null;
  return course;
}

export function courseSummary(course) {
  const summary = {};
  if (course && typeof course === 'object') {
    for (const field of courseSummaryFields) {
      if (Object.hasOwn(course, field)) summary[field] = course[field];
    }
  }
  const lessons = Array.isArray(course?.lessons) ? course.lessons : null;
  summary.lessonCount = lessons
    ? lessons.length
    : (Number.isInteger(course?.lessonCount) && course.lessonCount >= 0 ? course.lessonCount : 0);
  summary.hasSpanishLessons = courseHasSpanishLessons(course);
  if (Number.isInteger(course?.pendingVersion)) summary.pendingVersion = course.pendingVersion;
  if (course?.narrationAttention === true) summary.narrationAttention = true;
  if (course?.pendingRevision && typeof course.pendingRevision === 'object') {
    const flags = course.pendingRevision.narration;
    summary.pendingRevision = Array.isArray(flags) ? { narration: flags } : {};
    if (Array.isArray(course.pendingRevision.lessons)) summary.pendingLessonCount = course.pendingRevision.lessons.length;
  } else if (Number.isInteger(course?.pendingLessonCount)) {
    summary.pendingLessonCount = course.pendingLessonCount;
  }
  return summary;
}

export function adminCourseFromRow(row) {
  const course = row?.course;
  return course && typeof course === 'object' && !Array.isArray(course) ? course : null;
}

export const adminSupportSql = `SELECT
  (
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('key', thread.key, 'value', thread.value)
      ORDER BY thread.ord
    ), '[]'::jsonb)
    FROM jsonb_each(COALESCE(snapshot -> 'supportThreads', '{}'::jsonb)) WITH ORDINALITY AS thread(key, value, ord)
  ) AS threads,
  ${usersAgg} AS users
FROM ${table}
WHERE id = 1`;

export const adminReportSql = `SELECT
  ${ordersAgg} AS orders,
  (
    SELECT count(*)::int
    FROM jsonb_object_keys(COALESCE(snapshot -> 'users', '{}'::jsonb))
  ) AS students
FROM ${table}
WHERE id = 1`;

export const adminFeedbackSql = `SELECT
  CASE
    WHEN course_library = 'external' THEN EXISTS (SELECT 1 FROM courses WHERE id = $1)
    ELSE (COALESCE(snapshot -> 'courses', '{}'::jsonb) ? $1)
  END AS course_exists,
  (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'paid', purchase.value -> 'paid',
      'courseId', purchase.value #>> '{course,id}',
      'feedback', purchase.value -> 'feedback'
    ) ORDER BY purchase.ord), '[]'::jsonb)
    FROM jsonb_each(COALESCE(snapshot -> 'orders', '{}'::jsonb)) WITH ORDINALITY AS purchase(key, value, ord)
  ) AS orders
FROM ${table}
WHERE id = 1`;

export const adminRefundSql = `SELECT
  (snapshot #> ARRAY['orders', $1::text]) IS NOT NULL AS present,
  CASE
    WHEN NULLIF(snapshot #>> ARRAY['orders', $1::text, 'refund', 'evidenceId'], '') IS NOT NULL
    THEN (snapshot #> ARRAY['orders', $1::text, 'refund']) - 'evidence'
    ELSE snapshot #> ARRAY['orders', $1::text, 'refund']
  END AS refund
FROM ${table}
WHERE id = 1`;

export const adminEvidenceSql = `SELECT EXISTS (
  SELECT 1
  FROM jsonb_each(COALESCE(snapshot -> 'orders', '{}'::jsonb)) AS purchase
  WHERE purchase.value #>> '{refund,status}' = 'requested'
    AND purchase.value #>> '{refund,evidenceId}' = $1
) AS owned
FROM ${table}
WHERE id = 1`;

function objectFromEntries(entries) {
  const object = {};
  for (const entry of entries || []) {
    if (!entry || typeof entry.key !== 'string') continue;
    object[entry.key] = entry.value;
  }
  return object;
}

function usersFromRows(rows) {
  const users = {};
  for (const row of rows || []) {
    if (!row || typeof row.id !== 'string') continue;
    const user = {};
    if (row.has_name === true) user.name = row.name ?? null;
    if (row.has_email === true) user.email = row.email ?? null;
    users[row.id] = user;
  }
  return users;
}

export function adminHomeStateFromRow(row) {
  return {
    courses: row?.courses && typeof row.courses === 'object' ? row.courses : {},
    orders: objectFromEntries(row?.orders),
    users: usersFromRows(row?.users),
  };
}

export function adminSupportStateFromRow(row) {
  return {
    supportThreads: objectFromEntries(row?.threads),
    users: usersFromRows(row?.users),
  };
}

export function adminReportStateFromRow(row) {
  const students = Number(row?.students);
  return {
    orders: objectFromEntries(row?.orders),
    userCount: Number.isInteger(students) && students >= 0 ? students : 0,
  };
}

export function adminFeedbackStateFromRow(row, courseId) {
  const orders = {};
  for (const [index, item] of (row?.orders || []).entries()) {
    orders[String(index)] = {
      paid: item?.paid ?? undefined,
      course: { id: item?.courseId ?? undefined },
      feedback: item?.feedback ?? undefined,
    };
  }
  return {
    courses: row?.course_exists === true && typeof courseId === 'string' ? { [courseId]: {} } : {},
    orders,
  };
}

export function adminOrderSummary(order, users) {
  const due = refundDue(order);
  return {
    id: order.id,
    reference: order.paymentCode ?? (!order.paid ? order.reference : undefined) ?? order.id,
    zelleRequestSentAt: order.zelleRequestSentAt,
    name: users[order.user]?.name,
    paymentEmail: order.method === 'zelle' && !order.paid ? order.paymentEmail ?? users[order.user]?.email : undefined,
    title: order.course.title,
    hours: order.course.hours,
    created: order.created,
    demo: order.course.demo,
    progress: orderCompleted(order) ? 100 : Math.min(99, Math.floor(100 * (order.index + (order.elapsed / (lessonRequiredSeconds(order) || 1))) / order.course.lessons.length)),
    amount: order.amount,
    method: order.method,
    paid: order.paid,
    acceptance: order.acceptance,
    ...(order.refundNeeded === true ? { refundNeeded: true, refundDue: due, ...(due.length ? {} : { refundSettled: true }) } : {}),
    ...(order.refundNeeded === true && order.cancelReason === 'duplicate_payment' ? { duplicatePayment: true } : {}),
    ...(order.heldPayment ? { courtStateNeeded: true, receivedReference: order.heldPayment.reference ?? undefined } : {}),
    ...(order.method === 'paypal' && order.checkout && !order.paid ? { paypalOrder: order.checkout } : {}),
    ...(order.paypalUnconfirmedAt && !order.paid && !order.heldPayment && order.refundNeeded !== true ? { paymentUnconfirmed: true } : {}),
    ...(order.status === 'cancelled' || order.status === 'refund_needed' ? { status: order.status } : {}),
    ...(typeof order.receivedReference === 'string' && order.receivedReference.trim() ? { receivedReference: order.receivedReference.trim().slice(0, 200) } : {}),
    ...(order.refundNeeded === true && order.laterPayments?.length ? { laterReferences: order.laterPayments.map(later => later.reference || later.sessionId) } : {}),
    ...(typeof order.courtOrderState === 'string' && order.courtOrderState.trim() ? { courtOrderState: order.courtOrderState.trim() } : {}),
    refund: publicRefund(order.refund),
    completed: orderCompleted(order),
    cert: order.cert,
  };
}

export function adminHomeFromState(state) {
  const users = state?.users || {};
  return {
    courses: Object.values(state?.courses || {}).map(courseSummary),
    orders: Object.values(state?.orders || {}).map(order => adminOrderSummary(order, users)),
  };
}

export function adminSupportFromState(state) {
  const users = state?.users || {};
  return Object.values(state?.supportThreads || {})
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(thread => ({
      id: thread.id,
      subject: thread.subject,
      status: thread.status,
      updatedAt: thread.updatedAt,
      messages: thread.messages,
      clientName: users[thread.owner]?.name,
      clientEmail: users[thread.owner]?.email,
    }));
}

export function adminFeedbackFromState(state, courseId) {
  if (typeof courseId !== 'string' || !Object.hasOwn(state?.courses || {}, courseId)) return null;
  const feedback = Object.values(state?.orders || {})
    .filter(order => order.paid && order.feedback && order.course?.id === courseId)
    .map(order => ({ reflections: order.feedback.reflections, survey: order.feedback.survey }));
  return { courseId, feedback };
}

export function adminReportFromState(state, range, now = Date.now()) {
  const days = { '7d': 7, '30d': 30, '90d': 90 };
  const start = range === 'ytd'
    ? Date.UTC(new Date(now).getUTCFullYear(), 0, 1)
    : Object.hasOwn(days, range) ? now - days[range] * 86400000 : -Infinity;
  const all = Object.values(state?.orders || {}).filter(order => !order.course?.demo);
  const orders = all.filter(order => start === -Infinity || Date.parse(order.created) >= start);
  const paid = all.filter(order => order.paid && (start === -Infinity || Date.parse(order.paidAt || order.created) >= start));
  const gross = paid.reduce((sum, order) => sum + order.amount, 0);
  const refunds = all.filter(order => order.paid && order.refund?.status === 'refunded' && (start === -Infinity || Date.parse(order.refund.refundedAt) >= start))
    .reduce((sum, order) => sum + order.amount, 0);
  const states = {};
  for (const order of paid) {
    const key = order.acceptance?.state || 'Unknown';
    states[key] = (states[key] || 0) + 1;
  }
  const students = Number.isInteger(state?.userCount) ? state.userCount : Object.keys(state?.users || {}).length;
  return {
    students,
    gross,
    refunds,
    net: gross - refunds,
    pending: orders.filter(order => !order.paid).length,
    completed: all.filter(order => order.cert && (start === -Infinity || Date.parse(order.cert.date) >= start)).length,
    enrollments: orders.filter(order => order.paid).length,
    states,
  };
}

export function refundEvidenceSource(found) {
  if (!found?.present) return null;
  const refund = found.refund;
  if (refund?.status !== 'requested') return null;
  if (refund.evidenceId) return { evidenceId: refund.evidenceId };
  if (!refund.evidence?.data) return null;
  return {
    legacy: { mime: refund.evidence.type, ext: refund.evidence.ext, data: refund.evidence.data },
  };
}

export function adminEvidenceOwned(orders, evidenceId) {
  return Object.values(orders || {}).some(order => order?.refund?.evidenceId === evidenceId && order.refund.status === 'requested');
}

function slimOrder(order) {
  const copy = { ...order };
  if (order?.course && typeof order.course === 'object') {
    copy.course = { ...order.course };
    if (Array.isArray(order.course.lessons)) {
      copy.course.lessons = order.course.lessons.map(lesson => (
        lesson && Object.hasOwn(lesson, 'minutes') ? { minutes: lesson.minutes } : {}
      ));
    }
  }
  if (order?.refund && typeof order.refund === 'object') {
    copy.refund = { ...order.refund };
    if (order.refund.evidence && typeof order.refund.evidence === 'object') {
      const evidence = { ...order.refund.evidence };
      delete evidence.data;
      copy.refund.evidence = evidence;
    }
  }
  return copy;
}

function slimUserRow(id, user) {
  return {
    id,
    name: user?.name ?? null,
    has_name: Boolean(user && Object.hasOwn(user, 'name')),
    email: user?.email ?? null,
    has_email: Boolean(user && Object.hasOwn(user, 'email')),
  };
}

export function adminHomeRowFromSnapshot(snapshot) {
  return {
    courses: Object.fromEntries(Object.entries(snapshot.courses || {}).map(([key, course]) => [key, courseSummary(course)])),
    orders: Object.entries(snapshot.orders || {}).map(([key, value]) => ({ key, value: slimOrder(value) })),
    users: Object.entries(snapshot.users || {}).map(([id, user]) => slimUserRow(id, user)),
  };
}

export function adminSupportRowFromSnapshot(snapshot) {
  return {
    threads: Object.entries(snapshot.supportThreads || {}).map(([key, value]) => ({ key, value })),
    users: Object.entries(snapshot.users || {}).map(([id, user]) => slimUserRow(id, user)),
  };
}

export function adminReportRowFromSnapshot(snapshot) {
  return {
    orders: Object.entries(snapshot.orders || {}).map(([key, value]) => ({ key, value: slimOrder(value) })),
    students: Object.keys(snapshot.users || {}).length,
  };
}

export function adminFeedbackRowFromSnapshot(snapshot, courseId) {
  return {
    course_exists: typeof courseId === 'string' && Object.hasOwn(snapshot.courses || {}, courseId),
    orders: Object.values(snapshot.orders || {}).map(order => ({
      paid: order.paid ?? null,
      courseId: order.course?.id ?? null,
      feedback: order.feedback ?? null,
    })),
  };
}

export function adminRefundRowFromSnapshot(snapshot, orderId) {
  const order = snapshot.orders?.[orderId];
  if (!order) return { present: false, refund: null };
  const refund = order.refund && typeof order.refund === 'object' ? { ...order.refund } : order.refund ?? null;
  if (refund && typeof refund === 'object' && refund.evidenceId) {
    delete refund.evidence;
  }
  return { present: true, refund };
}

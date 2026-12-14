import { createHash } from 'node:crypto';
import { planCourseRevisions } from './course-drafts.mjs';

// Course documents live one row per version. The snapshot keeps accounts,
// sessions, and orders. Orders point at a version instead of embedding lessons.
export const courseLibraryColumnSql = `ALTER TABLE courtordered_state ADD COLUMN IF NOT EXISTS course_library text NOT NULL DEFAULT 'snapshot'`;

export const courseSchemaSql = [
  courseLibraryColumnSql,
  `CREATE TABLE IF NOT EXISTS courses (
    id text PRIMARY KEY,
    summary jsonb NOT NULL,
    live_version integer,
    pending_version integer,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS course_versions (
    course_id text NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    version integer NOT NULL,
    status text NOT NULL,
    body jsonb NOT NULL,
    content_hash text NOT NULL,
    narration_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (course_id, version)
  )`,
  `CREATE INDEX IF NOT EXISTS course_versions_hash_idx ON course_versions (course_id, content_hash)`,
  `CREATE TABLE IF NOT EXISTS order_course_pins (
    order_id text PRIMARY KEY,
    course_id text NOT NULL,
    version integer NOT NULL,
    content_hash text NOT NULL
  )`,
];

const versionStatus = new Set(['live', 'pending', 'archived']);

const uiOnlyFields = [
  'lessonCount', 'lessonMinutes', 'revisionPending', 'lessonsLoaded', 'pendingVersion',
  'narrationAttention', 'pendingRevision', 'pendingLessonCount', 'availability', 'price',
  'version', 'contentHash',
];

export function storedCourse(course) {
  const body = { ...(course || {}) };
  for (const key of uiOnlyFields) delete body[key];
  return body;
}

export function dropsLiveLessons(incoming, live) {
  const lessons = incoming?.lessons;
  const empty = !Array.isArray(lessons) || lessons.length === 0;
  return empty && Array.isArray(live?.lessons) && live.lessons.length > 0;
}

export function mergeApprovedCourse(live, pending) {
  const next = { ...pending };
  if (!live || typeof live !== 'object') return next;
  for (const key of ['priceCents', 'salesPaused', 'reviewed', 'published', 'demo', 'reviewedAt', 'reviewedBy']) {
    if (Object.hasOwn(live, key)) next[key] = live[key];
  }
  return next;
}

// Skip the ACCESS EXCLUSIVE column add once course_library exists. Creating it
// uses a short lock_timeout and one retry so a busy startup does not wait forever.
export async function ensureCourseSchema(query) {
  const found = await query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'courtordered_state' AND column_name = 'course_library'`);
  const exists = (found.rowCount || 0) > 0 || (found.rows || []).length > 0;
  if (!exists) {
    await query('BEGIN');
    try {
      await query(`SET LOCAL lock_timeout = '3s'`);
      await query(courseLibraryColumnSql);
      await query('COMMIT');
    } catch (error) {
      await query('ROLLBACK').catch(() => {});
      if (error?.code !== '55P03') throw error;
      await query('BEGIN');
      await query(`SET LOCAL lock_timeout = '3s'`);
      await query(courseLibraryColumnSql);
      await query('COMMIT');
    }
  }
  for (const statement of courseSchemaSql.slice(1)) await query(statement);
}

export function courseReviseImmediate(env = process.env) {
  return env?.COURSE_REVISE_IMMEDIATE === 'true';
}

export function emptyCourseStore() {
  return { courses: new Map(), versions: [], pins: new Map() };
}

function copyStore(store = emptyCourseStore()) {
  return {
    courses: new Map([...store.courses].map(([id, row]) => [id, {
      ...row,
      summary: row.summary ? { ...row.summary } : {},
    }])),
    versions: store.versions.map(version => ({
      ...version,
      body: structuredClone(version.body),
      narrationFlags: structuredClone(version.narrationFlags || []),
    })),
    pins: new Map([...store.pins].map(([id, pin]) => [id, { ...pin }])),
  };
}

// Same rule as the admin-home CASE: a lesson counts when its `es` value is a JSON object.
export function courseHasSpanishLessons(course) {
  const lessons = course?.lessons;
  if (Array.isArray(lessons)) {
    return lessons.some(lesson => (
      lesson && typeof lesson === 'object' && !Array.isArray(lesson)
      && lesson.es && typeof lesson.es === 'object' && !Array.isArray(lesson.es)
    ));
  }
  return course?.hasSpanishLessons === true;
}

export function hasSpanishLessonsSql(lessonsExpr) {
  return `CASE
      WHEN jsonb_typeof(${lessonsExpr}) = 'array'
       AND EXISTS (
         SELECT 1
         FROM jsonb_array_elements(${lessonsExpr}) AS lesson(value)
         WHERE jsonb_typeof(lesson.value -> 'es') = 'object'
       )
      THEN 'true'::jsonb
      ELSE 'false'::jsonb
    END`;
}

export function courseSummary(course) {
  const {
    lessons, pendingRevision, priorVersion, version, contentHash: _hash, narration, hasSpanishLessons: _spanish, ...rest
  } = course || {};
  return {
    ...rest,
    lessonCount: Array.isArray(lessons) ? lessons.length : Number(course?.lessonCount) || 0,
    lessonMinutes: Array.isArray(lessons)
      ? lessons.reduce((sum, lesson) => sum + (Number(lesson?.minutes) || 0), 0)
      : Number(course?.lessonMinutes) || 0,
    hasSpanishLessons: courseHasSpanishLessons(course),
  };
}

function lessonContent(lesson) {
  if (!lesson || typeof lesson !== 'object') return null;
  const content = {
    id: lesson.id,
    title: lesson.title,
    text: lesson.text,
    narrationScript: lesson.narrationScript,
    question: lesson.question,
    options: lesson.options,
    correct: lesson.correct,
    minutes: lesson.minutes,
    quiz: lesson.quiz,
  };
  if (lesson.es && typeof lesson.es === 'object') {
    content.es = {
      title: lesson.es.title,
      text: lesson.es.text,
      narrationScript: lesson.es.narrationScript,
      question: lesson.es.question,
      options: lesson.es.options,
      quiz: lesson.es.quiz,
    };
  }
  return content;
}

export function instructionalContent(course) {
  return {
    id: course?.id,
    title: course?.title,
    titleEs: course?.titleEs,
    hours: course?.hours,
    category: course?.category,
    description: course?.description,
    published: course?.published === true,
    reviewed: course?.reviewed === true,
    salesPaused: course?.salesPaused === true,
    priceCents: course?.priceCents,
    demo: course?.demo === true,
    lessons: Array.isArray(course?.lessons) ? course.lessons.map(lessonContent) : [],
  };
}

export function contentHash(course) {
  return createHash('sha256').update(JSON.stringify(instructionalContent(course))).digest('hex');
}

export function jsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value ?? null));
}

export function snapshotSizeStats(snapshot) {
  const total = jsonBytes(snapshot);
  const courses = jsonBytes(snapshot?.courses || {});
  let orderCourses = 0;
  for (const order of Object.values(snapshot?.orders || {})) orderCourses += jsonBytes(order?.course || {});
  return {
    snapshotBytes: total,
    courseBytes: courses,
    orderCourseBytes: orderCourses,
    otherBytes: Math.max(0, total - courses - orderCourses),
  };
}

function narrationFiles(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const files = {};
  for (const [key, file] of Object.entries(value)) {
    if (typeof file === 'string' && file) files[key] = file;
  }
  return Object.keys(files).length ? files : null;
}

function sameScript(before, after) {
  return (before?.narrationScript || '') === (after?.narrationScript || '')
    && (before?.text || '') === (after?.text || '');
}

function copyNarration(before, after) {
  const files = narrationFiles(before?.narration);
  if (!files) return { narration: undefined, status: null };
  if (!after || !sameScript(before, after)) return { narration: undefined, status: 'rerecord' };
  return { narration: files, status: 'preserved' };
}

export function mergeRevisionNarration(original, revised) {
  const flags = [];
  const lessons = (revised?.lessons || []).map((lesson, index) => {
    const previous = original?.lessons?.[index];
    const next = { ...lesson };
    const english = copyNarration(previous, lesson);
    if (english.narration) next.narration = { ...lesson.narration, ...english.narration };
    else delete next.narration;
    if (english.status) flags.push({ lesson: index + 1, locale: 'en', status: english.status });
    if (lesson?.es || previous?.es) {
      const spanish = copyNarration(previous?.es, lesson?.es);
      if (lesson?.es) {
        next.es = { ...lesson.es };
        if (spanish.narration) next.es.narration = { ...lesson.es.narration, ...spanish.narration };
        else delete next.es.narration;
      }
      if (spanish.status) flags.push({ lesson: index + 1, locale: 'es', status: spanish.status });
    }
    return next;
  });
  return { lessons, flags };
}

export function narrationSummary(flags) {
  if (flags?.some(flag => flag.status === 'rerecord')) return 'rerecord';
  if (flags?.some(flag => flag.status === 'preserved')) return 'preserved';
  return 'none';
}

export function prepareCourseRevision(courses, revisions, catalog) {
  const plan = planCourseRevisions(courses, revisions, catalog);
  const changes = plan.changes.map(({ original, revised }) => {
    const merged = mergeRevisionNarration(original, revised);
    return {
      original,
      revised: { ...revised, lessons: merged.lessons },
      narration: merged.flags,
    };
  });
  const summary = changes.map(({ original, revised, narration }) => ({
    id: original.id,
    title: original.title,
    hours: original.hours,
    published: original.published,
    lessons: revised.lessons.length,
    questions: revised.lessons.reduce((count, lesson) => count + (lesson.quiz?.length || 0), 0),
    narration: narrationSummary(narration),
  }));
  return { token: plan.token, changes, summary };
}

export function applyRevisionToMap(courses, plan, { immediate }) {
  for (const change of plan.changes) {
    const current = courses[change.original.id];
    if (!current) continue;
    if (immediate) {
      const next = {
        ...change.revised,
        published: current.published,
        reviewed: current.reviewed,
        salesPaused: current.salesPaused,
        priceCents: current.priceCents,
        demo: current.demo,
      };
      delete next.pendingRevision;
      courses[current.id] = next;
      continue;
    }
    current.pendingRevision = {
      lessons: change.revised.lessons,
      titleEs: change.revised.titleEs,
      language: change.revised.language,
      narration: change.narration,
      stagedAt: new Date().toISOString(),
    };
  }
}

export function orderCourseStub(course, version) {
  return {
    id: course?.id,
    title: course?.title,
    titleEs: course?.titleEs,
    hours: course?.hours,
    category: course?.category,
    demo: course?.demo === true,
    description: course?.description,
    priceCents: course?.priceCents,
    language: course?.language,
    lessons: (course?.lessons || []).map(lesson => {
      const stub = { title: lesson?.title, minutes: lesson?.minutes };
      if (lesson?.id) stub.id = lesson.id;
      if (lesson?.es?.title) stub.es = { title: lesson.es.title };
      return stub;
    }),
    version,
  };
}

export function lessonBodyStored(order) {
  return Array.isArray(order?.course?.lessons) && order.course.lessons.some(lesson =>
    lesson && (typeof lesson.text === 'string' || typeof lesson.narrationScript === 'string' || lesson.quiz || lesson.es?.text));
}

function findVersion(store, courseId, hash) {
  const rank = { live: 0, archived: 1, pending: 2 };
  return store.versions
    .filter(version => version.courseId === courseId && version.contentHash === hash)
    .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || a.version - b.version)[0] || null;
}

function nextVersionNumber(store, courseId) {
  return store.versions.reduce((max, version) => version.courseId === courseId ? Math.max(max, version.version) : max, 0) + 1;
}

function addVersion(store, courseId, course, hash, status) {
  if (!versionStatus.has(status)) throw new Error('Invalid course version status');
  if (status === 'live') {
    for (const version of store.versions) {
      if (version.courseId === courseId && version.status === 'live') {
        version.status = 'archived';
        version.dirty = true;
      }
    }
  }
  const version = {
    courseId,
    version: nextVersionNumber(store, courseId),
    status,
    body: structuredClone(course),
    contentHash: hash,
    narrationFlags: [],
    dirty: true,
  };
  store.versions.push(version);
  return version;
}

function mergeNarration(into, from) {
  let changed = false;
  const lessons = into.body.lessons || [];
  (from?.lessons || []).forEach((lesson, index) => {
    const target = lessons[index];
    if (!target || !sameScript(target, lesson)) return;
    const english = narrationFiles(lesson.narration);
    if (english) {
      target.narration = { ...target.narration, ...english };
      changed = true;
    }
    if (target.es && lesson.es && sameScript(target.es, lesson.es)) {
      const spanish = narrationFiles(lesson.es.narration);
      if (spanish) {
        target.es.narration = { ...target.es.narration, ...spanish };
        changed = true;
      }
    }
  });
  return changed;
}

function ensureCourse(store, id, course, liveVersion) {
  const summary = courseSummary(course);
  const existing = store.courses.get(id);
  if (!existing) {
    store.courses.set(id, { id, summary, liveVersion: liveVersion ?? null, pendingVersion: null });
    return;
  }
  if (liveVersion) {
    existing.liveVersion = liveVersion;
    existing.summary = {
      ...summary,
      pendingVersion: existing.pendingVersion ?? null,
      narrationAttention: existing.summary?.narrationAttention === true,
    };
  }
}

function logCourse(id, version, bytes, action) {
  return { event: 'course', id, version, bytes, action };
}

export function migrateSnapshot(snapshot, store = emptyCourseStore(), { external = false } = {}) {
  const source = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const courses = source.courses && typeof source.courses === 'object' ? source.courses : {};
  const orders = source.orders && typeof source.orders === 'object' ? source.orders : {};
  const courseIds = Object.keys(courses);
  const bodyLeft = Object.values(orders).some(lessonBodyStored);
  if (external && courseIds.length === 0 && !bodyLeft) {
    return {
      already: true,
      snapshot: source,
      store,
      insertedVersions: [],
      insertedPins: [],
      courseRows: [],
      log: [{ event: 'already-migrated', courses: store.courses.size, pins: store.pins.size }],
      stats: { before: snapshotSizeStats(source), after: snapshotSizeStats(source) },
    };
  }

  const next = copyStore(store);
  const insertedVersions = [];
  const insertedPins = [];
  const log = [];

  for (const [id, course] of Object.entries(courses)) {
    if (!course || typeof course !== 'object') continue;
    const hash = contentHash(course);
    let version = findVersion(next, id, hash);
    if (!version || version.status === 'pending') {
      version = addVersion(next, id, course, hash, 'live');
      insertedVersions.push(version);
      log.push(logCourse(id, version.version, jsonBytes(course), 'insert'));
    } else {
      if (mergeNarration(version, course)) {
        version.dirty = true;
        log.push(logCourse(id, version.version, jsonBytes(course), 'narration'));
      } else log.push(logCourse(id, version.version, jsonBytes(course), 'present'));
    }
    ensureCourse(next, id, course, version.version);
  }

  for (const [orderId, order] of Object.entries(orders)) {
    if (!order?.course || typeof order.course !== 'object' || !order.course.id) continue;
    if (!lessonBodyStored(order) && next.pins.has(orderId)) {
      log.push({ event: 'pin', courseId: order.course.id, version: next.pins.get(orderId).version, action: 'present' });
      continue;
    }
    if (!lessonBodyStored(order)) continue;
    const courseId = order.course.id;
    const hash = contentHash(order.course);
    let version = findVersion(next, courseId, hash);
    if (!version) {
      version = addVersion(next, courseId, order.course, hash, 'archived');
      insertedVersions.push(version);
      if (!next.courses.has(courseId)) ensureCourse(next, courseId, order.course, null);
      log.push({ event: 'order-version', courseId, version: version.version, bytes: jsonBytes(order.course), action: 'insert' });
    } else if (mergeNarration(version, order.course)) {
      version.dirty = true;
      log.push({ event: 'order-version', courseId, version: version.version, action: 'narration' });
    }
    if (!next.pins.has(orderId)) {
      const pin = { orderId, courseId, version: version.version, contentHash: hash };
      next.pins.set(orderId, pin);
      insertedPins.push(pin);
      log.push({ event: 'pin', courseId, version: version.version, action: 'insert' });
    }
  }

  const slimOrders = {};
  for (const [orderId, order] of Object.entries(orders)) {
    const pin = next.pins.get(orderId);
    if (!pin || !order?.course) {
      slimOrders[orderId] = order;
      continue;
    }
    const version = next.versions.find(item => item.courseId === pin.courseId && item.version === pin.version);
    slimOrders[orderId] = {
      ...order,
      courseVersion: pin.version,
      course: orderCourseStub(version?.body || order.course, pin.version),
    };
  }
  const slimmed = { ...source, courses: {}, orders: slimOrders };
  return {
    already: false,
    snapshot: slimmed,
    store: next,
    insertedVersions,
    insertedPins,
    courseRows: [...next.courses.values()],
    log,
    stats: { before: snapshotSizeStats(source), after: snapshotSizeStats(slimmed) },
  };
}

export function restoreSnapshot(snapshot, store = emptyCourseStore()) {
  const courses = {};
  for (const [id, row] of store.courses) {
    const live = store.versions.find(version => version.courseId === id && version.version === row.liveVersion)
      || store.versions.find(version => version.courseId === id && version.status === 'live');
    if (live) courses[id] = structuredClone(live.body);
  }
  const orders = {};
  for (const [orderId, order] of Object.entries(snapshot?.orders || {})) {
    const pin = store.pins.get(orderId);
    const version = pin && store.versions.find(item => item.courseId === pin.courseId && item.version === pin.version);
    if (!version) {
      orders[orderId] = order;
      continue;
    }
    const restored = { ...order, course: structuredClone(version.body) };
    delete restored.courseVersion;
    orders[orderId] = restored;
  }
  return { ...snapshot, courses, orders };
}

export function withNarrationFiles(course, files) {
  return {
    ...course,
    lessons: (course.lessons || []).map((lesson, index) => ({
      ...lesson,
      narration: { ...lesson.narration, googleFemale: files[index] },
    })),
  };
}

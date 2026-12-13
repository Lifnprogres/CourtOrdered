const rawUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const courseUuid = /^course-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRawUuid(id) {
  return rawUuid.test(String(id || ''));
}

export function isUnsellableCourseUuid(id, sellable) {
  return sellable === false && courseUuid.test(String(id || ''));
}

export function isPurchasable(course) {
  if (!course || course.sellable !== true) return false;
  if (course.planned === true || course.status === 'planned') return false;
  if (String(course.id || '').startsWith('plan-')) return false;
  return true;
}

export const angerCourseTitleEs = 'Manejo de la ira: reconocer, hacer una pausa y planear';

export function plannedTitleEs(plan) {
  return plan?.category === 'Anger Management' ? angerCourseTitleEs : undefined;
}

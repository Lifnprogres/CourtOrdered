import { slugify } from './site-routes.mjs';

const rawUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const courseUuid = /^course-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const notOfferedEn = 'Not offered yet.';
export const notOfferedEs = 'Aún no se ofrece.';
export const plannedDescriptionEn = 'Proposed educational course with reading, narration and knowledge checkpoints.';
export const plannedDescriptionEs = 'Curso educativo propuesto, con lectura, narración y controles de conocimiento.';
export const plannedPurchaseFields = ['priceCents', 'hours', 'cardEnabled', 'zelleEnabled', 'paypalEnabled', 'checkout', 'amount', 'price', 'icon', 'color'];

export function isRawUuid(id) {
  return rawUuid.test(String(id || ''));
}

export function isUnsellableCourseUuid(id, sellable) {
  return sellable === false && courseUuid.test(String(id || ''));
}

export function isPurchasable(course) {
  if (!course || course.sellable !== true) return false;
  if (course.planned === true || course.status === 'planned') return false;
  return true;
}

export function publicPlannedStub(plan, options = {}) {
  const regulated = plan?.regulated === true;
  const title = plan?.hours ? `${plan.hours}-Hour ${plan.name}` : plan?.name;
  const stub = {
    id: 'plan-' + plan?.id,
    title,
    category: plan?.category,
    description: regulated ? notOfferedEn : (plan?.desc || plannedDescriptionEn),
    slug: slugify(plan?.category || plan?.name || ''),
    status: 'planned',
    planned: true,
    sellable: false,
  };
  if (options.titleEs) stub.titleEs = options.titleEs;
  stub.descriptionEs = regulated ? notOfferedEs : plannedDescriptionEs;
  if (regulated) stub.regulated = true;
  return stub;
}

export const angerCourseTitleEs = 'Manejo de la ira: reconocer, hacer una pausa y planear';

export function plannedTitleEs(plan) {
  return plan?.category === 'Anger Management' ? angerCourseTitleEs : undefined;
}

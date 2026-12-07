export const ZELLE_DISCOUNT_PERCENT = 10;

export function coursePriceCents(course, method) {
  const standard = course.priceCents ?? course.hours * 100;
  return method === 'zelle' ? standard - Math.round(standard * ZELLE_DISCOUNT_PERCENT / 100) : standard;
}

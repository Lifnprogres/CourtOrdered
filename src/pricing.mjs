export const ZELLE_DISCOUNT_PERCENT = 10;

export function coursePriceCents(course, method) {
  const standard = course.priceCents ?? course.hours * 100;
  return method === 'zelle' ? standard - Math.round(standard * ZELLE_DISCOUNT_PERCENT / 100) : standard;
}

export function checkoutCourseTitle(course, locale = 'en', maxLength = Infinity) {
  const spanish = locale === 'es';
  const title = (spanish && course.titleEs) || course.title;
  const unit = spanish
    ? (course.hours === 1 ? 'hora' : 'horas')
    : (course.hours === 1 ? 'hour' : 'hours');
  const suffix = ' (' + course.hours + ' ' + unit + ')';
  const availableLength = maxLength - suffix.length;
  const name = title.length > availableLength ? title.slice(0, availableLength - 1).trimEnd() + '…' : title;
  return name + suffix;
}

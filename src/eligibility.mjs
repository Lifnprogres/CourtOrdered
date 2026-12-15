import { isWithdrawnCourse } from './unsellable-courses.mjs';

export const legacyRegulatedTopics = [
  'DUI / DWI School',
  "Certified Batterers' Intervention",
  'Licensed Substance Abuse Treatment',
  'Approved Traffic & Driver Improvement School',
  'Court-Ordered Psychological Assessments',
  'Victim Impact Panels',
  'Divorce Parenting Education',
];

// Exact stored category and name strings. Used only for matching; screens use the neutral label.
const legacyRegulatedAliases = {
  'Official DUI / DWI School': 'DUI / DWI School',
  'Official Victim Impact Panels': 'Victim Impact Panels',
  'State-Approved Divorce Parenting Education': 'Divorce Parenting Education',
};

export function regulatedDisplayLabel(label) {
  return typeof label === 'string' && Object.hasOwn(legacyRegulatedAliases, label)
    ? legacyRegulatedAliases[label]
    : label;
}

function isLegacyRegulatedLabel(label) {
  return typeof label === 'string' && (legacyRegulatedTopics.includes(label) || Object.hasOwn(legacyRegulatedAliases, label));
}

export function regulatedTopicSet(catalog) {
  const names = new Set([...legacyRegulatedTopics, ...Object.keys(legacyRegulatedAliases)]);
  for (const item of catalog || []) {
    if (!item || typeof item !== 'object') continue;
    if (item.regulated === true) {
      if (item.category) names.add(item.category);
      if (item.name) names.add(item.name);
    }
    for (const label of [item.category, item.name]) {
      if (isLegacyRegulatedLabel(label)) names.add(label);
    }
  }
  return names;
}

export function courseCanIssue(course, options) {
  if (!course || course.demo) return Boolean(course?.demo);
  const approved = options.approvedIds instanceof Set && options.approvedIds.has(course.id);
  return options.certificatesEnabled === true && approved && course.reviewed === true && !options.regulated?.has(course.category);
}

export function isSellable(course, options) {
  if (!course?.published) return false;
  if (isWithdrawnCourse(course.id)) return false;
  if (course.demo) return options.demo === true;
  return options.demo !== true &&
    course.salesPaused !== true &&
    options.salesEnabled === true &&
    options.paymentReady === true &&
    courseCanIssue(course, options);
}

export function orderCanIssue(order, options) {
  if (!courseCanIssue(order?.course, options)) return false;
  return order.course.demo === true || order.acceptance?.confirmed === true;
}

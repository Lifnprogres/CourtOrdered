export function courseCanIssue(course, options) {
  if (!course || course.demo) return Boolean(course?.demo);
  const approved = options.approvedIds instanceof Set && options.approvedIds.has(course.id);
  return options.certificatesEnabled === true && approved && course.reviewed === true && !options.regulated?.has(course.category);
}

export function isSellable(course, options) {
  if (!course?.published) return false;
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

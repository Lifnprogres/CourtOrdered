import { storeText } from './store-language.js';

// US state where a court order was issued. The list ships with no course blocks.
// A missing pair is allowed. Only an explicit blocked pair hides a course.

export const CANCELLED_ORDER_NOTICE = "This order was cancelled because this course isn't available for orders from {state}. Please don't send a payment. If you already sent one, we'll refund it.";

export const US_STATES = [
  ['AL', 'Alabama', 'Alabama'],
  ['AK', 'Alaska', 'Alaska'],
  ['AZ', 'Arizona', 'Arizona'],
  ['AR', 'Arkansas', 'Arkansas'],
  ['CA', 'California', 'California'],
  ['CO', 'Colorado', 'Colorado'],
  ['CT', 'Connecticut', 'Connecticut'],
  ['DE', 'Delaware', 'Delaware'],
  ['DC', 'District of Columbia', 'Distrito de Columbia'],
  ['FL', 'Florida', 'Florida'],
  ['GA', 'Georgia', 'Georgia'],
  ['HI', 'Hawaii', 'Hawái'],
  ['ID', 'Idaho', 'Idaho'],
  ['IL', 'Illinois', 'Illinois'],
  ['IN', 'Indiana', 'Indiana'],
  ['IA', 'Iowa', 'Iowa'],
  ['KS', 'Kansas', 'Kansas'],
  ['KY', 'Kentucky', 'Kentucky'],
  ['LA', 'Louisiana', 'Luisiana'],
  ['ME', 'Maine', 'Maine'],
  ['MD', 'Maryland', 'Maryland'],
  ['MA', 'Massachusetts', 'Massachusetts'],
  ['MI', 'Michigan', 'Míchigan'],
  ['MN', 'Minnesota', 'Minnesota'],
  ['MS', 'Mississippi', 'Misisipi'],
  ['MO', 'Missouri', 'Misuri'],
  ['MT', 'Montana', 'Montana'],
  ['NE', 'Nebraska', 'Nebraska'],
  ['NV', 'Nevada', 'Nevada'],
  ['NH', 'New Hampshire', 'Nuevo Hampshire'],
  ['NJ', 'New Jersey', 'Nueva Jersey'],
  ['NM', 'New Mexico', 'Nuevo México'],
  ['NY', 'New York', 'Nueva York'],
  ['NC', 'North Carolina', 'Carolina del Norte'],
  ['ND', 'North Dakota', 'Dakota del Norte'],
  ['OH', 'Ohio', 'Ohio'],
  ['OK', 'Oklahoma', 'Oklahoma'],
  ['OR', 'Oregon', 'Oregón'],
  ['PA', 'Pennsylvania', 'Pensilvania'],
  ['RI', 'Rhode Island', 'Rhode Island'],
  ['SC', 'South Carolina', 'Carolina del Sur'],
  ['SD', 'South Dakota', 'Dakota del Sur'],
  ['TN', 'Tennessee', 'Tennessee'],
  ['TX', 'Texas', 'Texas'],
  ['UT', 'Utah', 'Utah'],
  ['VT', 'Vermont', 'Vermont'],
  ['VA', 'Virginia', 'Virginia'],
  ['WA', 'Washington', 'Washington'],
  ['WV', 'West Virginia', 'Virginia Occidental'],
  ['WI', 'Wisconsin', 'Wisconsin'],
  ['WY', 'Wyoming', 'Wyoming'],
].map(([code, en, es]) => ({ code, en, es }));

const stateByCode = new Map(US_STATES.map(state => [state.code, state]));

export function normalizeStateCode(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toUpperCase();
  const code = raw.startsWith('US-') ? raw.slice(3) : raw;
  if (!stateByCode.has(code)) return null;
  return code;
}

export function stateLabel(state, locale = 'en') {
  const found = stateByCode.get(normalizeStateCode(state) || '');
  if (!found) return '';
  return locale === 'es' ? found.es : found.en;
}

export function normalizeCounty(value) {
  if (typeof value !== 'string') return null;
  const county = value.trim().replace(/\s+/g, ' ').slice(0, 80);
  return county || null;
}

export function parseCourtOrder(input) {
  const state = normalizeStateCode(input?.state);
  if (!state) return { ok: false };
  return { ok: true, state, county: normalizeCounty(input?.county) };
}

export function blockedCourseLine(state, locale = 'en') {
  const name = stateLabel(state, locale);
  if (!name) return '';
  if (locale === 'es') return `Este curso no está disponible para órdenes de ${name}.`;
  return `This course isn't available for orders from ${name}.`;
}

export function cancelledOrderNotice(state, locale = 'en') {
  const name = stateLabel(state, locale);
  if (!name) return '';
  return storeText(locale, CANCELLED_ORDER_NOTICE).replaceAll('{state}', name);
}

// What the checkout form says when the buyer already has a paid copy of this course.
// Matches the server: a copy with no recorded state counts for every state, so support has to
// check which court order it was for before the buyer can pay again.
export function repeatPurchase(orders, courseId, state, locale = 'en') {
  const copies = (orders || []).filter(order => order?.paid === true && !order.demo && order.courseId === courseId);
  if (!copies.length) return null;
  const chosen = normalizeStateCode(state);
  const stateless = copies.find(order => !normalizeStateCode(order.courtOrderState));
  const same = copies.find(order => chosen && normalizeStateCode(order.courtOrderState) === chosen);
  const another = storeText(locale, 'If another state issued you a separate court order, choose that state to buy the course again.');
  if (stateless && !same) {
    if (!chosen) return { ownedId: stateless.id, lines: [storeText(locale, "You already have this course. You don't need to pay again."), another] };
    return { ownedId: stateless.id, lines: [storeText(locale, "You already have this course, but that order doesn't show a state. If it was for your {state} court order, open it. You don't need to pay again.").replace('{state}', stateLabel(chosen, locale)),
      storeText(locale, "If {state} issued you a separate court order, email support@courtordered.me first. Don't pay again until we reply.").replace('{state}', stateLabel(chosen, locale))] };
  }
  if (same) return { ownedId: same.id, lines: [storeText(locale, "You already have this course for {state}. You don't need to pay again.").replace('{state}', stateLabel(chosen, locale)), another] };
  const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format([...new Set(copies.map(order => stateLabel(order.courtOrderState, locale)))]);
  const have = storeText(locale, 'You already have this course for {state}.').replace('{state}', names);
  if (!chosen) return { ownedId: null, lines: [have, another] };
  return { ownedId: null, lines: [have, storeText(locale, "Continue only if you have a separate court order from {state}. You'll pay again and get a separate course record and certificate.").replace('{state}', stateLabel(chosen, locale))] };
}

// An unpaid order for another state stays as it is. Tell the buyer, so they don't pay for it by mistake.
export function otherUnpaidLine(orders, courseId, state, locale = 'en') {
  const chosen = normalizeStateCode(state);
  if (!chosen) return '';
  const states = [...new Set((orders || []).filter(order => order && !order.paid && !order.demo && order.courseId === courseId &&
    !order.courtStateNeeded && !order.duplicatePayment && !order.courseStateBlocked && !order.comingSoon)
    .map(order => normalizeStateCode(order.courtOrderState)).filter(code => code && code !== chosen))];
  if (!states.length) return '';
  const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(states.map(code => stateLabel(code, locale)));
  return storeText(locale, 'You also have an unpaid order for {state}. It stays separate. Pay for it only if you have a court order from there.').replace('{state}', names);
}

export function courseStateDecision(rules, courseId, state) {
  const code = normalizeStateCode(state);
  if (!code || typeof courseId !== 'string' || !courseId) return { blocked: false };
  const rule = (Array.isArray(rules) ? rules : []).find(item => item?.courseId === courseId && item?.state === code);
  if (!rule || rule.status !== 'blocked') return { blocked: false };
  const reason = typeof rule.reason === 'string' && rule.reason.trim() ? rule.reason.trim() : null;
  return { blocked: true, reason };
}

export function blockedCourseIds(rules, state) {
  const code = normalizeStateCode(state);
  if (!code) return [];
  const ids = [];
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (rule?.state === code && rule.status === 'blocked' && typeof rule.courseId === 'string' && rule.courseId) {
      ids.push(rule.courseId);
    }
  }
  return ids;
}

// Soft hint only. Declared state always decides. These headers are added by
// the host (Vercel or CloudFront). No IP is read or stored.
const REGION_HEADERS = [
  ['x-vercel-ip-country', 'x-vercel-ip-country-region'],
  ['cloudfront-viewer-country', 'cloudfront-viewer-country-region'],
];

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const value = headers[name] ?? headers[name.toLowerCase()];
  return typeof value === 'string' ? value.trim() : '';
}

export function suggestStateFromHeaders(headers) {
  for (const [countryHeader, regionHeader] of REGION_HEADERS) {
    if (headerValue(headers, countryHeader).toUpperCase() !== 'US') continue;
    const state = normalizeStateCode(headerValue(headers, regionHeader));
    if (state) return state;
  }
  return null;
}

export function courseStateRuleWriteError(input) {
  const courseId = typeof input?.courseId === 'string' ? input.courseId.trim() : '';
  const state = normalizeStateCode(input?.state ?? input?.stateCode);
  const status = input?.status === 'blocked' || input?.status === 'allowed' ? input.status : '';
  if (!/^[a-z0-9-]{1,80}$/.test(courseId) || !state || !status) return 'Invalid course state rule';
  if (typeof input?.reason === 'string' && input.reason.trim().length > 500) return 'Internal note must be 500 characters or fewer';
  return '';
}

// Demo courses are not sellable catalog targets. `demo: true` is the stored flag.
export function courseStateRuleCourseError(course) {
  if (!course || typeof course !== 'object' || Array.isArray(course)) return 'Unknown course';
  if (course.demo === true) return 'Unknown course';
  return '';
}

export async function writeCourseStateRule(body, { courses, readCourse, saveRule }) {
  const problem = courseStateRuleWriteError(body);
  if (problem) return { error: problem };
  const courseId = typeof body?.courseId === 'string' ? body.courseId.trim() : '';
  let known = courses && typeof courses === 'object' ? courses[courseId] : undefined;
  if (!known && typeof readCourse === 'function') known = await readCourse(courseId);
  const courseProblem = courseStateRuleCourseError(known);
  if (courseProblem) return { error: courseProblem };
  const saved = await saveRule({
    courseId,
    state: body?.state,
    status: body?.status,
    reason: body?.reason,
  });
  return {
    courseId: saved.courseId,
    state: saved.state,
    status: saved.status,
    reason: saved.reason,
  };
}

export function normalizeStoredRule(input) {
  const courseId = typeof input?.courseId === 'string' ? input.courseId.trim() : '';
  const state = normalizeStateCode(input?.state ?? input?.stateCode);
  const status = input?.status === 'blocked' || input?.status === 'allowed' ? input.status : '';
  if (!/^[a-z0-9-]{1,80}$/.test(courseId) || !state || !status) return null;
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';
  return {
    courseId,
    state,
    status,
    reason: reason || null,
    updatedAt: typeof input?.updatedAt === 'string' ? input.updatedAt : null,
    updatedBy: typeof input?.updatedBy === 'string' && input.updatedBy ? input.updatedBy.slice(0, 80) : null,
  };
}

export function publicAvailability(rules, { state, county, suggestedState } = {}) {
  const code = normalizeStateCode(state);
  return {
    state: code,
    county: code ? normalizeCounty(county) : null,
    suggestedState: normalizeStateCode(suggestedState),
    blockedCourseIds: blockedCourseIds(rules, code),
  };
}

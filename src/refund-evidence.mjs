export const MAX_REFUND_BYTES = 10 * 1024 * 1024;

export const refundErrors = {
  date: 'Enter a valid rejection date',
  window: 'Submit within 30 days of receiving the rejection',
  reason: 'Enter the authority contact information and details',
  tooLarge: 'This file is larger than 10 MB. Choose a smaller PDF or photo and try again.',
  pdfTooLarge: 'This PDF is larger than 10 MB. Export a smaller copy, or take a photo of the letter and upload the photo.',
  unsupported: 'This file type is not supported. Upload a PDF, JPG, PNG, or HEIC/HEIF photo.',
  serverType: 'This file type is not supported. Upload a PDF, JPG, or PNG rejection letter.',
  unreadable: 'This file could not be read. Upload a valid PDF, JPG, or PNG.',
  photoUnreadable: 'This photo could not be read. Try another photo, or upload a PDF or JPG.',
  heic: 'This HEIC photo could not be converted on this device. Save a copy as JPG and upload the JPG.',
  stillTooLarge: 'This photo is still larger than 10 MB after resizing. Take a closer photo of the letter and try again.',
  missing: 'Choose the rejection letter to upload.',
  network: 'The connection failed. Check your network and try again.',
  generic: 'The server could not accept this upload. Check your connection and try a PDF, JPG, or PNG under 10 MB.',
};

export function refundFileKind(file) {
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type === 'image/heic' || type === 'image/heif' || type === 'image/heic-sequence' || type === 'image/heif-sequence' || /\.hei[cf]$/.test(name)) return 'heic';
  if (['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'].includes(type) || /\.(jpe?g|png|webp)$/.test(name)) return 'image';
  return 'unsupported';
}

// Dates here are in UTC, which is already on the next date during a US evening.
// Day 30 therefore counts until it has ended in Hawaii (UTC-10), the last US state.
const LAST_US_STATE_OFFSET_MS = 10 * 3600000;
// A new date starts first at UTC-4: Eastern daylight time, Puerto Rico and the US Virgin Islands.
// A rejection date after that is still in the future for the customer.
const FIRST_US_OFFSET_MS = 4 * 3600000;
const utcDay = time => Date.parse(new Date(time).toISOString().slice(0, 10) + 'T00:00:00Z');

// The date on the customer's own calendar. Only their browser knows it.
export function calendarDay(now = new Date()) {
  const pad = number => String(number).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// customerToday is given by the refund form. In winter UTC-4 is one hour ahead of Eastern time,
// so without it the form would take tomorrow's date from 11 pm to midnight Eastern.
export function validateRejectionDate(value, now = new Date(), customerToday = '') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return refundErrors.date;
  const received = Date.parse(String(value) + 'T00:00:00Z');
  // JavaScript turns February 29, 2027 into March 1. A date that is not on the calendar is refused.
  if (!Number.isFinite(received) || new Date(received).toISOString().slice(0, 10) !== String(value)) return refundErrors.date;
  const today = utcDay(now.getTime() - FIRST_US_OFFSET_MS);
  const lastOpenDay = utcDay(now.getTime() - LAST_US_STATE_OFFSET_MS);
  if (received > today || (customerToday && value > customerToday)) return refundErrors.date;
  if (lastOpenDay - received > 30 * 86400000) return refundErrors.window;
  return '';
}

export function validateRefundReason(reason) {
  if (typeof reason !== 'string' || !reason.trim() || reason.length > 2000) return refundErrors.reason;
  return '';
}

export function scaledSize(width, height, maxEdge) {
  const longest = Math.max(width, height);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function clarifyRefundError(message) {
  if (!message || message === 'The service is temporarily unavailable. Please try again.') return refundErrors.generic;
  if (message === 'Failed to fetch' || message === 'NetworkError when attempting to fetch resource.') return refundErrors.network;
  return message;
}

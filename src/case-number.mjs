export const caseNumberMaxLength = 40;

export const caseNumberErrors = {
  length: 'Case number must be 40 characters or fewer.',
  charset: 'Use only letters (including accented letters), digits, spaces, and - / . # ( ) :',
};

// Letters include accented characters (\p{L}); digits are \p{N}. Also spaces and - / . # ( ) :
const allowed = /^[\p{L}\p{N} \-\/.#():]+$/u;

export function normalizeCaseNumber(value) {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, error: caseNumberErrors.charset };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > caseNumberMaxLength) return { ok: false, error: caseNumberErrors.length };
  if (!allowed.test(trimmed)) return { ok: false, error: caseNumberErrors.charset };
  return { ok: true, value: trimmed };
}

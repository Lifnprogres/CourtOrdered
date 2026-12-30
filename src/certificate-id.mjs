// A certificate ID is often typed from paper or copied from a PDF. Capitals, spaces, line breaks, long dashes,
// missing dashes and text around the ID (its label, or the whole link) do not change which certificate is meant.
const gap = '[\\s\\u00ad\\u200b-\\u200d\\u2060\\ufeff\\-\\u2010-\\u2015\\u2212]*';
const typedId = new RegExp('(?<![0-9a-z])[0-9a-f](?:' + gap + '[0-9a-f]){31}(?![0-9a-z])', 'i');

export function readCertificateId(value) {
  const text = String(value ?? '').slice(0, 500).trim();
  const found = text.match(typedId)?.[0];
  if (!found) return text;
  const hex = found.replace(/[^0-9a-f]/gi, '').toLowerCase();
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

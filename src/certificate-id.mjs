// A certificate ID is often typed from paper or copied from a PDF. Capitals, spaces, line breaks, long dashes,
// missing dashes and text around the ID (its label, or the whole link) do not change which certificate is meant.
const gap = '[\\s\\u00ad\\u200b-\\u200d\\u2060\\ufeff\\-\\u2010-\\u2015\\u2212]*';
const typedId = new RegExp('(?<![0-9a-z])[0-9a-f](?:' + gap + '[0-9a-f]){31}(?![0-9a-z])', 'i');

export function readCertificateId(value) {
  const text = String(value ?? '').trim();
  // Truncating a long paste can hide a second ID and select the first certificate.
  if (text.length > 500) return text;
  const matches = [...text.matchAll(new RegExp(typedId.source, 'gi'))];
  if (!matches.length) return text;
  const ids = new Set(matches.map(match => match[0].replace(/[^0-9a-f]/gi, '').toLowerCase()));
  if (ids.size !== 1) return text;
  const [hex] = ids;
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

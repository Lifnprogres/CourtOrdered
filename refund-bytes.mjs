import { MAX_REFUND_BYTES, refundErrors } from './src/refund-evidence.mjs';

const types = {
  'application/pdf': { ext: 'pdf', signature: bytes => bytes.subarray(0, 5).toString() === '%PDF-' },
  'image/jpeg': { ext: 'jpg', signature: bytes => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  'image/png': { ext: 'png', signature: bytes => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
};

export function inspectRefundEvidence(evidence) {
  if (!evidence || typeof evidence.data !== 'string' || typeof evidence.name !== 'string' || evidence.name.length > 180 || evidence.name.length < 1) {
    return { error: refundErrors.serverType };
  }
  if (evidence.data.length > Math.ceil(MAX_REFUND_BYTES / 3) * 4 + 8) return { error: refundErrors.tooLarge };
  const type = types[evidence.type];
  if (!type) return { error: refundErrors.serverType };
  let bytes;
  try { bytes = Buffer.from(evidence.data, 'base64'); } catch { return { error: refundErrors.unreadable }; }
  if (!bytes.length || !type.signature(bytes)) return { error: refundErrors.unreadable };
  if (bytes.length > MAX_REFUND_BYTES) return { error: refundErrors.tooLarge };
  return {
    evidence: {
      name: evidence.name.replace(/[\\/]/g, '_').slice(0, 180),
      type: evidence.type,
      ext: type.ext,
      data: bytes.toString('base64'),
    },
  };
}

import { MAX_REFUND_BYTES, refundErrors, refundFileKind, scaledSize } from './refund-evidence.mjs';

function bytesToBase64(bytes) {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

async function blobToBase64(blob) {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

function canvasBlob(source, edge, quality) {
  const size = scaledSize(source.width, source.height, edge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', { alpha: false });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, size.width, size.height);
  context.drawImage(source, 0, 0, size.width, size.height);
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
}

async function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); } catch { /* Fall through to an Image element. */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    const loaded = new Promise((resolve, reject) => {
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(refundErrors.photoUnreadable));
    });
    image.src = url;
    return await loaded;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function convertHeic(file) {
  try {
    return await decodeImage(file);
  } catch { /* This browser cannot decode HEIC directly. */ }
  try {
    const heic2any = (await import('heic2any')).default;
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
    const blob = Array.isArray(converted) ? converted[0] : converted;
    if (!blob) throw new Error(refundErrors.heic);
    return await decodeImage(blob);
  } catch (error) {
    if (error?.message === refundErrors.photoUnreadable || error?.message === refundErrors.heic) throw error;
    throw new Error(refundErrors.heic);
  }
}

async function compressImage(source) {
  let edge = 2000;
  let quality = 0.82;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const blob = await canvasBlob(source, edge, quality);
    if (blob && blob.size > 0 && blob.size <= MAX_REFUND_BYTES) return blob;
    edge = Math.round(edge * 0.72);
    quality = Math.max(0.5, quality - 0.08);
  }
  throw new Error(refundErrors.stillTooLarge);
}

export async function prepareRefundEvidence(file) {
  if (!file) throw new Error(refundErrors.missing);
  const kind = refundFileKind(file);
  if (kind === 'unsupported') throw new Error(refundErrors.unsupported);
  if (kind === 'pdf') {
    if (file.size > MAX_REFUND_BYTES) throw new Error(refundErrors.pdfTooLarge);
    const baseName = String(file.name || 'rejection-letter.pdf').replace(/[\\/]/g, '_');
    return { name: baseName.slice(0, 180), type: 'application/pdf', data: await blobToBase64(file) };
  }
  const source = kind === 'heic' ? await convertHeic(file) : await decodeImage(file).catch(() => { throw new Error(refundErrors.photoUnreadable); });
  try {
    const blob = await compressImage(source);
    const name = String(file.name || 'rejection-letter.jpg').replace(/[\\/]/g, '_').replace(/\.(hei[cf]|png|webp)$/i, '.jpg');
    const safeName = /\.jpe?g$/i.test(name) ? name : name + '.jpg';
    return { name: safeName.slice(0, 180), type: 'image/jpeg', data: await blobToBase64(blob) };
  } finally {
    source.close?.();
  }
}

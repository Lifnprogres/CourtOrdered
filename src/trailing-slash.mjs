import { classifyDocument } from './public-seo.mjs';

function topicPath(pathname) {
  return /^\/courses\/[^/]+$/.test(pathname) || /^\/es\/cursos\/[^/]+$/.test(pathname);
}

export function trailingSlashLocation(pathname, search = '', catalog = [], options = {}) {
  const path = String(pathname || '');
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  if (path.includes('\\') || /[\u0000-\u001f]/.test(path)) return null;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\') || /[\u0000-\u001f]/.test(decoded)) return null;
  if (decoded === '/api' || decoded.startsWith('/api/') || decoded.startsWith('/assets/')) return null;
  if (/\.[A-Za-z0-9]{1,12}$/.test(decoded)) return null;
  if (decoded.length > 1 && decoded.endsWith('/')) return null;
  const query = String(search || '');
  if (query && (!query.startsWith('?') || /[\u0000-\u001f\\]/.test(query))) return null;
  if (topicPath(decoded) && options.catalogReady === false) return null;
  const route = classifyDocument(decoded, catalog);
  if (!route || route.status === 404 || route.id === 'not-found') return null;
  const canonical = route.canonicalPath;
  if (typeof canonical !== 'string' || !canonical.endsWith('/') || !canonical.startsWith('/') || canonical.startsWith('//')) return null;
  if (canonical !== decoded + '/') return null;
  return canonical + query;
}

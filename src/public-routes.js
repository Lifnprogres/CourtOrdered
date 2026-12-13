export const PUBLIC_PATHS = {
  '/privacy': 'privacy',
  '/terms': 'terms',
  '/accessibility': 'accessibility',
  '/forgot-password': 'forgot-password',
  '/reset-password': 'reset-password',
};

export function pageFromLocation(locationLike) {
  const path = String(locationLike?.pathname || '/').replace(/\/+$/, '') || '/';
  return PUBLIC_PATHS[path] || null;
}

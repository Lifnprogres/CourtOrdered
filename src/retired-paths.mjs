// Old public addresses that Google still lists. Each one points to the closest page that exists today.
const retired = new Map([
  ['/our-teachers', '/about/'],
  ['/courses/marijuana-and-thc-awareness', '/courses/'],
]);

export function retiredLocation(pathname, search = '') {
  const target = retired.get(String(pathname).replace(/\/$/, ''));
  if (!target) return null;
  return target + (/^\?[^\r\n]*$/.test(search) ? search : '');
}

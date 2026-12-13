export const catalogTtlMs = 180_000;
export const catalogStaleMs = 30 * 60 * 1000;

export function createCatalogCache({ load, now = Date.now, ttlMs = catalogTtlMs, staleMs = catalogStaleMs } = {}) {
  if (typeof load !== 'function') throw new Error('Catalog cache requires a loader');
  let cached;
  let inFlight;
  let generation = 0;

  function remember(entries, ticket) {
    if (ticket !== generation) return cached ? cached.entries : entries;
    cached = { entries, loadedAt: now() };
    return entries;
  }

  function startRefresh() {
    if (inFlight) return inFlight;
    const ticket = generation;
    const pending = Promise.resolve()
      .then(() => load())
      .then(entries => remember(entries, ticket))
      .catch(error => {
        if (cached && now() - cached.loadedAt < staleMs) return cached.entries;
        throw error;
      })
      .finally(() => {
        if (inFlight === pending) inFlight = undefined;
      });
    inFlight = pending;
    return pending;
  }

  function loadPublicCatalog() {
    const age = cached ? now() - cached.loadedAt : Infinity;
    if (cached && age < ttlMs) return Promise.resolve(cached.entries);
    if (cached && age < staleMs) {
      const refresh = startRefresh();
      refresh.catch(() => {});
      return Promise.resolve(cached.entries);
    }
    return startRefresh();
  }

  function replace(entries) {
    generation += 1;
    cached = { entries, loadedAt: now() };
    return entries;
  }

  return { loadPublicCatalog, replace, startRefresh };
}

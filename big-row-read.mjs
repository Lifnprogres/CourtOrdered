import { performance } from 'node:perf_hooks';

// In-process limit for reads of the single large courtordered_state row.
// This is not a Postgres advisory lock and it is not a row lock. The write path
// (BEGIN / FOR UPDATE / UPDATE) never calls it, so it cannot deadlock with
// those locks or with pg_advisory_lock. Waiters give up at the same timeout the
// query would have used, and they do not hold a pool client while they wait.

export const defaultBigRowLimit = 1;
export const maxBigRowLimit = 4;

export function bigRowReadLimit(env = process.env) {
  const raw = env?.BIG_ROW_READ_LIMIT;
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultBigRowLimit;
  if (!/^[1-4]$/.test(String(raw).trim())) return defaultBigRowLimit;
  return Number(String(raw).trim());
}

export class BigRowTimeoutError extends Error {
  constructor({ timeoutMs = 0, elapsedMs = 0, waitedMs = 0 } = {}) {
    super('Query read timeout');
    this.code = 'QUERY_READ_TIMEOUT';
    this.timeoutMs = timeoutMs;
    this.elapsedMs = elapsedMs;
    this.bigRowWait = true;
    this.bigRowWaitMs = waitedMs;
  }
}

export function createBigRowGate({
  limit = defaultBigRowLimit,
  now = () => performance.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const capacity = bigRowReadLimit({ BIG_ROW_READ_LIMIT: String(limit) });
  let active = 0;
  const queue = [];
  const flights = new Map();

  function stats() {
    return { active, waiting: queue.filter(waiter => !waiter.cancelled).length, flights: flights.size, limit: capacity };
  }

  function releaseSlot() {
    active = Math.max(0, active - 1);
    while (active < capacity && queue.length) {
      const waiter = queue.shift();
      if (waiter.cancelled || waiter.done) continue;
      waiter.done = true;
      clearTimer(waiter.timer);
      active += 1;
      waiter.resolve({
        waitedMs: Math.max(0, Math.round(now() - waiter.started)),
        release: releaseSlot,
      });
      return;
    }
  }

  function acquire(timeoutMs) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new BigRowTimeoutError({ timeoutMs: timeoutMs || 0, elapsedMs: 0, waitedMs: 0 }));
    }
    if (active < capacity) {
      active += 1;
      return Promise.resolve({ waitedMs: 0, release: releaseSlot });
    }
    return new Promise((resolve, reject) => {
      const waiter = { started: now(), resolve, reject, cancelled: false, done: false, timer: null };
      waiter.timer = setTimer(() => {
        if (waiter.done || waiter.cancelled) return;
        waiter.cancelled = true;
        const index = queue.indexOf(waiter);
        if (index >= 0) queue.splice(index, 1);
        const elapsedMs = Math.max(0, Math.round(now() - waiter.started));
        reject(new BigRowTimeoutError({ timeoutMs, elapsedMs, waitedMs: elapsedMs }));
      }, timeoutMs);
      queue.push(waiter);
    });
  }

  function join(flight, timeoutMs) {
    const started = now();
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new BigRowTimeoutError({ timeoutMs: timeoutMs || 0, elapsedMs: 0, waitedMs: 0 }));
    }
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimer(() => {
        if (done) return;
        done = true;
        const elapsedMs = Math.max(0, Math.round(now() - started));
        reject(new BigRowTimeoutError({ timeoutMs, elapsedMs, waitedMs: elapsedMs }));
      }, timeoutMs);
      flight.promise.then(value => {
        if (done) return;
        done = true;
        clearTimer(timer);
        resolve({
          value,
          waited: true,
          waitedMs: Math.max(0, Math.round(now() - started)),
          shared: true,
        });
      }, error => {
        if (done) return;
        done = true;
        clearTimer(timer);
        reject(error);
      });
    });
  }

  async function lead(flight, key, timeoutMs, task) {
    let slot;
    try {
      slot = await acquire(timeoutMs);
    } catch (error) {
      flight?.fail(error);
      if (flight && flights.get(key) === flight) flights.delete(key);
      throw error;
    }
    try {
      const remaining = slot.waitedMs > 0 ? timeoutMs - slot.waitedMs : timeoutMs;
      if (remaining <= 0) {
        throw new BigRowTimeoutError({ timeoutMs, elapsedMs: slot.waitedMs, waitedMs: slot.waitedMs });
      }
      const value = await task(remaining);
      flight?.settle(value);
      return { value, waited: slot.waitedMs > 0, waitedMs: slot.waitedMs, shared: false };
    } catch (error) {
      flight?.fail(error);
      throw error;
    } finally {
      if (flight && flights.get(key) === flight) flights.delete(key);
      slot.release();
    }
  }

  // Flights are not dropped when the database commits. Callers that share a
  // full-snapshot read must put the write generation in `key`, or a GET started
  // after COMMIT can join a read that started before it.
  function run({ key, timeoutMs, singleFlight = false, task }) {
    if (singleFlight && key) {
      const existing = flights.get(key);
      if (existing) return join(existing, timeoutMs);
      let settle;
      let fail;
      let settled = false;
      const promise = new Promise((resolve, reject) => {
        settle = value => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        fail = error => {
          if (settled) return;
          settled = true;
          reject(error);
        };
      });
      promise.catch(() => {});
      const flight = { promise, settle, fail };
      flights.set(key, flight);
      return lead(flight, key, timeoutMs, task);
    }
    return lead(null, key, timeoutMs, task);
  }

  return { run, stats, limit: capacity };
}

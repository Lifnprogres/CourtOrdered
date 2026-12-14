import assert from 'node:assert/strict';
import test from 'node:test';
import { BigRowTimeoutError, bigRowReadLimit, createBigRowGate, defaultBigRowLimit, maxBigRowLimit } from '../big-row-read.mjs';

function clock() {
  let now = 0;
  const timers = [];
  return {
    now: () => now,
    setTimer(fn, ms) {
      const timer = { fn, at: now + ms, cleared: false, fired: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      if (timer) timer.cleared = true;
    },
    advance(ms) {
      now += ms;
      for (const timer of timers) {
        if (!timer.cleared && !timer.fired && timer.at <= now) {
          timer.fired = true;
          timer.fn();
        }
      }
    },
  };
}

function flush() {
  return new Promise(resolve => setImmediate(resolve));
}

test('big-row limit defaults to one and ignores unsafe values', () => {
  assert.equal(defaultBigRowLimit, 1);
  assert.equal(maxBigRowLimit, 4);
  assert.equal(bigRowReadLimit({}), 1);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '' }), 1);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '2' }), 2);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '4' }), 4);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '0' }), 1);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '9' }), 1);
  assert.equal(bigRowReadLimit({ BIG_ROW_READ_LIMIT: '1e0' }), 1);
});

test('identical in-flight snapshot reads share one result', async () => {
  const time = clock();
  const gate = createBigRowGate({ limit: 1, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  let calls = 0;
  let release;
  const task = timeoutMs => {
    calls += 1;
    assert.equal(timeoutMs, 8000);
    return new Promise(resolve => { release = () => resolve({ snapshot: true }); });
  };
  const first = gate.run({ key: 'snapshot', timeoutMs: 8000, singleFlight: true, task });
  const second = gate.run({ key: 'snapshot', timeoutMs: 8000, singleFlight: true, task });
  await flush();
  assert.equal(calls, 1);
  assert.equal(gate.stats().active, 1);
  assert.equal(gate.stats().flights, 1);
  release();
  const [leader, follower] = await Promise.all([first, second]);
  assert.equal(leader.shared, false);
  assert.equal(leader.waited, false);
  assert.equal(leader.waitedMs, 0);
  assert.equal(follower.shared, true);
  assert.equal(follower.waited, true);
  assert.equal(leader.value, follower.value);
  assert.equal(gate.stats().active, 0);
  assert.equal(gate.stats().flights, 0);
});

test('different heavy reads stay within the limit and a waiter times out', async () => {
  const time = clock();
  const gate = createBigRowGate({ limit: 1, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  let release;
  let started = 0;
  const held = gate.run({
    key: 'snapshot',
    timeoutMs: 8000,
    task: () => new Promise(resolve => { release = () => resolve('held'); }),
  });
  await flush();
  const orders = gate.run({
    key: 'orders',
    timeoutMs: 30,
    task: () => { started += 1; return 'orders'; },
  });
  await flush();
  assert.equal(started, 0);
  assert.equal(gate.stats().waiting, 1);
  time.advance(30);
  await assert.rejects(orders, error => {
    assert.equal(error instanceof BigRowTimeoutError, true);
    assert.equal(error.code, 'QUERY_READ_TIMEOUT');
    assert.equal(error.message, 'Query read timeout');
    assert.equal(error.bigRowWait, true);
    assert.equal(error.bigRowWaitMs, 30);
    assert.equal(error.timeoutMs, 30);
    return true;
  });
  assert.equal(started, 0);
  release();
  assert.equal((await held).value, 'held');
  assert.equal(gate.stats().active, 0);
  assert.equal(gate.stats().waiting, 0);
});

test('a higher limit lets that many different reads run together', async () => {
  const time = clock();
  const gate = createBigRowGate({ limit: 2, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  let running = 0;
  let peak = 0;
  const releases = [];
  const task = () => {
    running += 1;
    peak = Math.max(peak, running);
    return new Promise(resolve => releases.push(() => { running -= 1; resolve('ok'); }));
  };
  const first = gate.run({ key: 'a', timeoutMs: 8000, task });
  const second = gate.run({ key: 'b', timeoutMs: 8000, task });
  await flush();
  assert.equal(peak, 2);
  assert.equal(gate.stats().active, 2);
  releases.forEach(release => release());
  assert.deepEqual((await Promise.all([first, second])).map(result => result.value), ['ok', 'ok']);
});

test('a follower can time out without cancelling the shared snapshot read', async () => {
  const time = clock();
  const gate = createBigRowGate({ limit: 1, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  let release;
  const leader = gate.run({
    key: 'snapshot',
    timeoutMs: 8000,
    singleFlight: true,
    task: () => new Promise(resolve => { release = () => resolve('done'); }),
  });
  await flush();
  const follower = gate.run({
    key: 'snapshot',
    timeoutMs: 25,
    singleFlight: true,
    task: () => { throw new Error('second query'); },
  });
  time.advance(25);
  await assert.rejects(follower, error => error.code === 'QUERY_READ_TIMEOUT' && error.bigRowWaitMs === 25);
  release();
  assert.equal((await leader).value, 'done');
  assert.equal((await leader).shared, false);
});

test('the read gate does not block a write that never takes it', async () => {
  const time = clock();
  const gate = createBigRowGate({ limit: 1, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer });
  const held = gate.run({
    key: 'snapshot',
    timeoutMs: 8000,
    task: () => new Promise(() => {}),
  });
  await flush();
  let wrote = false;
  await Promise.resolve().then(() => { wrote = true; });
  assert.equal(wrote, true);
  assert.equal(gate.stats().active, 1);
  assert.equal(held instanceof Promise, true);
});

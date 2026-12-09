export function creditRecordedListening(order, report, required, now = Date.now()) {
  const { session, seconds } = report;
  if (report.index !== order.index || typeof session !== 'string' || !/^[a-f0-9-]{36}$/i.test(session) ||
      typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return false;
  const previous = order.recordedTiming;
  if (previous?.id !== session || previous.index !== order.index) {
    order.recordedTiming = { id: session, index: order.index, seconds, at: now };
    order.last = now;
    return true;
  }
  const observed = Math.max(previous.seconds, seconds);
  if (observed === previous.seconds || now <= previous.at) return false;
  // Do not carry an oversized media report forward into future ticks.
  const listened = Math.min(observed - previous.seconds, (now - previous.at) / 1000) + (previous.fraction ?? 0);
  const additional = Math.floor(listened);
  order.elapsed = Math.min(required, order.elapsed + additional);
  order.recordedTiming = { id: session, index: order.index, seconds: observed, at: now, fraction: listened - additional };
  order.last = now;
  return true;
}

function flagOn(value) {
  const flag = String(value ?? '').trim().toLowerCase();
  return flag === 'true' || flag === '1';
}

export function maintenanceEnabled(env = process.env) {
  return flagOn(env.MAINTENANCE_MODE);
}

export function testHooksEnabled(env = process.env) {
  return env.NODE_ENV === 'test';
}

export function catalogOutageEnabled(env = process.env) {
  return testHooksEnabled(env) && flagOn(env.SEO_CATALOG_OUTAGE);
}

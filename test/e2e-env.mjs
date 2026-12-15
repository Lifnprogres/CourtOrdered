const omittedExact = new Set([
  'DATABASE_URL',
  'REQUIRE_POSTGRES',
  'RESEND_API_KEY',
  'ENABLE_EMAIL',
  'EMAIL_FROM',
  'ADMIN_EMAIL',
  'DATABASE_CA_CERT',
]);

const omittedPrefixes = ['RESEND_', 'PAYPAL_', 'STRIPE_', 'GOOGLE_'];

export function omitProductionEnv(source = {}) {
  const env = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') continue;
    if (omittedExact.has(key) || omittedPrefixes.some(prefix => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  return env;
}

export function e2eServerEnv(source, extra = {}) {
  return {
    ...omitProductionEnv(source),
    PORT: '3011',
    BASE_URL: 'http://127.0.0.1:3011',
    DEMO: 'false',
    ENABLE_SALES: 'true',
    ENABLE_ZELLE: 'true',
    ENABLE_ZELLE_CHECKOUT: 'false',
    ZELLE_RECIPIENT: 'payee@example.com',
    ENABLE_STRIPE: 'true',
    STRIPE_SECRET_KEY: 'sk_test_51234567890',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    ENABLE_OFFICIAL_CERTIFICATES: 'true',
    APPROVED_CERTIFICATE_COURSES: 'anger-4,anger-8,course-dui-awareness-4h',
    NODE_ENV: 'test',
    ...extra,
  };
}

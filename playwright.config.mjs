import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test',
  testMatch: 'e2e.spec.mjs',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:3011',
    viewport: { width: 1280, height: 900 },
  },
  webServer: {
    command: 'node test/e2e-server.mjs',
    url: 'http://127.0.0.1:3011/api/health',
    timeout: 60_000,
    reuseExistingServer: false,
  },
});

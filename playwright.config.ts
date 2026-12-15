import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list']],
  timeout: 45_000,
  use: {
    baseURL: 'http://127.0.0.1:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command:
      'rm -f /tmp/iuin-e2e.sqlite /tmp/iuin-e2e.sqlite-wal /tmp/iuin-e2e.sqlite-shm && PORT=3100 IUIN_DB_PATH=/tmp/iuin-e2e.sqlite MOCK_MODE=true ALLOW_INSECURE_LOCAL_DEV=true REQUIRE_API_KEY=false npx tsx server.ts',
    url: 'http://127.0.0.1:3100/health',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

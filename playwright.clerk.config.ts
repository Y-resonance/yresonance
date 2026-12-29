import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config';

// Clerk browser suite: the signed-out landing shell and one real Clerk sign-in. Needs a Clerk
// development instance (see tests/e2e/support/clerk-credentials.ts), so CI skips it on forks.
const clerkTests = ['**/public-shell.spec.ts', '**/clerk-sign-in.spec.ts'];

export default defineConfig({
  ...baseConfig,
  // Every worker shares one Clerk development instance, and Clerk development instances
  // rate-limit hard: above two workers the app stalls before Clerk reports as loaded.
  workers: 2,
  retries: process.env.CI ? 2 : 0,
  projects: [
    {
      name: 'clerk',
      testMatch: clerkTests,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'clerk-mobile',
      grep: /@mobile/,
      testMatch: '**/public-shell.spec.ts',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'bun run dev',
    url: baseConfig.use?.baseURL + '/health',
    // Opt-in, because attaching to whatever already listens on the port has produced runs
    // against a stale build.
    reuseExistingServer: process.env.YRESONANCE_E2E_REUSE_SERVER === '1',
    timeout: 120_000,
    // No query runs here, so the query container stays off.
    env: {
      YRESONANCE_PORT: process.env.YRESONANCE_E2E_PORT ?? '3140',
      YRESONANCE_ENABLE_CONTAINERS: '0',
    },
  },
});

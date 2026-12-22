import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config';

const config = 'tests/e2e/support/vite.config.ts';
const port = new URL(baseConfig.use!.baseURL!).port;

const mobileOnly = ['**/builder-rows-mobile.spec.ts', '**/dashboard-mobile.spec.ts'];
const mobile = [
  ...mobileOnly,
  '**/dashboard-collaborators.spec.ts',
  '**/dashboard-pages.spec.ts',
  '**/docs.spec.ts',
  '**/datasource-fields.spec.ts',
];
// Owned by the full-stack, Clerk and preview suites.
const otherSuites = [
  '**/full-stack-*.spec.ts',
  '**/clerk-sign-in.spec.ts',
  '**/public-shell.spec.ts',
  '**/preview-smoke.spec.ts',
];

export default defineConfig({
  ...baseConfig,
  retries: process.env.CI ? 2 : 0,
  workers: 2,
  use: { ...baseConfig.use, trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure' },
  projects: [
    {
      name: 'desktop-ui',
      testIgnore: [...otherSuites, ...mobileOnly],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-ui',
      testMatch: mobile,
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: `bun run prepare:preview-example && vite build --config ${config} && vite preview --config ${config} --strictPort --port ${port}`,
    url: baseConfig.use?.baseURL + '/health',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

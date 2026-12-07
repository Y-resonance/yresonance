import { defineConfig, devices } from '@playwright/test';
import baseConfig from './playwright.config';

const desktopOnly = [
  '**/builder-performance.spec.ts',
  '**/builder-keyboard.spec.ts',
  '**/builder-selection.spec.ts',
  '**/builder-edge-scroll.spec.ts',
  '**/builder-formula.spec.ts',
  '**/builder-formatting.spec.ts',
  '**/builder-collaboration.spec.ts',
  '**/dashboard-header.spec.ts',
];
const mobileOnly = '**/builder-rows-mobile.spec.ts';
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
  projects: [
    {
      name: 'desktop-ui',
      testIgnore: [...otherSuites, mobileOnly],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-ui',
      testIgnore: [...otherSuites, ...desktopOnly],
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'bun run dev --mode e2e-ui',
    url: baseConfig.use?.baseURL + '/health',
    reuseExistingServer: false,
    timeout: 120_000,
    // Mocked API tests do not need query containers or a pre-existing server.
    env: {
      YRESONANCE_PORT: process.env.YRESONANCE_E2E_PORT ?? '3140',
      YRESONANCE_ENABLE_CONTAINERS: '0',
    },
  },
});

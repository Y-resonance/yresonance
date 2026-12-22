import { defineConfig, devices } from '@playwright/test';
import { E2E_OIDC_CLIENT_ID } from './tests/e2e/support/oidc-provider';

// Full-stack browser suite: the real API, Postgres and query execution, signed in through the
// production oidc() adapter against a stand-in provider. Needs no secrets. The other suites,
// playwright.ui.config.ts and playwright.clerk.config.ts, reuse this file's shared settings.

export const port = resolvePort(process.env.YRESONANCE_E2E_PORT);
const providerPort = port + 1;
const baseURL = `http://localhost:${port}`;
const enableQueryContainers = Boolean(process.env.CI);

function resolvePort(value: string | undefined) {
  if (!value) return 3140;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65534)
    throw new Error(`YRESONANCE_E2E_PORT must be a port number, received "${value}".`);
  return parsed;
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  // All signed-in flows share one Vite server and its cold module transforms.
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'line',
  expect: { timeout: 15_000 },
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'full-stack',
      testMatch: '**/full-stack-*.spec.ts',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  // Attaching to whatever already listens on a port has produced runs against a stale build,
  // so neither server is ever reused.
  webServer: [
    {
      command: 'bun tests/e2e/support/oidc-provider.ts',
      url: `http://localhost:${providerPort}/.well-known/openid-configuration`,
      reuseExistingServer: false,
      env: { OIDC_PROVIDER_PORT: String(providerPort) },
    },
    {
      command: 'bun run dev --mode e2e-full-stack',
      url: `${baseURL}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        // Vite reads the port from here and points the dev data service at the same origin.
        YRESONANCE_PORT: String(port),
        YRESONANCE_ENABLE_CONTAINERS: enableQueryContainers ? '1' : '0',
        OIDC_ISSUER_URL: `http://localhost:${providerPort}`,
        OIDC_CLIENT_ID: E2E_OIDC_CLIENT_ID,
        OIDC_CLIENT_SECRET: 'e2e-only',
        OIDC_SESSION_SECRET: 'yresonance-e2e-session-secret-not-for-real-use',
      },
    },
  ],
});

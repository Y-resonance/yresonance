// The hosted deployment config with the self-hosting auth adapter, for the full-stack browser
// suite. `vite dev --mode e2e-full-stack` builds the app from it, and the suite's stand-in
// provider (oidc-provider.ts) signs users in. Everything else is the hosted setup.
import { oidc } from '../../../src/platform/adapters/oidc';
import { defineConfig } from '../../../src/platform/config';
import hosted from '../../../cloud/yresonance.config';

export default defineConfig({
  ...hosted,
  auth: oidc(async (userId) => (userId === 'e2e-user' ? { isAdmin: true } : null)),
  rest: {
    enabled: true,
    resourceUrl: 'http://localhost:' + (process.env.YRESONANCE_PORT ?? '3140') + '/v1',
    clientIds: ['reports'],
  },
});

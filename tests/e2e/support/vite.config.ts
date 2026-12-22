import { defineConfig } from 'vite';
import { yresonance } from '../../../src/platform/vite.ts';

export default defineConfig({
  plugins: [
    yresonance({
      config: 'tests/e2e/support/ui.config.ts',
      authUi: 'tests/e2e/support/auth-ui.tsx',
    }),
  ],
  // Never mix the test session with deployable output.
  environments: {
    client: { build: { outDir: '.generated/ui/client' } },
    ssr: { build: { outDir: '.generated/ui/server' } },
  },
});

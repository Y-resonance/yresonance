import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { authUiAlias } from './src/platform/auth-ui-alias.ts';

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: [
      authUiAlias({
        config: fromRoot('./cloud/yresonance.config.ts'),
        adapters: fromRoot('./src/platform/adapters'),
      }),
    ],
  },
  test: {
    // Keep per-file isolation without starting a Node process per core in every worktree.
    pool: 'threads',
    maxWorkers: Math.min(3, availableParallelism()),
    include: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'container/**/*.test.ts',
      'scripts/**/*.test.ts',
      'cloud/**/*.test.ts',
    ],
  },
});

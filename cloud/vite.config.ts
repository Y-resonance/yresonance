import { fileURLToPath } from 'node:url';
import { cloudflare, type CloudflareConfig } from '@cloudflare/vite-plugin';
import { bindings } from 'cf/config';
import posthog from '@posthog/rollup-plugin';
import { defineConfig } from 'vite';
import { fileDataPlugin } from '../dev/file-data-plugin.ts';
import { queryEnginePlugin } from '../dev/query-engine-plugin.ts';
import { posthogHosts } from '../src/analytics/config';
import { yresonance } from '../src/platform/vite.ts';

// Browser tests run the dev server on their own port; the dev data service must follow it.
const devPort = resolveDevPort(process.env.YRESONANCE_PORT);
const devDataBaseUrl = `http://localhost:${devPort}/__dev-data`;
const enableDevContainers = process.env.YRESONANCE_ENABLE_CONTAINERS === '1';
const uploadPostHogSourceMaps = process.env.POSTHOG_UPLOAD_SOURCEMAPS === 'true';

if (uploadPostHogSourceMaps && (!process.env.POSTHOG_API_KEY || !process.env.POSTHOG_PROJECT_ID))
  throw new Error('PostHog source map upload requires POSTHOG_API_KEY and POSTHOG_PROJECT_ID.');

function resolveDevPort(value: string | undefined) {
  if (!value) return 3000;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(`YRESONANCE_PORT must be a port number, received "${value}".`);
  return port;
}

const textValue = (config: CloudflareConfig, name: string) => {
  const binding = config.worker.env?.[name];
  return binding?.type === 'text' ? binding.value : undefined;
};

// Builds take PostHog settings from the CI environment, falling back to cloud/cloudflare.config.ts.
function withPostHog(config: CloudflareConfig): CloudflareConfig {
  return {
    ...config,
    worker: {
      ...config.worker,
      env: {
        ...config.worker.env,
        POSTHOG_ENABLED: bindings.text(
          process.env.POSTHOG_ENABLED ?? textValue(config, 'POSTHOG_ENABLED') ?? 'false',
        ),
        POSTHOG_PROJECT_TOKEN: bindings.text(
          process.env.POSTHOG_PROJECT_TOKEN ?? textValue(config, 'POSTHOG_PROJECT_TOKEN') ?? '',
        ),
        POSTHOG_HOST: bindings.text(
          process.env.POSTHOG_HOST ?? textValue(config, 'POSTHOG_HOST') ?? '',
        ),
      },
    },
  };
}

// Dev replaces every deployed variable, so production values never reach a local server.
// Secrets and resource bindings stay; local signing secrets are set here as plain variables.
function withDevVars(config: CloudflareConfig): CloudflareConfig {
  const resourceBindings = Object.entries(config.worker.env ?? {}).filter(
    ([, binding]) => binding.type !== 'text',
  );
  const vars: Record<string, string | undefined> = {
    APP_ENV: 'development',
    POSTHOG_ENABLED: process.env.POSTHOG_ENABLED ?? 'false',
    POSTHOG_PROJECT_TOKEN:
      process.env.POSTHOG_PROJECT_TOKEN ?? textValue(config, 'POSTHOG_PROJECT_TOKEN'),
    POSTHOG_HOST: process.env.POSTHOG_HOST ?? textValue(config, 'POSTHOG_HOST'),
    QUERY_CACHE_NAME: 'yresonance-query-cache-development',
    DATA_SOURCE_BASE_URL: enableDevContainers ? 'r2://yresonance-data' : devDataBaseUrl,
    QUERY_DATA_SOURCE_BASE_URL: enableDevContainers ? 'r2://yresonance-data' : devDataBaseUrl,
    INTERNAL_R2_SIGNING_SECRET:
      process.env.INTERNAL_R2_SIGNING_SECRET ?? 'yresonance-local-internal-r2-only',
    UPLOAD_SIGNING_SECRET: process.env.UPLOAD_SIGNING_SECRET ?? 'yresonance-local-upload-only',
    ...Object.fromEntries(
      [
        'GOOGLE_OAUTH_CLIENT_ID',
        'GOOGLE_OAUTH_CLIENT_SECRET',
        'GOOGLE_OAUTH_REDIRECT_URI',
        'GOOGLE_OAUTH_HOSTED_DOMAIN',
        'OIDC_ISSUER_URL',
        'REST_ENABLED',
        'REST_RESOURCE_URL',
        'REST_CLIENT_IDS',
        'YRESONANCE_PORT',
        'OIDC_CLIENT_ID',
        'OIDC_CLIENT_SECRET',
        'OIDC_SESSION_SECRET',
        'RESET_ADMIN_TOKEN',
      ].map((name) => [name, process.env[name]]),
    ),
  };
  return {
    ...config,
    worker: {
      ...config.worker,
      env: {
        ...Object.fromEntries(resourceBindings),
        ...Object.fromEntries(
          Object.entries(vars).flatMap(([name, value]) =>
            value === undefined ? [] : [[name, bindings.text(value)]],
          ),
        ),
      },
    },
  };
}

// Cloudflare images are amd64. DuckDB's native binding crashes when Docker emulates that
// architecture on Apple Silicon, so local queries run in Vite instead. Linux CI opts in to the
// real container and local R2 bindings with YRESONANCE_ENABLE_CONTAINERS=1.
function withoutContainers(config: CloudflareConfig): CloudflareConfig {
  return {
    ...config,
    containers: [],
    worker: {
      ...config.worker,
      exports: Object.fromEntries(
        Object.entries(config.worker.exports ?? {}).map(([name, entry]) => {
          if (!('container' in entry)) return [name, entry];
          const { container: _container, ...withoutContainer } = entry;
          return [name, withoutContainer];
        }),
      ),
    },
  };
}

export default defineConfig(({ command, mode }) => ({
  build: {
    minify: 'oxc',
    sourcemap: uploadPostHogSourceMaps ? 'hidden' : false,
  },
  resolve: {
    // UI tests replace both halves of the auth adapter. Never replace auth in a deployable build.
    alias:
      command === 'serve' && mode === 'e2e-ui'
        ? [
            {
              find: /^.*\/platform\/adapters\/clerk$/,
              replacement: fileURLToPath(
                new URL('../tests/e2e/support/auth-server.ts', import.meta.url),
              ),
            },
          ]
        : [],
  },
  server: {
    port: devPort,
    strictPort: true,
    // Miniflare writes local state, and the Cloudflare plugin writes types and Build Output, here.
    watch: { ignored: ['**/.cloudflare/**', '**/.wrangler/**'] },
  },
  plugins: [
    fileDataPlugin(),
    queryEnginePlugin(),
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      config: (config) => {
        if (command !== 'serve') return withPostHog(config);
        const dev = withDevVars(config);
        return enableDevContainers ? dev : withoutContainers(dev);
      },
    }),
    // The same app build a self-hoster runs, here with the hosted service's config file. The
    // full-stack browser suite swaps in the self-hosting auth adapter; never in a build.
    yresonance({
      config:
        command === 'serve' && mode === 'e2e-full-stack'
          ? 'tests/e2e/support/yresonance.config.ts'
          : 'cloud/yresonance.config.ts',
      authUi:
        command === 'serve' && mode === 'e2e-ui' ? 'tests/e2e/support/auth-ui.tsx' : undefined,
    }),
    ...(command === 'build' && uploadPostHogSourceMaps
      ? [
          posthog({
            personalApiKey: process.env.POSTHOG_API_KEY!,
            projectId: process.env.POSTHOG_PROJECT_ID!,
            host: posthogHosts(process.env.POSTHOG_HOST ?? 'https://eu.i.posthog.com').uiHost,
            sourcemaps: {
              enabled: true,
              deleteAfterUpload: true,
              releaseName: 'yresonance',
              releaseVersion: process.env.GITHUB_SHA,
            },
          }),
        ]
      : []),
  ],
}));

import { existsSync, readFileSync } from 'node:fs';
import { bindings, defineConfig, defineContainer, exports } from 'cf/config';
import { accountId, branchResourcesPath, branchResourcesSchema, workerName } from './resources.ts';
import * as entrypoint from './server.ts' with { type: 'cf-worker' };

// Resources of the hosted service. One config, three targets:
// - production: `vite build`
// - the shared preview Worker: `vite build --mode preview`
// - branch Previews: builds with CLOUDFLARE_PREVIEW_BUILD=true, bound to the isolated resources
//   that `cloud/scripts/preview-resources.ts prepare` provisions (see cloud/resources.ts).
// Local dev overrides vars and containers in cloud/vite.config.ts.

type Target = {
  name: string;
  appEnv: string;
  mcpResourceUrl?: string;
  clickhouseDatabase: string;
  queryCacheName: string;
  bucket: string;
  hyperdriveId: string;
  kvNamespaceId: string;
  analyticsDataset: string;
  // The existing container application. Each Durable Object namespace holds exactly one, and a
  // different name makes the deploy try to create a second one, which Cloudflare rejects.
  containerName: string;
  maxContainers: number;
  domains?: string[];
  previewUrls?: boolean;
};

const production: Target = {
  name: workerName,
  appEnv: 'production',
  clickhouseDatabase: 'yresonance_production',
  queryCacheName: 'yresonance-query-cache',
  bucket: 'yresonance-data',
  hyperdriveId: 'ccc3b5bc67314be5b8ee5ddc6a6486bd',
  kvNamespaceId: '54b4bb2fee024effa8e3bc5f995aea17',
  analyticsDataset: 'yresonance_product',
  containerName: 'yresonance-queryenginecontainer',
  maxContainers: 5,
  domains: ['yresonance.com'],
  previewUrls: true,
};

// Deliberate shared deployments with `bun run deploy:preview`.
const sharedPreview: Target = {
  name: 'yresonance-preview',
  appEnv: 'preview',
  clickhouseDatabase: 'yresonance_preview_shared',
  queryCacheName: 'yresonance-query-cache-preview',
  bucket: 'yresonance-data-preview',
  hyperdriveId: 'da428f6707c2447db29ced6da0a723b4',
  kvNamespaceId: '47783b0d496e4257bb1fe168cfbf28f6',
  analyticsDataset: 'yresonance_product_preview',
  // Wrangler appended the environment name.
  containerName: 'yresonance-preview-queryenginecontainer-preview',
  maxContainers: 2,
  previewUrls: true,
};

// A branch Preview belongs to the production Worker and must never bind production storage.
function branchPreview(): Target {
  if (!existsSync(branchResourcesPath))
    throw new Error(
      'Branch Preview builds need isolated resources. Run `bun run build:branch-preview`.',
    );
  const resources = branchResourcesSchema.parse(
    JSON.parse(readFileSync(branchResourcesPath, 'utf8')),
  );
  return {
    name: workerName,
    appEnv: 'preview',
    // Pin OAuth to the stable branch alias, never to an incoming Host header.
    mcpResourceUrl:
      process.env.WORKERS_CI_BRANCH === 'mcp-preview'
        ? 'https://mcp-preview-yresonance.rundown.workers.dev/mcp'
        : undefined,
    clickhouseDatabase: resources.clickhouseDatabase,
    queryCacheName: resources.resourceName,
    bucket: resources.resourceName,
    hyperdriveId: resources.hyperdriveId,
    kvNamespaceId: resources.kvNamespaceId,
    analyticsDataset: 'yresonance_product_preview',
    containerName: resources.containerName,
    maxContainers: 2,
  };
}

function config(target: Target) {
  const queryEngine = defineContainer({
    name: target.containerName,
    image: { dockerfile: './Dockerfile' },
    maxInstances: target.maxContainers,
    instanceType: 'basic',
    constraints: { regions: ['WEUR'] },
  });
  return {
    accountId,
    worker: {
      name: target.name,
      entrypoint,
      compatibilityDate: '2026-08-29',
      compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
      previewUrls: target.previewUrls,
      domains: target.domains,
      observability: {
        enabled: true,
        logs: { enabled: true, headSamplingRate: 1, invocationLogs: true },
        traces: { enabled: true, headSamplingRate: 0.1 },
      },
      env: {
        APP_ENV: bindings.text(target.appEnv),
        ...(process.env.REST_ENABLED === 'true'
          ? {
              REST_ENABLED: bindings.text('true'),
              REST_RESOURCE_URL: bindings.text(process.env.REST_RESOURCE_URL ?? ''),
              REST_CLIENT_IDS: bindings.text(process.env.REST_CLIENT_IDS ?? ''),
            }
          : {}),
        ...(target.mcpResourceUrl
          ? { MCP_RESOURCE_URL: bindings.text(target.mcpResourceUrl) }
          : {}),
        POSTHOG_ENABLED: bindings.text('false'),
        POSTHOG_PROJECT_TOKEN: bindings.text(''),
        POSTHOG_HOST: bindings.text('https://eu.i.posthog.com'),
        CLICKHOUSE_DATABASE: bindings.text(target.clickhouseDatabase),
        QUERY_CACHE_NAME: bindings.text(target.queryCacheName),
        CLOUDFLARE_ACCOUNT_ID: bindings.text(accountId),
        R2_BUCKET_NAME: bindings.text(target.bucket),
        DATA_SOURCE_BASE_URL: bindings.text(`r2://${target.bucket}`),
        QUERY_DATA_SOURCE_BASE_URL: bindings.text(`r2://${target.bucket}`),
        CLERK_SECRET_KEY: bindings.secret(),
        INTERNAL_R2_SIGNING_SECRET: bindings.secret(),
        UPLOAD_SIGNING_SECRET: bindings.secret(),
        RESET_ADMIN_TOKEN: bindings.secret(),
        HYPERDRIVE: bindings.hyperdrive({
          id: target.hyperdriveId,
          // TanStack prerenders Docs in a local preview server for every build target.
          dev: { connectionString: 'postgres://yresonance:yresonance@localhost:5432/yresonance' },
        }),
        QUERY_CACHE: bindings.kv({ id: target.kvNamespaceId }),
        DATA: bindings.r2({ name: target.bucket }),
        PRODUCT_ANALYTICS: bindings.analyticsEngineDataset({ name: target.analyticsDataset }),
        // Resizes dashboard images. See docs/preview-environments.md for the shared quota.
        IMAGES: bindings.images(),
      },
      // Replaces Wrangler's `new_sqlite_classes` migration; the namespace and its data stay.
      // The Worker reaches it as `exports.QueryEngineContainer` from `cloudflare:workers`.
      exports: {
        QueryEngineContainer: exports.durableObject({ storage: 'sqlite', container: queryEngine }),
      },
    },
    containers: [queryEngine],
  };
}

export default defineConfig((ctx) => {
  if (ctx.isPreview) return config(branchPreview());
  return config(ctx.mode === 'preview' ? sharedPreview : production);
});

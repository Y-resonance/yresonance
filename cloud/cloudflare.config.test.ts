import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadAndParseConfig } from '@cloudflare/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { branchResourcesPath } from './resources';

// Evaluates the real config the way the Vite plugin and `cf deploy` do.
const configPath = fileURLToPath(new URL('../cloudflare.config.ts', import.meta.url));
const load = async (ctx: { isPreview: boolean; mode: string }) => {
  const { config } = await loadAndParseConfig(configPath, ctx);
  if (!config.worker) throw new Error('cloudflare.config.ts defines no Worker.');
  return { ...config, worker: config.worker };
};

describe('hosted Cloudflare config', () => {
  let preparedResources: string | undefined;
  beforeEach(() => {
    preparedResources = existsSync(branchResourcesPath)
      ? readFileSync(branchResourcesPath, 'utf8')
      : undefined;
    rmSync(branchResourcesPath, { force: true });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    if (preparedResources === undefined) rmSync(branchResourcesPath, { force: true });
    else writeFileSync(branchResourcesPath, preparedResources);
  });

  it('keeps the existing container application and Durable Object namespace in production', async () => {
    const { worker, containers } = await load({ isPreview: false, mode: 'production' });

    expect(worker.name).toBe('yresonance');
    expect(worker.domains).toEqual(['yresonance.com']);
    expect(worker.env).not.toHaveProperty('MCP_RESOURCE_URL');
    expect(containers).toEqual([
      expect.objectContaining({
        name: 'yresonance-queryenginecontainer',
        maxInstances: 5,
        constraints: { regions: ['WEUR'] },
      }),
    ]);
    expect(worker.exports).toEqual({
      QueryEngineContainer: {
        type: 'durable-object',
        storage: 'sqlite',
        container: 'yresonance-queryenginecontainer',
      },
    });
  });

  it('binds a branch Preview to its prepared resources instead of production storage', async () => {
    writeFileSync(
      branchResourcesPath,
      JSON.stringify({
        hyperdriveId: 'branch-hyperdrive',
        kvNamespaceId: 'branch-kv',
        resourceName: 'yresonance-branch-0123456789abcdef',
        clickhouseDatabase: 'yresonance_preview_0123456789abcdef',
        containerName: 'yresonance_feature-report_QueryEngineContainer',
      }),
    );

    vi.stubEnv('WORKERS_CI_BRANCH', 'feature/report');
    const { worker, containers } = await load({ isPreview: true, mode: 'production' });
    expect(worker.env).not.toHaveProperty('MCP_RESOURCE_URL');
    vi.stubEnv('WORKERS_CI_BRANCH', 'mcp-preview');
    const mcp = await load({ isPreview: true, mode: 'production' });
    expect(mcp.worker.env).toMatchObject({
      MCP_RESOURCE_URL: { value: 'https://mcp-preview-yresonance.rundown.workers.dev/mcp' },
    });

    expect(worker.domains).toBeUndefined();
    expect(worker.env).toMatchObject({
      APP_ENV: { type: 'text', value: 'preview' },
      HYPERDRIVE: { type: 'hyperdrive', id: 'branch-hyperdrive' },
      QUERY_CACHE: { type: 'kv', id: 'branch-kv' },
      DATA: { type: 'r2', name: 'yresonance-branch-0123456789abcdef' },
      DATA_SOURCE_BASE_URL: { value: 'r2://yresonance-branch-0123456789abcdef' },
      CLICKHOUSE_DATABASE: { value: 'yresonance_preview_0123456789abcdef' },
      PRODUCT_ANALYTICS: { name: 'yresonance_product_preview' },
    });
    expect(containers).toEqual([
      expect.objectContaining({
        name: 'yresonance_feature-report_QueryEngineContainer',
        maxInstances: 2,
      }),
    ]);
  });

  it('refuses a branch Preview build without prepared resources', async () => {
    await expect(load({ isPreview: true, mode: 'production' })).rejects.toThrow(
      /isolated resources/,
    );
  });

  it('deploys the shared preview Worker with --mode preview', async () => {
    const { worker, containers } = await load({ isPreview: false, mode: 'preview' });

    expect(worker.name).toBe('yresonance-preview');
    expect(containers).toEqual([
      expect.objectContaining({ name: 'yresonance-preview-queryenginecontainer-preview' }),
    ]);
    expect(worker.domains).toBeUndefined();
    expect(worker.env).toMatchObject({
      HYPERDRIVE: { id: 'da428f6707c2447db29ced6da0a723b4' },
      DATA: { name: 'yresonance-data-preview' },
    });
  });
});

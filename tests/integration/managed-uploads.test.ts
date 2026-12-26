import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { env } from 'cloudflare:workers';
import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { database } from '#/server/database.server';
import { dataSources, datasourceUploads } from '#/db/schema';
import type { DataSourceRecord } from '#/query/types';
import { callService, signInToNewWorkspace } from './fixtures';
import { queryEngine } from './doubles/query-engine';

const originalBase = process.env.DATA_SOURCE_BASE_URL;
afterEach(() => {
  process.env.DATA_SOURCE_BASE_URL = originalBase;
  vi.restoreAllMocks();
});

// Real service, Postgres claims, and R2 staging; only the two engine transports are substituted.
test.each([
  { backend: 'duckdb', format: 'csv' },
  { backend: 'duckdb', format: 'parquet' },
  { backend: 'clickhouse', format: 'csv' },
  { backend: 'clickhouse', format: 'parquet' },
] as const)(
  '$backend $format import rolls back a failed registration and can retry',
  async ({ backend, format }) => {
    process.env.DATA_SOURCE_BASE_URL = 'r2://yresonance-data';
    process.env.CLICKHOUSE_URL = 'https://clickhouse.test';
    process.env.CLICKHOUSE_USER = 'backend';
    process.env.CLICKHOUSE_PASSWORD = 'private-password';
    const workspace = await signInToNewWorkspace();
    const upload = (await callService({
      action: 'prepareDatasourceUpload',
      fileName: `data.${format}`,
      fileSize: 15,
      format,
    })) as {
      key: string;
      cleanupToken: string;
    };
    const convertedKey = upload.key.replace(/\.csv$/iu, '.parquet');
    await env.DATA.put(upload.key, 'original upload');
    queryEngine.answerWith(async (request) => {
      if (request.operation === 'ingestCsv') {
        await env.DATA.put(convertedKey, 'converted parquet');
        return {
          body: {
            ok: true,
            data: { size: 17, etag: null },
            metrics: { queryDurationMs: 1, resultBytes: 0 },
          },
        };
      }
      return {
        body: {
          ok: true,
          data: {
            description: ['amount', 'CampaignName', 'AdId', 'ad_id'].map((column_name) => ({
              column_name,
              column_type: 'DOUBLE',
            })),
            samples: [{ amount: 42 }],
          },
          metrics: { queryDurationMs: 1, resultBytes: 0 },
        },
      };
    });
    const tables = new Set<string>();
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      if (url.hostname !== 'clickhouse.test') return originalFetch(input as RequestInfo, init);
      const request = new Request(input as RequestInfo, init);
      const sql = url.searchParams.get('query') ?? (await request.text());
      const created = sql.match(/^CREATE TABLE (.*?) \(/u)?.[1];
      const dropped = sql.match(/^DROP TABLE IF EXISTS (.*)$/u)?.[1];
      if (created) tables.add(created);
      if (dropped) tables.delete(dropped);
      if (!request.bodyUsed) await request.arrayBuffer();
      return new Response('');
    });
    const request = {
      action: 'registerDatasource',
      name: 'Managed data',
      backend,
      cachePolicy:
        backend === 'duckdb' ? { mode: 'disabled' } : { mode: 'duration', ttlSeconds: 15 },
      cleanupToken: upload.cleanupToken,
      location: { kind: 'object', key: upload.key, format },
    };
    const definitions = {
      fields: [
        { canonicalName: 'campaign_name', description: 'Campaign' },
        { canonicalName: 'ad_id', description: 'Ambiguous' },
      ],
      metrics: [
        { name: 'Total', canonicalName: 'total', expression: 'sum(amount)', semanticType: 'count' },
      ],
    };
    expect(await callService({ ...request, definitions, previewOnly: true })).toMatchObject({
      changes: expect.arrayContaining([
        expect.stringMatching(/Skipped ad_id.*ambiguous/),
        expect.stringMatching(/Changed CampaignName/),
      ]),
    });
    expect(tables.size).toBe(0);
    const failedRegistration = vi
      .spyOn(NodePgDatabase.prototype, 'transaction')
      .mockRejectedValueOnce(new Error('Registration unavailable'));
    await expect(callService(request)).rejects.toThrow('Registration unavailable');
    failedRegistration.mockRestore();
    const db = database();
    expect(await env.DATA.get(upload.key)).not.toBeNull();
    expect((await env.DATA.get(convertedKey)) !== null).toBe(format === 'parquet');
    expect(tables.size).toBe(0);
    expect(
      await db.query.datasourceUploads.findFirst({ where: eq(datasourceUploads.key, upload.key) }),
    ).toMatchObject({ status: 'pending', claimId: null });
    expect(
      await db.query.dataSources.findMany({
        where: eq(dataSources.workspaceId, workspace.workspaceId),
      }),
    ).toEqual([]);

    const registered = (await callService({
      ...request,
      definitions: {
        ...definitions,
        fields: [{ canonicalName: 'campaign_name', description: 'My override' }],
      },
    })) as DataSourceRecord;
    expect(
      await callService({ action: 'describeDatasource', dataSourceId: registered.id }),
    ).toMatchObject({
      cachePolicy: request.cachePolicy,
      fields: expect.arrayContaining([
        expect.objectContaining({ columnName: 'CampaignName', description: 'My override' }),
      ]),
      libraryMetrics: [expect.objectContaining({ name: 'Total' })],
    });
    expect(registered.connectorType).toBe(backend === 'duckdb' ? 'duckdb-file' : 'clickhouse');
    expect(
      await db.query.datasourceUploads.findFirst({ where: eq(datasourceUploads.key, upload.key) }),
    ).toBeUndefined();
    expect(
      await db.query.dataSources.findFirst({ where: eq(dataSources.id, registered.id) }),
    ).toMatchObject({ connectorType: registered.connectorType, location: registered.location });
    expect(registered.location).toMatchObject(
      backend === 'clickhouse'
        ? { kind: 'clickhouse', ownership: 'managed' }
        : { kind: 'object', key: convertedKey, format: 'parquet' },
    );
    expect((await env.DATA.get(upload.key)) !== null).toBe(
      backend === 'duckdb' && format === 'parquet',
    );
    expect((await env.DATA.get(convertedKey)) !== null).toBe(backend === 'duckdb');
    expect(tables.size).toBe(backend === 'clickhouse' ? 1 : 0);
  },
);

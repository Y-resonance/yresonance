import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceListing, SourceObject } from '#/data/source.server';
import { defaultDateRange, type DashboardDocument } from '#/domain/schema';
import type { DataSourceRecord, FieldRecord } from '#/query/types';
import {
  DatasourceError,
  DUCKDB_FILE_CONNECTOR,
  resolveDatasourceConnector,
  type WidgetDatasourceQuery,
} from './contract';

const mocks = vi.hoisted(() => ({
  head: vi.fn<(key: string) => Promise<SourceObject | null>>(),
  list: vi.fn<(options: { cursor?: string }) => Promise<SourceListing>>(),
  fetch: vi.fn<(_workspaceId: string, request: Request) => Promise<Response>>(),
  createBudget: vi.fn<(queryId: string, workspaceId: string) => Promise<void>>(),
  finishBudget: vi.fn<(queryId: string) => Promise<number>>().mockResolvedValue(0),
  runPreparedQuery:
    vi.fn<
      (
        dataSource: DataSourceRecord,
        compile: (source: string) => { sql: string; parameters: unknown[] },
      ) => Promise<Record<string, unknown>[]>
    >(),
}));

vi.mock('#/platform/settings', () => ({
  settings: () => ({
    R2_BUCKET_NAME: 'test-bucket',
    DATA_SOURCE_BASE_URL: 'r2://test-bucket',
    INTERNAL_R2_SIGNING_SECRET: 'test-secret',
  }),
}));
vi.mock('#/platform/index.server', () => ({
  platform: {
    storage: { head: mocks.head, list: mocks.list },
    queryEngine: { url: () => 'http://engine.test', fetch: mocks.fetch },
  },
}));
vi.mock(import('#/data/internal-r2'), async (original) => ({
  ...(await original()),
  createQueryReadBudget: mocks.createBudget,
  finishQueryReadBudget: mocks.finishBudget,
}));
vi.mock('#/query/duckdb.server', async (original) => ({
  ...(await original<typeof import('#/query/duckdb.server')>()),
  runPreparedQuery: mocks.runPreparedQuery,
}));

import { duckdbFileConnector } from './duckdb-file.server';

const dataSource: DataSourceRecord = {
  id: 'source',
  workspaceId: 'workspace',
  name: 'Report',
  connectorType: DUCKDB_FILE_CONNECTOR,
  location: { kind: 'object', key: 'ws/workspace/report.csv', format: 'csv' },
  version: 'v1',
};
const dateField: FieldRecord = {
  id: 'date',
  dataSourceId: dataSource.id,
  columnName: 'DateStart',
  canonicalName: 'date',
  label: 'Date',
  role: 'dimension',
  semanticType: 'date',
  description: null,
  hidden: false,
  castTo: null,
  sampleValues: null,
  cardinality: null,
};
const costField: FieldRecord = {
  ...dateField,
  id: 'cost',
  columnName: 'MediaCost',
  canonicalName: 'media_cost',
  label: 'Cost',
  role: 'metric',
  semanticType: 'currency',
};
const dashboard: DashboardDocument = {
  id: 'dashboard',
  workspaceId: 'workspace',
  name: 'Dashboard',
  schemaVersion: 3,
  timezone: 'Europe/Berlin',
  defaultDateRange,
  columns: 12,

  pages: [{ id: 'page_overview', name: 'Overview', hidden: false, canvasRows: 10, widgets: [] }],
  createdBy: 'user',
  createdAt: '2026-08-31T00:00:00.000Z',
  updatedAt: '2026-08-31T00:00:00.000Z',
};
const widgetQuery: WidgetDatasourceQuery = {
  kind: 'widget',
  dashboard,
  definition: {
    type: 'scorecard',
    title: 'Cost',
    dataSourceId: dataSource.id,
    dateRangeFieldId: dateField.id,
    metric: {
      source: { kind: 'field', fieldId: costField.id, aggregation: 'sum' },
      dataType: 'currency',
    },
  },
  metadata: { fields: [dateField, costField], calculatedFields: [], libraryMetrics: [] },
  controlState: {},
};

describe('duckdb-file datasource connector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetch.mockImplementation(async () =>
      Response.json({
        ok: true,
        data: { description: [{ column_name: 'MediaCost', column_type: 'DOUBLE' }], samples: [] },
        metrics: { queryDurationMs: 1, resultBytes: 100 },
      }),
    );
  });

  it('executes the existing file datasource from a domain widget definition', async () => {
    mocks.runPreparedQuery.mockImplementation(
      async (_dataSource: DataSourceRecord, compile: (source: string) => { sql: string }) => {
        const compiled = compile('"yresonance_source"');
        expect(compiled.sql).toContain('FROM "yresonance_source"');
        expect(compiled.sql).toContain('SUM("MediaCost")');
        return [{ metric_1: 42 }];
      },
    );

    const rows = await duckdbFileConnector.executeQuery(dataSource, widgetQuery);

    expect(rows).toEqual([{ metric_1: 42 }]);
    expect(mocks.runPreparedQuery).toHaveBeenCalledWith(dataSource, expect.any(Function));
  });

  it('explains and validates the same domain widget definition', async () => {
    const explanation = duckdbFileConnector.explainQuery(dataSource, widgetQuery);
    await duckdbFileConnector.validateQuery(dataSource, widgetQuery);

    expect(explanation.sql).toContain('FROM "yresonance_source"');
    expect(explanation.sql).toContain('SUM("MediaCost")');
  });

  it('rejects a calculated field whose declared type disagrees with its formula', async () => {
    await expect(
      duckdbFileConnector.validateExpression(dataSource, {
        kind: 'calculatedField',
        canonicalName: 'lower_cost',
        expression: 'lower(media_cost)',
        semanticType: 'count',
        metadata: {
          fields: [dateField, { ...costField, semanticType: 'text' }],
          calculatedFields: [],
        },
      }),
    ).rejects.toThrow(/returns text/u);
  });

  it('inspects a file and returns a stable source version', async () => {
    mocks.head.mockResolvedValue({
      key: 'ws/workspace/report.csv',
      size: 128,
      etag: 'etag-1',
      uploaded: new Date('2026-08-31T00:00:00.000Z'),
    });
    const pending = {
      id: dataSource.id,
      workspaceId: dataSource.workspaceId,
      name: dataSource.name,
      connectorType: dataSource.connectorType,
      location: dataSource.location,
    };

    const first = await duckdbFileConnector.inspect(pending);
    const second = await duckdbFileConnector.inspect(pending);

    expect(first.version).toBe(second.version);
    expect(first.description).toEqual([{ column_name: 'MediaCost', column_type: 'DOUBLE' }]);
    expect(mocks.head).toHaveBeenCalledTimes(2);
  });

  it('lists each prefix page once when describing the matching files', async () => {
    const file = { size: 128, uploaded: new Date(), etag: 'etag' };
    mocks.list.mockImplementation(async ({ cursor }) =>
      cursor
        ? { objects: [{ ...file, key: 'reports/b.csv' }], truncated: false }
        : {
            objects: [
              { ...file, key: 'reports/a.csv' },
              { ...file, key: 'reports/c.txt' },
            ],
            truncated: true,
            cursor: 'next',
          },
    );
    await duckdbFileConnector.inspect({
      ...dataSource,
      location: { kind: 'prefix', key: 'reports/', format: 'csv' },
    });
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(mocks.head).not.toHaveBeenCalled();
    const request = mocks.fetch.mock.calls[0]![1];
    const queryId = request.headers.get('x-yresonance-query-id');
    expect(mocks.createBudget).toHaveBeenCalledWith(queryId, dataSource.workspaceId);
    expect(mocks.finishBudget).toHaveBeenCalledWith(queryId);
    expect((await request.text()).match(/\/capability\//gu)).toHaveLength(2);
  });

  it('rejects an unsupported persisted connector type', () => {
    expect(() => resolveDatasourceConnector('unknown', [duckdbFileConnector])).toThrowError(
      new DatasourceError(
        'unsupported_datasource_connector',
        'Datasource connector "unknown" is not supported.',
      ),
    );
  });
});

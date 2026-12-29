import { env } from 'cloudflare:workers';
import { describe, expect, test, vi } from 'vitest';
import { signOut } from './doubles/auth';
import { queryEngine } from './doubles/query-engine';
import {
  addWidget,
  callService,
  createDashboard,
  expectApiError,
  regionControlDefinition,
  scorecardDefinition,
  seedDataSource,
  signInToNewWorkspace,
  withR2Storage,
  type SeededDataSource,
  type TestWorkspace,
} from './fixtures';
import type { DashboardDocument } from '#/domain/schema';

const engineMetrics = { queryDurationMs: 1, queueDurationMs: 0, resultBytes: 2 };

interface QueryResult {
  rows: Array<Record<string, unknown>>;
  columns: unknown[];
  cache: 'hit' | 'miss';
  controlState: { values?: Record<string, unknown[]> };
  page?: number;
  hasMore?: boolean;
  scaleBounds?: Record<string, { min: number; max: number }>;
}

async function seedScorecardDashboard() {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const dashboard = await createDashboard();
  const widget = await addWidget(dashboard.id, scorecardDefinition(source));
  return {
    workspace,
    source,
    dashboardId: dashboard.id,
    pageId: dashboard.pages[0].id,
    widgetId: widget.id,
  };
}

async function addRegionControl(
  dashboardId: string,
  source: SeededDataSource,
  options?: { allowMultiple?: boolean },
) {
  return addWidget(dashboardId, regionControlDefinition(source, options));
}

describe('widget queries', () => {
  test('the compiled query reaches the engine and its rows come back', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    queryEngine.returnRows([{ revenue: 4200 }]);

    const result = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
    })) as QueryResult;

    expect(result.rows).toEqual([{ revenue: 4200 }]);
    expect(queryEngine.queryCalls).toHaveLength(1);
    const [call] = queryEngine.queryCalls;
    expect(call.sql).toContain('/__dev-data/');
    expect(call).not.toHaveProperty('requiresR2Credentials');
  });

  test('a range without a complete day returns no rows without querying the datasource', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    const daysAgo = (amount: number) => ({
      relative: {
        amount,
        unit: 'day' as const,
        direction: 'past' as const,
        anchor: 'startOfDay' as const,
      },
    });

    // Like "This month" on the 1st: it starts today, after the yesterday cutoff.
    const result = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      controlState: { dateRange: { startDate: daysAgo(0), endDate: daysAgo(1) } },
    })) as QueryResult;

    expect(result.rows).toEqual([]);
    expect(result.columns).not.toHaveLength(0);
    expect(queryEngine.queryCalls).toHaveLength(0);
  });

  test('a range that ends before it starts is rejected', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    const daysAgo = (amount: number) => ({
      relative: {
        amount,
        unit: 'day' as const,
        direction: 'past' as const,
        anchor: 'startOfDay' as const,
      },
    });

    // Starting today is only "no complete days yet" when the range also reaches yesterday.
    for (const [start, end] of [
      [1, 7],
      [0, 7],
    ])
      await expectApiError(
        callService({
          action: 'queryWidget',
          dashboardId,
          widgetId,
          controlState: { dateRange: { startDate: daysAgo(start), endDate: daysAgo(end) } },
        }),
        { status: 400, code: 'invalid_date_range' },
      );
    expect(queryEngine.queryCalls).toHaveLength(0);
  });

  test('date dimensions rebucket when a widget crosses a width tier', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const widget = await addWidget(dashboard.id, {
      type: 'line',
      title: 'Revenue by date',
      dataSourceId: source.id,
      dateRangeFieldId: source.fieldIds.day,
      dimension: { fieldId: source.fieldIds.day, dateGranularity: 'auto' },
      metrics: [
        {
          source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
          dataType: 'currency',
        },
      ],
    });
    const controlState = {
      dateRange: {
        startDate: { fixed: '2026-01-01' as const },
        endDate: { fixed: '2026-12-31' as const },
      },
    };

    await callService({
      action: 'queryWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      controlState,
    });
    expect(queryEngine.queryCalls.at(-1)?.sql).toContain(`DATE_TRUNC('month', "day")`);

    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      placement: { x: 0, y: 0, width: 8, height: 3 },
    });
    await callService({
      action: 'queryWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      controlState,
    });
    expect(queryEngine.queryCalls.at(-1)?.sql).toContain(`DATE_TRUNC('week', "day")`);
  });

  test('a cache hit returns the current dashboard’s control IDs', async () => {
    const { source, dashboardId, widgetId } = await seedScorecardDashboard();
    const first = await addRegionControl(dashboardId, source);
    queryEngine.returnRows([{ revenue: 1 }]);
    await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      controlState: { values: { [first.id]: ['north'] } },
    });

    const other = await createDashboard();
    const widget = await addWidget(other.id, scorecardDefinition(source));
    const control = await addRegionControl(other.id, source);
    const values = { [control.id]: ['north'] };
    const result = (await callService({
      action: 'queryWidget',
      dashboardId: other.id,
      widgetId: widget.id,
      controlState: { values },
    })) as QueryResult;

    expect(result.cache).toBe('hit');
    expect(result.controlState.values).toEqual(values);
  });

  test('an identical query is served from KV and a changed control is not', async () => {
    const { source, dashboardId, widgetId } = await seedScorecardDashboard();
    const control = await addRegionControl(dashboardId, source);
    queryEngine.returnRows([{ revenue: 1 }]);

    const first = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      controlState: { values: { [control.id]: ['north'] } },
    })) as QueryResult;
    expect(first.cache).toBe('miss');
    expect(queryEngine.queryCalls).toHaveLength(1);

    const second = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      controlState: { values: { [control.id]: ['north'] } },
    })) as QueryResult;
    expect(second.cache).toBe('hit');
    expect(second.rows).toEqual([{ revenue: 1 }]);
    // A hit must not reach the engine again.
    expect(queryEngine.queryCalls).toHaveLength(1);

    const narrowed = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      controlState: { values: { [control.id]: ['south'] } },
    })) as QueryResult;
    expect(narrowed.cache).toBe('miss');
    expect(queryEngine.queryCalls).toHaveLength(2);

    // One cached entry per distinct control selection.
    expect((await env.QUERY_CACHE.list()).keys).toHaveLength(2);
  });

  test('refresh retries a throttled cache write and still returns fresh rows if replacement fails', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    const query = { action: 'queryWidget', dashboardId, widgetId };
    queryEngine.returnRows([{ revenue: 1 }]);
    await callService(query);
    queryEngine.returnRows([{ revenue: 2 }]);
    const put = vi
      .spyOn(env.QUERY_CACHE, 'put')
      .mockRejectedValueOnce(new Error('KV PUT failed: 429 Too Many Requests'));
    try {
      expect(await callService({ ...query, refresh: true })).toMatchObject({
        rows: [{ revenue: 2 }],
      });
      expect(await callService(query)).toMatchObject({ cache: 'hit', rows: [{ revenue: 2 }] });
      put.mockRejectedValue(new Error('KV PUT failed: 429 Too Many Requests'));
      queryEngine.returnRows([{ revenue: 3 }]);
      expect(await callService({ ...query, refresh: true })).toMatchObject({
        rows: [{ revenue: 3 }],
      });
    } finally {
      put.mockRestore();
    }
  });

  test('file datasources honor custom expiry and disabling without changing the source version', async () => {
    const { source, dashboardId, widgetId } = await seedScorecardDashboard();
    const query = { action: 'queryWidget', dashboardId, widgetId };
    queryEngine.returnRows([{ revenue: 1 }]);
    await callService({
      action: 'updateDatasource',
      dataSourceId: source.id,
      cachePolicy: { mode: 'duration', ttlSeconds: 1 },
    });
    expect(await callService(query)).toMatchObject({ cache: 'miss', rows: [{ revenue: 1 }] });
    queryEngine.returnRows([{ revenue: 2 }]);
    expect(await callService(query)).toMatchObject({ cache: 'hit', rows: [{ revenue: 1 }] });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1001);
    try {
      expect(await callService(query)).toMatchObject({ cache: 'miss', rows: [{ revenue: 2 }] });
    } finally {
      clock.mockRestore();
    }
    await callService({
      action: 'updateDatasource',
      dataSourceId: source.id,
      cachePolicy: { mode: 'disabled' },
    });
    await callService(query);
    await callService(query);
    expect(queryEngine.queryCalls).toHaveLength(4);
  });

  test('a datasource version change invalidates the cached result', async () => {
    const { source, dashboardId, widgetId } = await seedScorecardDashboard();
    queryEngine.returnRows([{ revenue: 1 }]);
    await callService({ action: 'queryWidget', dashboardId, widgetId });
    expect(
      ((await callService({ action: 'queryWidget', dashboardId, widgetId })) as QueryResult).cache,
    ).toBe('hit');

    const { database } = await import('#/server/database.server');
    const { dataSources } = await import('#/db/schema');
    const { eq } = await import('drizzle-orm');
    await database()
      .update(dataSources)
      .set({ version: 'source-v2' })
      .where(eq(dataSources.id, source.id));

    expect(
      ((await callService({ action: 'queryWidget', dashboardId, widgetId })) as QueryResult).cache,
    ).toBe('miss');
  });

  test('share links receive widths only for returned pivot values', async () => {
    const source = await seedDataSource(await signInToNewWorkspace());
    const dashboard = await createDashboard();
    const key = (value: string) => JSON.stringify([source.fieldIds.region, 'string:' + value]);
    const widget = await addWidget(dashboard.id, {
      type: 'table',
      title: 'Sales',
      dataSourceId: source.id,
      dateRangeFieldId: source.fieldIds.day,
      dimensions: [{ fieldId: source.fieldIds.day }],
      pivotDimension: { fieldId: source.fieldIds.region },
      metrics: [
        {
          source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
          dataType: 'currency',
          pivotWidths: { [key('north')]: 90, [key('private')]: 120 },
        },
      ],
      resultLimit: { mode: 'top', amount: 10 },
    });
    const link = (await callService({
      action: 'shareDashboard',
      dashboardId: dashboard.id,
      operation: { kind: 'createLink' },
    })) as { token: string };
    signOut();
    const shared = await callService({ action: 'getSharedDashboard', shareToken: link.token });
    expect(JSON.stringify(shared)).not.toContain('string:private');
    queryEngine.returnRows([{ dimension_1: '2026-01-01', dimension_2: 'north', metric_1: 10 }]);
    const result = (await callService({
      action: 'queryWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      shareToken: link.token,
    })) as QueryResult;
    expect(result.columns[2]).toMatchObject({ pivotWidths: { [key('north')]: 90 } });
    expect(JSON.stringify(result)).not.toContain('string:private');
  });

  test('a paged table reads color scale bounds over the whole result', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const revenue = {
      source: {
        kind: 'field' as const,
        fieldId: source.fieldIds.revenue,
        aggregation: 'sum' as const,
      },
      dataType: 'currency' as const,
    };
    const widget = await addWidget(dashboard.id, {
      type: 'table',
      title: 'Revenue by region',
      dataSourceId: source.id,
      dateRangeFieldId: source.fieldIds.day,
      dimensions: [{ fieldId: source.fieldIds.region }],
      metrics: [
        revenue,
        { ...revenue, colorScale: { style: 'heatmap', color: 'positive' } },
        { ...revenue, colorScale: { style: 'bar', color: 'neutral' } },
      ],
      resultLimit: { mode: 'pagination', amount: 1 },
    });
    queryEngine.answerWith((request) => ({
      body: {
        ok: true,
        data:
          request.operation !== 'query'
            ? []
            : request.sql.includes('AS scaled')
              ? [{ min_1: 1, max_1: 2, min_2: 5, max_2: 900, min_3: null, max_3: null }]
              : [{ dimension_1: 'north', metric_1: 50, metric_2: 50 }],
        metrics: { queryDurationMs: 1, queueDurationMs: 0, resultBytes: 2 },
      },
    }));

    const result = (await callService({
      action: 'queryWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      page: 1,
    })) as QueryResult;

    expect(result.scaleBounds).toEqual({ metric_2: { min: 5, max: 900 } });
    const boundsQuery = queryEngine.queryCalls.find((call) => call.sql.includes('AS scaled'));
    expect(boundsQuery?.sql).not.toContain('LIMIT');
  });

  test('a share link can run the widget query without a session', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    const link = (await callService({
      action: 'shareDashboard',
      dashboardId,
      operation: { kind: 'createLink' },
    })) as { token: string };
    queryEngine.returnRows([{ revenue: 7 }]);

    signOut();
    const result = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      shareToken: link.token,
    })) as QueryResult;
    expect(result.rows).toEqual([{ revenue: 7 }]);
  });
});

describe('viewer table sort', () => {
  async function seedTableOnShareLink() {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const widget = await addWidget(dashboard.id, {
      type: 'table',
      title: 'Revenue by region',
      dataSourceId: source.id,
      dateRangeFieldId: source.fieldIds.day,
      dimensions: [{ fieldId: source.fieldIds.region }],
      metrics: [
        {
          source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
          dataType: 'currency',
        },
      ],
      resultLimit: { mode: 'pagination', amount: 10 },
    });
    const link = (await callService({
      action: 'shareDashboard',
      dashboardId: dashboard.id,
      operation: { kind: 'createLink' },
    })) as { token: string };
    signOut();
    return {
      source,
      query: {
        action: 'queryWidget',
        dashboardId: dashboard.id,
        widgetId: widget.id,
        shareToken: link.token,
      },
    };
  }

  test('orders the rows in the query before paging and caches each sort apart', async () => {
    const { query } = await seedTableOnShareLink();
    queryEngine.returnRows([{ dimension_1: 'north', metric_1: 50 }]);
    const sort = { target: { kind: 'metric', index: 0 }, direction: 'desc' };

    await callService(query);
    await callService({ ...query, sort });
    await callService({ ...query, sort, page: 1 });
    const sorted = (await callService({ ...query, sort })) as QueryResult;

    const [unsortedSql, sortedSql, nextPageSql] = queryEngine.queryCalls.map((call) => call.sql);
    expect(unsortedSql).toContain('ORDER BY 1 ASC LIMIT 11');
    expect(sortedSql).toContain('ORDER BY 2 DESC, 1 ASC LIMIT 11');
    expect(nextPageSql).toContain('ORDER BY 2 DESC, 1 ASC LIMIT 11 OFFSET 10');
    expect(sorted.cache).toBe('hit');
    expect(queryEngine.queryCalls).toHaveLength(3);
  });

  test('a column the table does not show falls back to the saved order', async () => {
    const { source, query } = await seedTableOnShareLink();
    queryEngine.returnRows([{ dimension_1: 'north', metric_1: 50 }]);
    for (const target of [
      { kind: 'metric', index: 1 },
      { kind: 'dimension', fieldId: source.fieldIds.day },
    ])
      await callService({ ...query, sort: { target, direction: 'desc' }, refresh: true });
    expect(queryEngine.queryCalls.map((call) => call.sql)).toEqual([
      expect.stringContaining('ORDER BY 1 ASC LIMIT 11'),
      expect.stringContaining('ORDER BY 1 ASC LIMIT 11'),
    ]);
  });

  test('only tables can be sorted', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    await expectApiError(
      callService({
        action: 'queryWidget',
        dashboardId,
        widgetId,
        sort: { target: { kind: 'metric', index: 0 }, direction: 'desc' },
      }),
      { status: 400, code: 'invalid_sort' },
    );
    expect(queryEngine.queryCalls).toHaveLength(0);
  });
});

describe('drill-down', () => {
  async function seedDrillableBar() {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const widget = await addWidget(dashboard.id, {
      type: 'bar',
      title: 'Revenue by region',
      dataSourceId: source.id,
      dateRangeFieldId: source.fieldIds.day,
      metric: {
        source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
        dataType: 'currency',
      },
      dimension: { fieldId: source.fieldIds.region },
      drillDimensions: [{ fieldId: source.fieldIds.day, dateGranularity: 'month' }],
    });
    return { source, dashboardId: dashboard.id, widgetId: widget.id };
  }

  test('a drill path groups by the next level and filters by the clicked value', async () => {
    const { dashboardId, widgetId } = await seedDrillableBar();

    const top = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
    })) as QueryResult;
    expect(queryEngine.queryCalls.at(-1)?.sql).toContain('"region" AS "dimension_1"');
    expect(top.columns[0]).toMatchObject({ label: 'Region' });

    const drilled = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      drillPath: ['north'],
    })) as QueryResult;
    const call = queryEngine.queryCalls.at(-1)!;
    expect(call.sql).toContain(`DATE_TRUNC('month', "day") AS "dimension_1"`);
    expect(call.sql).toContain('"region" IN (?)');
    expect(call.parameters).toContain('north');
    expect(drilled.columns[0]).toMatchObject({ label: 'Day' });
    // Each level and clicked value is its own cache entry.
    expect(drilled.cache).toBe('miss');
    expect(
      (
        (await callService({
          action: 'queryWidget',
          dashboardId,
          widgetId,
          drillPath: ['south'],
        })) as QueryResult
      ).cache,
    ).toBe('miss');
  });

  test('a drill path deeper than the defined levels is rejected', async () => {
    const { dashboardId, widgetId } = await seedDrillableBar();
    await expectApiError(
      callService({ action: 'queryWidget', dashboardId, widgetId, drillPath: ['north', 'x'] }),
      { status: 400, code: 'invalid_drill_path' },
    );
  });

  test('only the last drill level can be a date', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    await expectApiError(
      callService({
        action: 'addWidget',
        pageId: dashboard.pages[0].id,
        dashboardId: dashboard.id,
        definition: {
          type: 'line',
          title: 'Revenue over time',
          dataSourceId: source.id,
          dateRangeFieldId: source.fieldIds.day,
          metrics: [
            {
              source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
              dataType: 'currency',
            },
          ],
          dimension: { fieldId: source.fieldIds.day },
          drillDimensions: [{ fieldId: source.fieldIds.region }],
        },
        width: 6,
        height: 4,
      }),
      { status: 400, code: 'invalid_drill_dimension' },
    );
  });
});

describe('control validation', () => {
  test('a control the dashboard does not have is rejected', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();

    await expectApiError(
      callService({
        action: 'queryWidget',
        dashboardId,
        widgetId,
        controlState: { values: { widget_does_not_exist: ['north'] } },
      }),
      { status: 400, code: 'unknown_control' },
    );
    expect(queryEngine.queryCalls).toHaveLength(0);
  });

  test('a single-select control refuses several selections', async () => {
    const { source, dashboardId, widgetId } = await seedScorecardDashboard();
    const control = await addRegionControl(dashboardId, source, { allowMultiple: false });

    await expectApiError(
      callService({
        action: 'queryWidget',
        dashboardId,
        widgetId,
        controlState: { values: { [control.id]: ['north', 'south'] } },
      }),
      { status: 400, code: 'multiple_values_not_allowed' },
    );

    const accepted = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
      controlState: { values: { [control.id]: ['north'] } },
    })) as QueryResult;
    expect(accepted.controlState.values?.[control.id]).toEqual(['north']);
  });

  test('a single-select control refuses several default values', async () => {
    const { source, dashboardId, pageId } = await seedScorecardDashboard();

    await expectApiError(
      callService({
        action: 'addWidget',
        pageId,
        dashboardId,
        definition: regionControlDefinition(source, {
          allowMultiple: false,
          defaultValues: ['north', 'south'],
        }),
        width: 3,
        height: 1,
      }),
      { status: 400, code: 'multiple_default_values_not_allowed' },
    );
  });

  test('control defaults seed the state the query runs with', async () => {
    const { source, dashboardId, widgetId } = await seedScorecardDashboard();
    const control = await addWidget(
      dashboardId,
      regionControlDefinition(source, { defaultValues: ['north'] }),
    );

    const opened = (await callService({ action: 'getDashboard', dashboardId })) as {
      controlState: { values?: Record<string, unknown[]> };
    };
    expect(opened.controlState.values?.[control.id]).toEqual(['north']);

    const result = (await callService({
      action: 'queryWidget',
      dashboardId,
      widgetId,
    })) as QueryResult;
    expect(result.controlState.values?.[control.id]).toEqual(['north']);
  });
});

describe('query engine failures', () => {
  test('a missing R2 source returns the typed not-found error', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();

    await withR2Storage(() =>
      expectApiError(callService({ action: 'queryWidget', dashboardId, widgetId }), {
        status: 404,
        code: 'datasource_source_not_found',
      }),
    );
    expect(queryEngine.calls).toHaveLength(0);
  });

  test('a rejected query surfaces as an invalid query error', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    queryEngine.rejectQueries(400, 'Binder Error: Referenced column "missing" not found');

    const error = await expectApiError(
      callService({ action: 'queryWidget', dashboardId, widgetId }),
      { status: 400, code: 'invalid_query' },
    );
    expect(error.message).toContain('Binder Error');
    // A failed query must not be cached.
    expect((await env.QUERY_CACHE.list()).keys).toEqual([]);
    expect(queryEngine.queryCalls).toHaveLength(1);
  });

  test('text in a number filter names the filter instead of failing in the datasource', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const definition = {
      type: 'scorecard' as const,
      title: 'Revenue',
      dataSourceId: source.id,
      dateRangeFieldId: source.fieldIds.day,
      metric: {
        source: {
          kind: 'field' as const,
          fieldId: source.fieldIds.revenue,
          aggregation: 'sum' as const,
        },
        dataType: 'currency' as const,
      },
    };
    // Saving stays possible, so switching a text filter to a number field is not blocked.
    const widget = await addWidget(dashboard.id, {
      ...definition,
      filter: {
        connector: 'and',
        conditions: [{ fieldId: source.fieldIds.revenue, operator: 'greaterThan', value: '1,5' }],
      },
    });

    const error = await expectApiError(
      callService({ action: 'queryWidget', dashboardId: dashboard.id, widgetId: widget.id }),
      { status: 400, code: 'invalid_filter_value' },
    );
    expect(error.message).toBe('Filter 1 (Revenue) needs a number, not "1,5".');
    expect(queryEngine.queryCalls).toHaveLength(0);

    // isEmpty ignores the value it no longer shows, so the leftover text cannot block it.
    await callService({
      action: 'updateWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      baseRevision: widget.revision,
      definition: {
        ...definition,
        filter: {
          connector: 'and',
          conditions: [{ fieldId: source.fieldIds.revenue, operator: 'isEmpty', value: '1,5' }],
        },
      },
    });
    await callService({ action: 'queryWidget', dashboardId: dashboard.id, widgetId: widget.id });
    expect(queryEngine.queryCalls).toHaveLength(1);
  });

  test('an engine outage reports an upstream failure without the transport detail', async () => {
    const { dashboardId, widgetId } = await seedScorecardDashboard();
    queryEngine.rejectQueries(503, 'container 10.0.0.4 refused the connection');

    const error = await expectApiError(
      callService({ action: 'queryWidget', dashboardId, widgetId }),
      { status: 502, code: 'datasource_connector_failed' },
    );
    expect(error.message).not.toContain('10.0.0.4');
  });

  test('saving a valid widget never waits for the query engine', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    queryEngine.answerWith(() => ({
      status: 400,
      body: { ok: false, error: 'Binder Error: unknown aggregate' },
    }));

    await callService({
      action: 'addWidget',
      pageId: dashboard.pages[0].id,
      dashboardId: dashboard.id,
      definition: scorecardDefinition(source),
      width: 4,
      height: 3,
    });
    expect(queryEngine.calls).toHaveLength(0);

    queryEngine.reset();
    const opened = (await callService({ action: 'getDashboard', dashboardId: dashboard.id })) as {
      dashboard: { pages: Array<{ widgets: unknown[] }> };
    };
    expect(opened.dashboard.pages[0].widgets).toHaveLength(1);
  });

  test('saving rejects invalid formula syntax without calling the query engine', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();

    await expectApiError(
      callService({
        action: 'addWidget',
        pageId: dashboard.pages[0].id,
        dashboardId: dashboard.id,
        definition: {
          ...scorecardDefinition(source),
          metric: {
            source: {
              kind: 'expression',
              expression: `read_parquet('https://example.com/other.parquet')`,
            },
            dataType: 'currency',
          },
        },
        width: 4,
        height: 3,
      }),
      { status: 400, code: 'invalid_query' },
    );
    expect(queryEngine.calls).toHaveLength(0);
  });

  test.each(['sum', 'min', 'max'] as const)(
    'saving rejects %s over a text field without querying',
    async (aggregation) => {
      const workspace = await signInToNewWorkspace();
      const source = await seedDataSource(workspace);
      const dashboard = await createDashboard();

      await expectApiError(
        callService({
          action: 'addWidget',
          pageId: dashboard.pages[0].id,
          dashboardId: dashboard.id,
          definition: {
            ...scorecardDefinition(source),
            metric: {
              source: { kind: 'field', fieldId: source.fieldIds.region, aggregation },
              dataType: 'number',
            },
          },
          width: 4,
          height: 3,
        }),
        { status: 400, code: 'invalid_query' },
      );
      expect(queryEngine.calls).toHaveLength(0);
    },
  );

  test('saving rejects a text widget expression without querying', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();

    await expectApiError(
      callService({
        action: 'addWidget',
        pageId: dashboard.pages[0].id,
        dashboardId: dashboard.id,
        definition: {
          ...scorecardDefinition(source),
          metric: {
            source: { kind: 'expression', expression: "'not a number'" },
            dataType: 'currency',
          },
        },
        width: 4,
        height: 3,
      }),
      { status: 400, code: 'invalid_query' },
    );
    expect(queryEngine.calls).toHaveLength(0);
  });

  test('saving rejects a legacy text library metric without querying', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const { database } = await import('#/server/database.server');
    const { libraryMetrics } = await import('#/db/schema');
    const metricId = `legacy-text-metric-${crypto.randomUUID().slice(0, 8)}`;
    await database().insert(libraryMetrics).values({
      id: metricId,
      workspaceId: workspace.workspaceId,
      name: 'Legacy text metric',
      canonicalName: 'legacy_text_metric',
      expression: "'not a number'",
      semanticType: 'text',
      description: null,
      updatedAt: new Date().toISOString(),
    });

    await expectApiError(
      callService({
        action: 'addWidget',
        pageId: dashboard.pages[0].id,
        dashboardId: dashboard.id,
        definition: {
          ...scorecardDefinition(source),
          metric: {
            source: { kind: 'library', libraryMetricId: metricId },
            dataType: 'number',
          },
        },
        width: 4,
        height: 3,
      }),
      { status: 400, code: 'invalid_query' },
    );
    expect(queryEngine.calls).toHaveLength(0);
  });

  test('a filter control answers every compiler entry point without a query', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const control = await addWidget(dashboard.id, regionControlDefinition(source));

    expect(
      await callService({
        action: 'queryWidget',
        dashboardId: dashboard.id,
        widgetId: control.id,
      }),
    ).toMatchObject({ rows: [] });
    expect(
      await callService({
        action: 'explainWidget',
        dashboardId: dashboard.id,
        widgetId: control.id,
      }),
    ).toEqual({ sql: null, definitions: [] });
    expect(
      await callService({
        action: 'previewWidget',
        dashboardId: dashboard.id,
        definition: regionControlDefinition(source),
        width: 4,
      }),
    ).toMatchObject({ rows: [] });
    // None of them reach the query engine.
    expect(queryEngine.calls).toEqual([]);
  });

  test('a widget cannot reference a field from another datasource', async () => {
    const workspace: TestWorkspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const other = await seedDataSource(workspace);
    const dashboard = await createDashboard();

    await expectApiError(
      callService({
        action: 'addWidget',
        pageId: dashboard.pages[0].id,
        dashboardId: dashboard.id,
        definition: {
          ...scorecardDefinition(source),
          metric: {
            source: { kind: 'field', fieldId: other.fieldIds.revenue, aggregation: 'sum' },
            dataType: 'currency',
          },
        },
        width: 4,
        height: 3,
      }),
      { status: 400, code: 'unknown_field' },
    );
  });

  test('data availability is the earliest latest date among the shown page sources', async () => {
    const workspace = await signInToNewWorkspace();
    const [fresh, lagging, elsewhere] = await Promise.all([
      seedDataSource(workspace),
      seedDataSource(workspace),
      seedDataSource(workspace),
    ]);
    const dashboard = await createDashboard();
    await addWidget(dashboard.id, scorecardDefinition(fresh));
    await addWidget(dashboard.id, scorecardDefinition(lagging));
    const withSecondPage = (await callService({
      action: 'addPage',
      dashboardId: dashboard.id,
      name: 'Archive',
    })) as DashboardDocument;
    const secondPageId = withSecondPage.pages.at(-1)!.id;
    await callService({
      action: 'addWidget',
      dashboardId: dashboard.id,
      pageId: secondPageId,
      definition: scorecardDefinition(elsewhere),
      width: 4,
      height: 3,
    });
    const latest = new Map([
      [fresh.name, '2026-10-30T08:15:00.000Z'],
      [lagging.name, '2026-10-28'],
      [elsewhere.name, '2026-01-01'],
    ]);
    queryEngine.answerWith((request) => {
      const value =
        request.operation === 'query'
          ? [...latest].find(([name]) => request.sql.includes(name))?.[1]
          : undefined;
      return { body: { ok: true, data: value ? [{ value }] : [], metrics: engineMetrics } };
    });

    expect(await callService({ action: 'getDataAvailability', dashboardId: dashboard.id })).toEqual(
      { through: '2026-10-28' },
    );
    expect(
      await callService({
        action: 'getDataAvailability',
        dashboardId: dashboard.id,
        pageId: secondPageId,
      }),
    ).toEqual({ through: '2026-01-01' });
  });

  test.each([
    ['fails', { status: 400, body: { ok: false, error: 'Binder Error: column not found' } }],
    ['has no dated rows', { body: { ok: true, data: [], metrics: engineMetrics } }],
    [
      'has only impossible dates',
      { body: { ok: true, data: [{ value: '2026-02-30' }], metrics: engineMetrics } },
    ],
  ])('data availability is unknown when one of the page sources %s', async (_case, reply) => {
    const workspace = await signInToNewWorkspace();
    const [healthy, other] = await Promise.all([
      seedDataSource(workspace),
      seedDataSource(workspace),
    ]);
    const dashboard = await createDashboard();
    await addWidget(dashboard.id, scorecardDefinition(healthy));
    await addWidget(dashboard.id, scorecardDefinition(other));
    queryEngine.answerWith((request) =>
      request.operation === 'query' && request.sql.includes(other.name)
        ? reply
        : { body: { ok: true, data: [{ value: '2026-10-30' }], metrics: engineMetrics } },
    );

    expect(await callService({ action: 'getDataAvailability', dashboardId: dashboard.id })).toEqual(
      { through: null },
    );
  });

  test('data availability skips an impossible latest value for the next real day', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    await addWidget(dashboard.id, scorecardDefinition(source));
    queryEngine.answerWith((request) => ({
      body: {
        ok: true,
        data:
          request.operation === 'query' ? [{ value: '2026-02-30' }, { value: '2026-02-28' }] : [],
        metrics: engineMetrics,
      },
    }));

    expect(await callService({ action: 'getDataAvailability', dashboardId: dashboard.id })).toEqual(
      { through: '2026-02-28' },
    );
  });
});

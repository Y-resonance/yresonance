import { describe, expect, it } from 'vitest';
import { DuckDBInstance } from '@duckdb/node-api';
import { pivotTableRows } from '#/domain/widget-results';
import { defaultDateRange, type DashboardDocument, type WidgetDefinition } from '#/domain/schema';
import {
  assertCalculatedFieldNameAvailable,
  compileFilter,
  compileLibraryExpression,
  compileSourceSqlFromBaseUrl,
  compileWidgetQuery,
  validateRowFormula,
} from './compiler';
import type {
  CalculatedFieldRecord,
  DataSourceRecord,
  FieldRecord,
  LibraryMetricRecord,
} from './types';

const dataSource: DataSourceRecord = {
  id: 'source',
  workspaceId: 'workspace',
  name: 'Report',
  connectorType: 'duckdb-file',
  location: { kind: 'object', key: 'ws/workspace/report.csv', format: 'csv' },
  version: 'v1',
};
const fields: FieldRecord[] = [
  {
    id: 'date',
    dataSourceId: 'source',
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
  },
  {
    id: 'campaign',
    dataSourceId: 'source',
    columnName: 'Campaign',
    canonicalName: 'campaign',
    label: 'Campaign',
    role: 'dimension',
    semanticType: 'text',
    description: null,
    hidden: false,
    castTo: null,
    sampleValues: null,
    cardinality: null,
  },
  {
    id: 'platform',
    dataSourceId: 'source',
    columnName: 'Platform',
    canonicalName: 'platform',
    label: 'Platform',
    role: 'dimension',
    semanticType: 'text',
    description: null,
    hidden: false,
    castTo: null,
    sampleValues: null,
    cardinality: null,
  },
  {
    id: 'cost',
    dataSourceId: 'source',
    columnName: 'MediaCost',
    canonicalName: 'media_cost',
    label: 'Cost',
    role: 'metric',
    semanticType: 'currency',
    description: null,
    hidden: false,
    castTo: null,
    sampleValues: null,
    cardinality: null,
  },
];
const dashboard: DashboardDocument = {
  id: 'dashboard',
  workspaceId: 'workspace',
  name: 'Test',
  schemaVersion: 3,
  timezone: 'Europe/Berlin',
  defaultDateRange,
  columns: 12,

  pages: [{ id: 'page_overview', name: 'Overview', hidden: false, canvasRows: 10, widgets: [] }],
  createdBy: 'user',
  createdAt: '2026-08-29T00:00:00.000Z',
  updatedAt: '2026-08-29T00:00:00.000Z',
};

function compileScorecard(
  metric: Extract<WidgetDefinition, { type: 'scorecard' }>['metric'],
  libraryMetrics: LibraryMetricRecord[] = [],
) {
  return compileWidgetQuery({
    dashboard,
    definition: {
      type: 'scorecard',
      title: 'Metric',
      dataSourceId: 'source',
      dateRangeFieldId: 'date',
      metric,
    },
    dataSource,
    fields,
    calculatedFields: [],
    libraryMetrics,
    controlState: {},
    bucketName: 'bucket',
    sourceSql: '"yresonance_source"',
  });
}

describe('query compiler', () => {
  const calculatedFields: CalculatedFieldRecord[] = [
    {
      id: 'net-cost',
      dataSourceId: 'source',
      canonicalName: 'net_cost',
      label: 'Net cost',
      expression: 'media_cost * 0.8',
      role: 'metric',
      semanticType: 'currency',
      description: null,
    },
    {
      id: 'doubled-net-cost',
      dataSourceId: 'source',
      canonicalName: 'doubled_net_cost',
      label: 'Doubled net cost',
      expression: 'net_cost * 2',
      role: 'metric',
      semanticType: 'currency',
      description: null,
    },
  ];

  it('inlines chained calculated fields in dependency order', () => {
    expect(
      validateRowFormula('doubled_net_cost + net_cost', { fields, calculatedFields }).sql,
    ).toContain('"MediaCost" * 0.8');
  });

  it('rejects expanding calculated fields before producing unbounded SQL', () => {
    const chain = Array.from({ length: 20 }, (_, index) => ({
      ...calculatedFields[0],
      id: `expanded_${index}`,
      canonicalName: `expanded_${index}`,
      expression:
        index === 0 ? 'media_cost + media_cost' : `expanded_${index - 1} + expanded_${index - 1}`,
    }));
    expect(() => validateRowFormula('expanded_19', { fields, calculatedFields: chain })).toThrow(
      'Formula expansion exceeds',
    );
  });

  it('names calculated field cycles and self-references', () => {
    expect(() =>
      validateRowFormula('first', {
        fields,
        calculatedFields: [
          { ...calculatedFields[0], id: 'first', canonicalName: 'first', expression: 'second' },
          { ...calculatedFields[1], id: 'second', canonicalName: 'second', expression: 'first' },
        ],
      }),
    ).toThrow('Calculated field cycle: first -> second -> first.');
    expect(() =>
      validateRowFormula('self', {
        fields,
        calculatedFields: [
          { ...calculatedFields[0], id: 'self', canonicalName: 'self', expression: 'self + 1' },
        ],
      }),
    ).toThrow('Calculated field cycle: self -> self.');
  });

  it('rejects raw and calculated canonical name collisions', () => {
    expect(() =>
      assertCalculatedFieldNameAvailable('MEDIA_COST', { fields, calculatedFields }),
    ).toThrow(/already used by raw field Cost/u);
    expect(() =>
      assertCalculatedFieldNameAvailable('NET_COST', { fields, calculatedFields }),
    ).toThrow(/already used by Net cost/u);
    expect(() =>
      assertCalculatedFieldNameAvailable('net_cost', { fields, calculatedFields }, 'net-cost'),
    ).not.toThrow();
  });

  it('compiles explicit local files into an HTTP source', () => {
    expect(
      compileSourceSqlFromBaseUrl(dataSource, 'http://localhost:3000/__dev-data', [
        'ws/workspace/report one.csv',
        'ws/workspace/report two.csv',
      ]),
    ).toBe(
      "read_csv_auto(['http://localhost:3000/__dev-data/ws/workspace/report%20one.csv', 'http://localhost:3000/__dev-data/ws/workspace/report%20two.csv'], header = true)",
    );
  });

  it('compiles stored fields, controls, aggregation, ordering, and limits against the isolated table', () => {
    const result = compileWidgetQuery({
      dashboard,
      definition: {
        type: 'table',
        title: 'Cost',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimensions: [{ fieldId: 'campaign' }],
        metrics: [
          { source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' }, dataType: 'currency' },
        ],
        resultLimit: { mode: 'top', amount: 20 },
        sort: [{ target: { kind: 'metric', index: 0 }, direction: 'desc' }],
      },
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [],
      controlState: {},
      bucketName: 'bucket',
      sourceSql: '"yresonance_source"',
      resolvedControls: [{ fieldId: 'campaign', values: ['Alpha'] }],
    });
    expect(result.sql).toContain('FROM "yresonance_source"');
    expect(result.sql).toContain('"Campaign" IN (?)');
    expect(result.sql).toContain('GROUP BY 1 ORDER BY 2 DESC, 1 ASC LIMIT 20');
    expect(result.parameters.at(-1)).toBe('Alpha');
  });

  it('fetches one extra table row when paging so the viewer can offer next', () => {
    const result = compileWidgetQuery({
      dashboard,
      definition: {
        type: 'table',
        title: 'Cost',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimensions: [{ fieldId: 'campaign' }],
        metrics: [
          { source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' }, dataType: 'currency' },
        ],
        resultLimit: { mode: 'pagination', amount: 20 },
      },
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [],
      controlState: {},
      bucketName: 'bucket',
      sourceSql: '"yresonance_source"',
      offset: 40,
    });
    expect(result.sql).toContain('LIMIT 21 OFFSET 40');
    expect(result.sql).toContain('ORDER BY 1 ASC');
  });

  const cost = {
    source: { kind: 'field' as const, fieldId: 'cost', aggregation: 'sum' as const },
    dataType: 'currency' as const,
  };
  const dateChart = {
    title: 'Cost by date',
    dataSourceId: 'source',
    dateRangeFieldId: 'date',
    dimension: { fieldId: 'date', dateGranularity: 'auto' as const },
  };
  it.each<WidgetDefinition>([
    { ...dateChart, type: 'line', metrics: [cost] },
    { ...dateChart, type: 'combo', metrics: [{ ...cost, mark: 'bar', axis: 'left' }] },
  ])('buckets $type date dimensions to the widget target', (definition) => {
    const result = compileWidgetQuery({
      dashboard,
      definition,
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [],
      controlState: {
        dateRange: {
          startDate: { fixed: '2026-01-01' },
          endDate: { fixed: '2026-12-31' },
        },
      },
      bucketName: 'bucket',
      sourceSql: '"yresonance_source"',
      dateBucketTarget: 30,
    });

    expect(result.sql).toContain(`DATE_TRUNC('month', "DateStart") AS "dimension_1"`);
    expect(result.sql).toContain('GROUP BY 1 ORDER BY 1 ASC');
  });

  it('includes the entire selected day for DuckDB timestamp fields', async () => {
    const day = { fixed: '2026-01-31' };
    const query = compileWidgetQuery({
      dashboard,
      definition: {
        type: 'scorecard',
        title: 'Cost',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        metric: cost,
      },
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [],
      controlState: { dateRange: { startDate: day, endDate: day } },
      bucketName: '',
      sourceSql: `(VALUES
        (TIMESTAMP '2026-01-30 23:59:59.999999', 8),
        (TIMESTAMP '2026-01-31 00:00:00', 1),
        (TIMESTAMP '2026-01-31 12:00:00', 2),
        (TIMESTAMP '2026-01-31 23:59:59.999999', 4),
        (TIMESTAMP '2026-02-01 00:00:00', 16)
      ) AS source("DateStart", "MediaCost")`,
    });
    const instance = await DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    try {
      const result = await connection.runAndReadAll(query.sql, query.parameters.map(String));
      expect(Number(result.getRowObjectsJson()[0]?.metric_1)).toBe(7);
    } finally {
      connection.closeSync();
      instance.closeSync();
    }
  });

  describe.each([false, true])('table totals with pivot=%s', (pivot) => {
    it.each([
      { showSubtotals: false, showSummaryRow: false, groups: [0, 0, 0] },
      { showSubtotals: true, showSummaryRow: false, groups: [0, 0, 1, 0, 1] },
      { showSubtotals: false, showSummaryRow: true, groups: [0, 0, 0, 3] },
      { showSubtotals: true, showSummaryRow: true, groups: [0, 0, 1, 0, 1, 3] },
    ])('subtotals=$showSubtotals summary=$showSummaryRow', async ({ groups, ...toggles }) => {
      const instance = await DuckDBInstance.create(':memory:');
      const connection = await instance.connect();
      // BigQuery sorts NULLs first, so totals must not depend on the engine's default.
      await connection.run("SET default_null_order = 'nulls_first'");
      try {
        const compiled = compileWidgetQuery({
          dashboard: {
            ...dashboard,
            defaultDateRange: {
              startDate: { fixed: '2026-08-01' },
              endDate: { fixed: '2026-08-31' },
            },
          },
          definition: {
            type: 'table',
            title: 'Cost',
            dataSourceId: 'source',
            dateRangeFieldId: 'date',
            dimensions: [{ fieldId: 'platform' }, { fieldId: 'campaign' }],
            ...(pivot ? { pivotDimension: { fieldId: 'date' } } : {}),
            metrics: [
              {
                source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
                dataType: 'currency',
              },
            ],
            resultLimit: { mode: 'top', amount: 50 },
            ...toggles,
          },
          dataSource,
          fields,
          calculatedFields: [],
          libraryMetrics: [],
          controlState: {},
          bucketName: 'bucket',
          sourceSql: `(VALUES
            ('Meta', 'Feed', DATE '2026-08-01', 10),
            ('Meta', 'Feed', DATE '2026-08-02', 20),
            ('Meta', 'Stories', DATE '2026-08-01', 30),
            ('Search', 'Feed', DATE '2026-08-01', 40)
          ) AS source("Platform", "Campaign", "DateStart", "MediaCost")`,
        });
        const rawRows = (
          await connection.runAndReadAll(compiled.sql, compiled.parameters.map(String))
        ).getRowObjectsJson();
        const rows = pivot
          ? pivotTableRows(rawRows, ['dimension_1', 'dimension_2'], 'dimension_3', ['metric_1'])
              .rows
          : rawRows;
        expect(rows.map((row) => Number(row.__grouping ?? 0))).toEqual(groups);
        const totals = rows.filter((row) => Number(row.__grouping ?? 0) > 0);
        expect(totals.map((row) => row.dimension_1)).toEqual([
          ...(toggles.showSubtotals ? ['Meta', 'Search'] : []),
          ...(toggles.showSummaryRow ? [null] : []),
        ]);
        expect(
          totals.map((row) =>
            Object.entries(row)
              .filter(([key]) => key.endsWith('metric_1'))
              .reduce((sum, [, value]) => sum + Number(value), 0),
          ),
        ).toEqual([
          ...(toggles.showSubtotals ? [60, 40] : []),
          ...(toggles.showSummaryRow ? [100] : []),
        ]);
      } finally {
        connection.closeSync();
        instance.closeSync();
      }
    });
  });

  it.each([
    {
      name: 'a metric sort orders rows within each subtotal group',
      toggles: { showSubtotals: true, showSummaryRow: true },
      sort: { target: { kind: 'metric', index: 0 }, direction: 'desc' } as const,
      rows: ['Meta Stories', 'Meta Feed', 'Meta Total', 'Search Feed', 'Search Total', 'Total'],
    },
    {
      name: 'a sort on the grouping dimension orders the groups',
      toggles: { showSubtotals: true, showSummaryRow: true },
      sort: { target: { kind: 'dimension', fieldId: 'platform' }, direction: 'desc' } as const,
      rows: ['Search Feed', 'Search Total', 'Meta Feed', 'Meta Stories', 'Meta Total', 'Total'],
    },
    {
      name: 'a summary row alone keeps a flat sort and stays last',
      toggles: { showSubtotals: false, showSummaryRow: true },
      sort: { target: { kind: 'metric', index: 0 }, direction: 'desc' } as const,
      rows: ['Search Feed', 'Meta Stories', 'Meta Feed', 'Total'],
    },
  ])('$name', async ({ toggles, sort, rows: expected }) => {
    const instance = await DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    // BigQuery sorts NULLs first, so totals must not depend on the engine's default.
    await connection.run("SET default_null_order = 'nulls_first'");
    try {
      const compiled = compileWidgetQuery({
        dashboard: {
          ...dashboard,
          defaultDateRange: {
            startDate: { fixed: '2026-08-01' },
            endDate: { fixed: '2026-08-31' },
          },
        },
        definition: {
          type: 'table',
          title: 'Cost',
          dataSourceId: 'source',
          dateRangeFieldId: 'date',
          dimensions: [{ fieldId: 'platform' }, { fieldId: 'campaign' }],
          metrics: [
            {
              source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
              dataType: 'currency',
            },
          ],
          resultLimit: { mode: 'top', amount: 50 },
          sort: [sort],
          ...toggles,
        },
        dataSource,
        fields,
        calculatedFields: [],
        libraryMetrics: [],
        controlState: {},
        bucketName: 'bucket',
        sourceSql: `(VALUES
          ('Meta', 'Feed', DATE '2026-08-01', 10),
          ('Meta', 'Stories', DATE '2026-08-01', 30),
          ('Search', 'Feed', DATE '2026-08-01', 40)
        ) AS source("Platform", "Campaign", "DateStart", "MediaCost")`,
      });
      const rows = (
        await connection.runAndReadAll(compiled.sql, compiled.parameters.map(String))
      ).getRowObjectsJson();
      expect(
        rows.map((row) =>
          [row.dimension_1, row.dimension_2 ?? 'Total'].filter((value) => value != null).join(' '),
        ),
      ).toEqual(expected);
    } finally {
      connection.closeSync();
      instance.closeSync();
    }
  });

  it('computes color scale bounds over every pivot cell of the whole result, without totals', async () => {
    const instance = await DuckDBInstance.create(':memory:');
    const connection = await instance.connect();
    try {
      const compiled = compileWidgetQuery({
        dashboard: {
          ...dashboard,
          defaultDateRange: {
            startDate: { fixed: '2026-08-01' },
            endDate: { fixed: '2026-08-31' },
          },
        },
        definition: {
          type: 'table',
          title: 'Cost',
          dataSourceId: 'source',
          dateRangeFieldId: 'date',
          dimensions: [{ fieldId: 'platform' }, { fieldId: 'campaign' }],
          pivotDimension: { fieldId: 'date' },
          metrics: [
            {
              source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
              dataType: 'currency',
              colorScale: { style: 'heatmap', color: 'positive' },
            },
          ],
          resultLimit: { mode: 'pagination', amount: 1 },
          showSubtotals: true,
          showSummaryRow: true,
        },
        dataSource,
        fields,
        calculatedFields: [],
        libraryMetrics: [],
        controlState: {},
        bucketName: 'bucket',
        sourceSql: `(VALUES
          ('Meta', 'Feed', DATE '2026-08-01', 10),
          ('Meta', 'Feed', DATE '2026-08-02', 20),
          ('Meta', 'Stories', DATE '2026-08-01', 30),
          ('Search', 'Feed', DATE '2026-08-01', 40)
        ) AS source("Platform", "Campaign", "DateStart", "MediaCost")`,
        offset: 1,
        scaleBounds: true,
      });
      const rows = (
        await connection.runAndReadAll(compiled.sql, compiled.parameters.map(String))
      ).getRowObjectsJson();
      expect(rows.map((row) => [Number(row.min_1), Number(row.max_1)])).toEqual([[10, 40]]);
    } finally {
      connection.closeSync();
      instance.closeSync();
    }
  });

  it('selects a library-driven gauge upper limit', () => {
    const result = compileWidgetQuery({
      dashboard,
      definition: {
        type: 'gauge',
        title: 'Spend',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        metric: {
          source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
          dataType: 'currency',
        },
        upperLimit: { kind: 'library', libraryMetricId: 'budget' },
      },
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [
        {
          id: 'budget',
          name: 'Budget',
          canonicalName: 'budget',
          expression: '1000',
          semanticType: 'currency',
          description: null,
        },
      ],
      controlState: {},
      bucketName: 'bucket',
      sourceSql: '"yresonance_source"',
    });
    expect(result.sql).toContain('1000 AS "upper_limit"');
  });

  it('rewrites canonical library fields to raw datasource columns', () => {
    expect(compileLibraryExpression('SUM(media_cost)', { fields, calculatedFields: [] })).toBe(
      'SUM("MediaCost")',
    );
  });

  it.each(['sum', 'min', 'max'] as const)(
    'rejects %s over text fields during static validation',
    (aggregation) => {
      expect(() =>
        compileScorecard({
          source: { kind: 'field', fieldId: 'campaign', aggregation },
          dataType: 'number',
        }),
      ).toThrow(/requires a numeric field/u);
    },
  );

  it('rejects text widget expressions during static validation', () => {
    expect(() =>
      compileScorecard({
        source: { kind: 'expression', expression: "'not a number'" },
        dataType: 'currency',
      }),
    ).toThrow(/must return a number/u);
  });

  it('rejects text library metrics during static validation', () => {
    expect(() =>
      compileScorecard(
        {
          source: { kind: 'library', libraryMetricId: 'text-metric' },
          dataType: 'number',
        },
        [
          {
            id: 'text-metric',
            name: 'Text metric',
            canonicalName: 'text_metric',
            expression: "'not a number'",
            semanticType: 'text',
            description: null,
          },
        ],
      ),
    ).toThrow(/must return a number/u);
  });

  it('does not rewrite canonical names inside formula string literals', () => {
    const paid = {
      ...fields[0],
      id: 'paid',
      canonicalName: 'paid',
      columnName: 'Paid',
    };
    expect(
      compileLibraryExpression(`sum(if(campaign = 'paid', media_cost, 0))`, {
        fields: [...fields, paid],
        calculatedFields: [],
      }),
    ).toBe(`SUM(CASE WHEN ("Campaign" = 'paid') THEN "MediaCost" ELSE 0 END)`);
  });

  it('rewrites quoted canonical identifiers without double quoting them', () => {
    expect(compileLibraryExpression('SUM("media_cost")', { fields, calculatedFields: [] })).toBe(
      'SUM("MediaCost")',
    );
  });

  it('prefers a raw field when a calculated field has the same canonical name', () => {
    expect(
      compileLibraryExpression('SUM(media_cost)', {
        fields,
        calculatedFields: [
          {
            id: 'calculated-cost',
            dataSourceId: 'source',
            canonicalName: 'media_cost',
            label: 'Calculated cost',
            expression: 'media_cost * 2',
            role: 'metric',
            semanticType: 'currency',
            description: null,
          },
        ],
      }),
    ).toBe('SUM("MediaCost")');
  });

  it('uses the raw field for a stored library metric with a colliding calculated name', () => {
    const result = compileWidgetQuery({
      dashboard,
      definition: {
        type: 'scorecard',
        title: 'Cost',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        metric: {
          source: { kind: 'library', libraryMetricId: 'metric' },
          dataType: 'currency',
        },
      },
      dataSource,
      fields,
      calculatedFields: [
        {
          id: 'calculated-cost',
          dataSourceId: 'source',
          canonicalName: 'media_cost',
          label: 'Calculated cost',
          expression: 'media_cost * 2',
          role: 'metric',
          semanticType: 'currency',
          description: null,
        },
      ],
      libraryMetrics: [
        {
          id: 'metric',
          name: 'Cost',
          canonicalName: 'cost',
          expression: 'SUM(media_cost)',
          semanticType: 'currency',
          description: null,
        },
      ],
      controlState: {},
      bucketName: 'bucket',
      sourceSql: '"yresonance_source"',
    });
    expect(result.sql).toContain('SELECT SUM("MediaCost") AS "metric_1"');
  });

  it('keeps custom names out of result aliases', () => {
    const result = compileWidgetQuery({
      dashboard,
      definition: {
        type: 'line',
        title: 'Spend',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimension: { fieldId: 'campaign', userDefinedName: 'Campaign label' },
        metrics: [
          {
            source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
            userDefinedName: 'Spend }; body { color: red; } /*',
            dataType: 'currency',
          },
        ],
      },
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [],
      controlState: {},
      bucketName: 'bucket',
      sourceSql: '"yresonance_source"',
    });

    expect(result.sql).toContain('"Campaign" AS "dimension_1"');
    expect(result.sql).toContain('SUM("MediaCost") AS "metric_1"');
    expect(result.sql).not.toContain('Campaign label');
    expect(result.sql).not.toContain('body');
  });

  it('rejects SQL aliases and casts while allowing the same text in string literals', () => {
    expect(() =>
      compileLibraryExpression('SUM(media_cost) AS total', { fields, calculatedFields: [] }),
    ).toThrow(/Unexpected/u);
    expect(() =>
      compileLibraryExpression(`sum(if(campaign = 'AS', media_cost, 0))`, {
        fields,
        calculatedFields: [],
      }),
    ).not.toThrow();
    expect(() =>
      compileLibraryExpression('SUM(CAST(media_cost AS DOUBLE))', {
        fields,
        calculatedFields: [],
      }),
    ).toThrow(/closing parenthesis/u);
  });

  it('rejects SQL syntax in formulas', () => {
    expect(() =>
      compileLibraryExpression('sum(media_cost); select 1', { fields, calculatedFields: [] }),
    ).toThrow(/Unexpected/u);
    expect(() =>
      compileLibraryExpression('sum(media_cost) -- ignore', { fields, calculatedFields: [] }),
    ).toThrow(/Unknown formula/u);
  });
});

it('compiles BigQuery grouped dates, filters and aliases using GoogleSQL and bound values', () => {
  const query = compileWidgetQuery({
    dashboard: {
      ...dashboard,
      defaultDateRange: { startDate: { fixed: '2025-01-01' }, endDate: { fixed: '2025-12-31' } },
    },
    definition: {
      type: 'table',
      title: 'Weekly costs',
      dataSourceId: 'source',
      dateRangeFieldId: 'date',
      dimensions: [{ fieldId: 'date', dateGranularity: 'week' }, { fieldId: 'campaign' }],
      metrics: [
        { source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' }, dataType: 'currency' },
      ],
      showSummaryRow: true,
      showSubtotals: true,
      resultLimit: { mode: 'top', amount: 10 },
      filter: {
        connector: 'and',
        conditions: [{ fieldId: 'campaign', operator: 'contains', value: "O'Reilly" }],
      },
    },
    dataSource,
    fields,
    calculatedFields: [],
    libraryMetrics: [],
    controlState: {},
    bucketName: '',
    sourceSql: '`customer-project.reporting.sales`',
    dialect: 'bigquery',
  });
  expect(query.sql).toContain(
    'DATE_TRUNC(CAST(`DateStart` AS DATE), WEEK(MONDAY)) AS `dimension_1`',
  );
  expect(query.sql).toContain('SUM(`MediaCost`) AS `metric_1`');
  expect(query.sql).toContain(
    'GROUP BY GROUPING SETS ((`dimension_1`, `dimension_2`), (`dimension_1`), ())',
  );
  expect(query.sql).toContain('LOWER(CAST(`Campaign` AS STRING)) LIKE LOWER(?)');
  expect(query.sql).not.toContain("O'Reilly");
  expect(query.parameters).toEqual(['2025-01-01', '2025-12-31', "%O'Reilly%"]);
});

it('casts BigQuery string selections to source types without losing integer or decimal precision', () => {
  const dimensions: FieldRecord[] = [
    { ...fields[1], id: 'year', columnName: 'year', semanticType: 'count', castTo: 'INT64' },
    {
      ...fields[1],
      id: 'amount',
      columnName: 'amount',
      semanticType: 'currency',
      castTo: 'NUMERIC',
    },
    { ...fields[1], id: 'enabled', columnName: 'enabled', castTo: 'STRING' },
  ];
  const query = compileWidgetQuery({
    dashboard,
    definition: {
      type: 'scorecard',
      title: 'Selected cost',
      dataSourceId: 'source',
      dateRangeFieldId: 'date',
      metric: {
        source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
        dataType: 'currency',
      },
      filter: {
        connector: 'and',
        conditions: [{ fieldId: 'amount', operator: 'equals', value: '9007199254740993.125' }],
      },
    },
    dataSource,
    fields: [...fields, ...dimensions],
    calculatedFields: [],
    libraryMetrics: [],
    controlState: {},
    bucketName: '',
    sourceSql: '`customer-project.reporting.sales`',
    dialect: 'bigquery',
    resolvedControls: [
      { fieldId: 'year', values: ['9007199254740993'] },
      { fieldId: 'amount', values: ['9007199254740993.125'] },
      { fieldId: 'enabled', values: ['true'] },
    ],
  });
  expect(query.sql).toContain('CAST(`year` AS INT64) IN (CAST(? AS INT64))');
  expect(query.sql).toContain('CAST(`amount` AS NUMERIC) IN (CAST(? AS NUMERIC))');
  expect(query.sql).toContain('CAST(`enabled` AS STRING) IN (CAST(? AS STRING))');
  expect(query.sql).toContain('CAST(`amount` AS NUMERIC) = CAST(? AS NUMERIC)');
  expect(query.parameters.slice(2)).toEqual([
    '9007199254740993.125',
    '9007199254740993',
    '9007199254740993.125',
    'true',
  ]);
});

it('leaves out filter conditions that are still waiting for a value', () => {
  const query = compileWidgetQuery({
    dashboard,
    definition: {
      type: 'scorecard',
      title: 'Cost',
      dataSourceId: 'source',
      dateRangeFieldId: 'date',
      metric: {
        source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
        dataType: 'currency',
      },
      filter: {
        connector: 'or',
        conditions: [
          { fieldId: 'cost', operator: 'equals', value: '' },
          { fieldId: 'campaign', operator: 'in', value: [] },
          { fieldId: 'platform', operator: 'notContains', value: '  ' },
          { fieldId: 'campaign', operator: 'equals', value: 'Brand' },
        ],
      },
    },
    dataSource,
    fields,
    calculatedFields: [],
    libraryMetrics: [],
    controlState: {},
    bucketName: '',
    sourceSql: '`customer-project.reporting.sales`',
    dialect: 'bigquery',
  });
  expect(query.sql).toContain('AND (`Campaign` = ?)');
  expect(query.parameters.slice(2)).toEqual(['Brand']);
});

it('compares BigQuery date fields at day precision with typed date parameters', () => {
  const query = compileWidgetQuery({
    dashboard,
    definition: {
      type: 'scorecard',
      title: 'Cost on selected days',
      dataSourceId: 'source',
      dateRangeFieldId: 'date',
      metric: {
        source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
        dataType: 'currency',
      },
      filter: {
        connector: 'and',
        conditions: [{ fieldId: 'date', operator: 'greaterThanOrEqual', value: '2025-01-06' }],
      },
    },
    dataSource,
    fields,
    calculatedFields: [],
    libraryMetrics: [],
    controlState: {},
    bucketName: '',
    sourceSql: '`customer-project.reporting.sales`',
    dialect: 'bigquery',
    resolvedControls: [{ fieldId: 'date', values: ['2025-01-06', '2025-01-07'] }],
  });
  expect(query.sql).toContain(
    'CAST(`DateStart` AS DATE) BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)',
  );
  expect(query.sql).toContain('CAST(`DateStart` AS DATE) >= CAST(? AS DATE)');
  expect(query.sql).toContain('CAST(`DateStart` AS DATE) IN (CAST(? AS DATE), CAST(? AS DATE))');
  expect(query.parameters.slice(2)).toEqual(['2025-01-06', '2025-01-06', '2025-01-07']);
});

it('keeps the BigQuery date range typed when the editor changed the field semantics', () => {
  const query = compileWidgetQuery({
    dashboard,
    definition: {
      type: 'scorecard',
      title: 'Cost',
      dataSourceId: 'source',
      dateRangeFieldId: 'date',
      metric: {
        source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
        dataType: 'currency',
      },
    },
    dataSource,
    fields: fields.map((field) =>
      field.id === 'date' ? { ...field, semanticType: 'text', castTo: 'STRING' } : field,
    ),
    calculatedFields: [],
    libraryMetrics: [],
    controlState: {},
    bucketName: '',
    sourceSql: '`customer-project.reporting.sales`',
    dialect: 'bigquery',
  });
  expect(query.sql).toContain(
    'CAST(CAST(`DateStart` AS STRING) AS DATE) BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)',
  );
});

it('intersects grouped literal, regex and typed filters with dates and viewer selections before summing', async () => {
  const instance = await DuckDBInstance.create(':memory:');
  const connection = await instance.connect();
  try {
    const query = compileWidgetQuery({
      dashboard: {
        ...dashboard,
        defaultDateRange: { startDate: { fixed: '2025-01-01' }, endDate: { fixed: '2025-01-31' } },
      },
      definition: {
        type: 'scorecard',
        title: 'Cost',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        metric: {
          source: { kind: 'field', fieldId: 'cost', aggregation: 'sum' },
          dataType: 'currency',
        },
        filter: {
          connector: 'or',
          conditions: [
            { fieldId: 'campaign', operator: 'literalContains', value: '%_' },
            { fieldId: 'campaign', operator: 'regexMatch', value: 'Summer|\\QSommer\\E' },
          ],
          and: [
            {
              connector: 'or',
              conditions: [
                { fieldId: 'campaign', operator: 'regexContains', exclude: true, value: 'Test' },
              ],
            },
            {
              connector: 'or',
              conditions: [{ fieldId: 'cost', operator: 'between', value: ['1', '10'] }],
            },
            {
              connector: 'or',
              conditions: [{ fieldId: 'platform', operator: 'in', value: ['DE', 'AT'] }],
            },
          ],
        },
      },
      dataSource,
      fields,
      calculatedFields: [],
      libraryMetrics: [],
      controlState: {},
      bucketName: '',
      resolvedControls: [{ fieldId: 'platform', values: ['DE'] }],
      sourceSql: `(VALUES ('Summer','DE',DATE '2025-01-02',4),('x%_','DE',DATE '2025-01-02',2),('Test%_','DE',DATE '2025-01-02',1),('Summer sale','DE',DATE '2025-01-02',1),('Summer','DE',DATE '2024-01-02',1),('Sommer','AT',DATE '2025-01-02',1),('Summer','FR',DATE '2025-01-02',8),('Sommer','DE',DATE '2025-01-02',12)) AS source("Campaign","Platform","DateStart","MediaCost")`,
    });
    const run = async (values: string[]) =>
      Number((await connection.runAndReadAll(query.sql, values)).getRowObjectsJson()[0]?.metric_1);
    expect(await run(query.parameters.map(String))).toBe(6);
    expect(await run([...query.parameters.slice(0, -1).map(String), 'FR'])).toBe(0);
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
});

it('retains legacy timestamp precision when another group uses calendar days', async () => {
  const instance = await DuckDBInstance.create(':memory:');
  const connection = await instance.connect();
  try {
    const condition = { fieldId: 'date', operator: 'equals' as const, value: '2025-01-02' };
    const parameters: unknown[] = [];
    const sql = compileFilter(
      {
        connector: 'or',
        conditions: [{ ...condition, typed: true }],
        and: [{ connector: 'or', conditions: [condition] }],
      },
      { fields, calculatedFields: [] },
      parameters,
    );
    const rows = await connection.runAndReadAll(
      `SELECT ${sql} AS matches FROM (VALUES (TIMESTAMP '2025-01-02 00:00:00'),(TIMESTAMP '2025-01-02 12:00:00')) AS source("DateStart") ORDER BY "DateStart"`,
      parameters.map(String),
    );
    expect(rows.getRowObjectsJson()).toEqual([{ matches: true }, { matches: false }]);
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
});

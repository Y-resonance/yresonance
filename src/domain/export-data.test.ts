import { expect, test } from 'vitest';
import type { WidgetDefinition } from '#/domain/schema';
import { collectPages, delimited, sheet, excelCell, type WidgetQueryResult } from './export-data';
const table = {
  type: 'table',
  title: 'Revenue',
  dataSourceId: 'sales',
  dateRangeFieldId: 'day',
  dimensions: [{ fieldId: 'campaign' }],
  metrics: [
    { dataType: 'currency', source: { kind: 'field', fieldId: 'revenue', aggregation: 'sum' } },
  ],
  resultLimit: { mode: 'pagination', amount: 2 },
} satisfies WidgetDefinition;

const columns: WidgetQueryResult['columns'] = [
  { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
  { key: 'metric_1', label: 'Revenue', kind: 'metric', dataType: 'currency' },
];

test('pivot headings span pages and include categories unique to the previous period', async () => {
  const pivot = { ...table, pivotDimension: { fieldId: 'region' } };
  const row = (region: string, amount: number) => ({
    dimension_1: 'A',
    dimension_2: region,
    metric_1: amount,
  });
  const result = await collectPages(pivot, async (page) => ({
    columns: [
      columns[0]!,
      { key: 'dimension_2', kind: 'dimension', dataType: 'text', label: 'Region' },
      columns[1]!,
    ],
    rows: page ? [] : [row('West', 8), row('East', 4)],
    comparisonRows: page ? [row('North', 1)] : [row('West', 3), row('East', 2)],
    hasMore: false,
  }));
  expect(delimited(sheet(pivot, result), '\t')).toBe(
    'Period\tCampaign\tWest / Revenue\tEast / Revenue\tNorth / Revenue\r\nCurrent\tA\t8\t4\t\r\nPrevious period\tA\t3\t2\t1',
  );
});

test('Top 10 stays capped and cells cannot introduce formulas or extra columns', async () => {
  const top = { ...table, resultLimit: { mode: 'top' as const, amount: 10 } };
  const result = await collectPages(top, async (page) => {
    expect(page).toBe(0);
    return {
      columns,
      rows: Array.from({ length: 10 }, () => ({
        dimension_1: ' =SUM(1,2)\t"x"',
        metric_1: '-12',
        secret: 123,
      })),
      hasMore: true,
    };
  });
  const output = sheet(top, result);
  expect(output.data).toHaveLength(10);
  expect(delimited(output, '\t').split('\r\n')[1]).toBe(`' =SUM(1,2) "x"\t-12`);
  expect(delimited(output, ',').split('\r\n')[1]).toBe(`"' =SUM(1,2)\t""x""",-12`);
});

test('losing access on a subsequent page fails the entire export', async () => {
  await expect(
    collectPages(table, async (page) => {
      if (page) throw new Error('Revoked');
      return { columns, rows: [{ dimension_1: 'First' }], hasMore: true };
    }),
  ).rejects.toThrow('Revoked');
});

test('Excel preserves numeric dimensions, IDs and invalid date text', () => {
  const count = { ...columns[0]!, dataType: 'count' as const };
  const id = { ...columns[0]!, key: 'dimension_2', dataType: 'id' as const };
  const date = { ...columns[0]!, dataType: 'date' as const };
  expect(
    sheet(table, { columns: [count, id], rows: [{ dimension_1: '15', dimension_2: '0015' }] }).data,
  ).toEqual([[15, '0015']]);
  expect(excelCell('2026-02-30', date)).toMatchObject({ value: '2026-02-30', type: String });
  expect(excelCell('2026-02-28 extra', date)).toMatchObject({
    value: '2026-02-28 extra',
    type: String,
  });
  expect(excelCell('2026-02-28T15:00:00Z', date)).toMatchObject({
    value: new Date('2026-02-28T15:00:00Z'),
    type: Date,
  });
});

test('joining table pages keeps subtotal labels and exports each total once', async () => {
  const grouped = {
    ...table,
    dimensions: [...table.dimensions, { fieldId: 'channel' }],
    showSubtotals: true,
    showSummaryRow: true,
  };
  const result = await collectPages(grouped, async (page) => ({
    columns: [
      columns[0]!,
      { key: 'dimension_2', kind: 'dimension', label: 'Channel', dataType: 'text' },
      columns[1]!,
    ],
    rows: page
      ? [{ dimension_1: null, dimension_2: null, __grouping: 3, metric_1: 42 }]
      : [
          { dimension_1: 'A', dimension_2: 'Web', __grouping: 0, metric_1: 42 },
          { dimension_1: 'A', dimension_2: null, __grouping: 1, metric_1: 42 },
        ],
    hasMore: page === 0,
  }));
  expect(delimited(sheet(grouped, result), '\t')).toBe(
    'Campaign\tChannel\tRevenue\r\nA\tWeb\t42\r\nA\tTotal\t42\r\nGrand total\t\t42',
  );
  const separate = await collectPages({ ...table, showSummaryRow: true }, async (page) => ({
    columns,
    rows: [{ dimension_1: page ? 'B' : 'A', metric_1: 21 }],
    summaryRow: { metric_1: 42 },
    hasMore: page === 0,
  }));
  expect(delimited(sheet({ ...table, showSummaryRow: true }, separate), '\t')).toBe(
    'Campaign\tRevenue\r\nA\t21\r\nB\t21\r\nSummary\t42',
  );
});

test('decimal comma CSV preserves precision and punctuation in text cells', () => {
  const output = delimited({ columns, data: [['=1.2;"A,B"', -1234.56789]] }, ';');
  expect(output).toBe(`"Campaign";"Revenue"\r\n"'=1.2;""A,B""";-1234,56789`);
});

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { QueryResultColumn } from '#/domain/query-result';
import type { DashboardWidget } from '#/domain/schema';
import {
  chartCategory,
  comboChartAxes,
  contentSizedRows,
  formatAxisValue,
  formatDimensionLabel,
  formatValue,
  lineChartAxes,
  lineMetricAxis,
  Result,
} from './dashboard-view';

type QueryDefinition = Extract<DashboardWidget['definition'], { title: string }>;
const base = {
  title: 'Result',
  dataSourceId: 'source',
  dateRangeFieldId: 'date',
};
const metric = {
  source: { kind: 'field' as const, fieldId: 'value', aggregation: 'sum' as const },
  dataType: 'number' as const,
};
const metricColumn: QueryResultColumn = {
  key: 'metric_1',
  label: 'Value',
  kind: 'metric',
  dataType: 'number',
};
const dimension: QueryResultColumn = {
  key: 'dimension_1',
  label: 'Account ID',
  kind: 'dimension',
  dataType: 'id',
};
const currency: QueryResultColumn = {
  key: 'metric_1',
  label: 'Spend }; body { color: red; } /*',
  kind: 'metric',
  dataType: 'currency',
  radix: 2,
};

function columnsFor(definition: QueryDefinition): QueryResultColumn[] {
  const dimensionCount =
    definition.type === 'line' || definition.type === 'combo'
      ? 1
      : definition.type === 'bar' || definition.type === 'pie'
        ? definition.breakdownDimension
          ? 2
          : 1
        : definition.type === 'table'
          ? definition.dimensions.length + (definition.pivotDimension ? 1 : 0)
          : 0;
  const metrics =
    definition.type === 'line' || definition.type === 'combo' || definition.type === 'table'
      ? definition.metrics
      : definition.type === 'scorecard' ||
          definition.type === 'gauge' ||
          definition.type === 'bar' ||
          definition.type === 'pie'
        ? [definition.metric]
        : [];
  return [
    ...Array.from({ length: dimensionCount }, (_, index) => ({
      key: `dimension_${index + 1}`,
      label: `Dimension ${index + 1}`,
      kind: 'dimension' as const,
      dataType: 'text' as const,
    })),
    ...metrics.map((item, index) => ({
      key: `metric_${index + 1}`,
      label: `Metric ${index + 1}`,
      kind: 'metric' as const,
      dataType: item.dataType,
      ...(item.displayFormat?.radix === undefined ? {} : { radix: item.displayFormat.radix }),
      ...(item.conditionalFormat ? { conditionalFormat: item.conditionalFormat } : {}),
      ...(item.colorScale ? { colorScale: item.colorScale } : {}),
    })),
  ];
}

function render(
  definition: QueryDefinition,
  rows: Record<string, unknown>[],
  comparisonRows?: Record<string, unknown>[],
  summaryRow?: Record<string, unknown>,
  scaleBounds?: Record<string, { min: number; max: number }>,
) {
  return renderToStaticMarkup(
    <Result
      definition={definition}
      rows={rows}
      columns={columnsFor(definition)}
      comparisonRows={comparisonRows}
      summaryRow={summaryRow}
      scaleBounds={scaleBounds}
      page={0}
      hasMore={false}
      setPage={() => {}}
    />,
  );
}

describe('widget result rendering', () => {
  it('renders scorecard and library-limited gauge values', () => {
    expect(render({ ...base, type: 'scorecard', metric }, [{ metric_1: 42 }])).toContain('42');
    const gauge = render(
      {
        ...base,
        type: 'gauge',
        metric,
        upperLimit: { kind: 'library', libraryMetricId: 'limit' },
      },
      [{ metric_1: 25, upper_limit: 100 }],
    );
    expect(gauge).toContain('Metric 1');
    expect(gauge).toContain('25 / 100');
    expect(gauge).not.toContain('Goal reached');
  });

  it('distinguishes adjacent large integer values from a library goal', () => {
    const gauge = render(
      { ...base, type: 'gauge', metric, upperLimit: { kind: 'library', libraryMetricId: 'limit' } },
      [{ metric_1: '9007199254740992', upper_limit: '9007199254740993' }],
    );
    expect(gauge).toContain('9007199254740992 / 9007199254740993');
    expect(gauge).not.toContain('Goal reached');
  });

  it.each([100, 105])('marks a manual goal reached at %i without capping the value', (value) => {
    const gauge = render(
      { ...base, type: 'gauge', metric, upperLimit: { kind: 'manual', value: 100 } },
      [{ metric_1: value }],
    );
    expect(gauge).toContain(`${value} / 100`);
    expect(gauge).toContain('Goal reached');
    expect(gauge).toContain('width:100%');
  });

  it('renders empty and one-row chart states for line, bar, and pie', () => {
    const line = {
      ...base,
      type: 'line' as const,
      dimension: { fieldId: 'month' },
      metrics: [metric],
    };
    expect(render(line, [])).toContain('No rows');
    expect(render(line, [{ dimension_1: 'Jan', metric_1: 10 }])).toContain(
      '--color-chart_series_0',
    );
    const previousOnly = render(line, [], [{ dimension_1: 'Jan', metric_1: 5 }]);
    expect(previousOnly).not.toContain('No rows');
    expect(previousOnly).toContain('--color-chart_series_1');
    const barMarkup = render(
      {
        ...base,
        type: 'bar',
        metric,
        dimension: { fieldId: 'month' },
        breakdownDimension: { fieldId: 'channel' },
      },
      [{ dimension_1: 'Jan', dimension_2: 'Paid Search', metric_1: 10 }],
      [{ dimension_1: 'Jan', dimension_2: 'Organic Social', metric_1: 5 }],
    );
    expect(barMarkup).toContain('--color-chart_series_0');
    expect(barMarkup).toContain('--color-chart_series_1');
    expect(barMarkup).toContain('--color-chart_series_3');
    expect(barMarkup).not.toContain('--color-Paid Search');
    expect(
      render(
        {
          ...base,
          type: 'pie',
          metric,
          dimension: { fieldId: 'month' },
          breakdownDimension: { fieldId: 'channel' },
        },
        [{ dimension_1: 'Jan', dimension_2: 'Search', metric_1: 10 }],
      ),
    ).toContain('--color-chart_series_0');
  });

  it('renders current and previous mixed-unit series', () => {
    const markup = render(
      {
        ...base,
        type: 'line',
        dimension: { fieldId: 'day' },
        metrics: [metric, { ...metric, dataType: 'percent' }],
      },
      [{ dimension_1: '2026-01-02', metric_1: 10, metric_2: 0.2 }],
      [{ dimension_1: '2026-01-02', metric_1: 8, metric_2: 0.1 }],
    );
    expect(markup).toContain('--color-chart_series_1');
    expect(markup).toContain('--color-chart_series_2');
    expect(markup).toContain('--color-chart_series_3');
  });

  it('assigns two numeric line metrics to separate axes', () => {
    const axes = lineChartAxes([
      { ...currency, key: 'metric_1', label: 'Impressions', dataType: 'number' },
      { ...currency, key: 'metric_2', label: 'Clicks', dataType: 'number' },
    ]);
    expect(axes.map(({ yAxisId, orientation }) => ({ yAxisId, orientation }))).toEqual([
      { yAxisId: 'metric_0', orientation: 'left' },
      { yAxisId: 'metric_1', orientation: 'right' },
    ]);
    expect(lineMetricAxis(2)).toBe('metric_1');
  });

  it('draws combo metrics as bars and lines on the axis each one names', () => {
    const spend = { ...metric, dataType: 'currency' as const, mark: 'bar' as const };
    const ctr = { ...metric, dataType: 'percent' as const, mark: 'line' as const };
    const markup = render(
      {
        ...base,
        type: 'combo',
        dimension: { fieldId: 'day' },
        metrics: [
          { ...spend, axis: 'left' },
          { ...ctr, axis: 'right' },
        ],
        comparison: { mode: 'previousPeriod' },
      },
      [{ dimension_1: 'Jan', metric_1: 1200, metric_2: 0.02 }],
      [{ dimension_1: 'Jan', metric_1: 900, metric_2: 0.03 }],
    );
    expect(markup).toContain('--color-chart_series_3');

    const columns = [
      { ...currency, key: 'metric_1', label: 'Spend' },
      { ...currency, key: 'metric_2', label: 'CTR', dataType: 'percent' as const },
      { ...currency, key: 'metric_3', label: 'Budget' },
    ];
    const axes = comboChartAxes(
      [
        { ...spend, axis: 'right' },
        { ...ctr, axis: 'left' },
        { ...spend, axis: 'right' },
      ],
      columns,
    );
    expect(axes.map(({ axis, column, label }) => ({ axis, key: column.key, label }))).toEqual([
      { axis: 'left', key: 'metric_2', label: 'CTR' },
      { axis: 'right', key: 'metric_1', label: 'Spend, Budget' },
    ]);
    expect(comboChartAxes([{ ...spend, axis: 'right' }], columns)).toHaveLength(1);
  });

  it('shows table paging only once rows spill onto another page', () => {
    const definition: QueryDefinition = {
      ...base,
      type: 'table',
      dimensions: [{ fieldId: 'month' }],
      metrics: [metric],
      resultLimit: { mode: 'pagination', amount: 1 },
    };
    const renderPage = (page: number, hasMore: boolean) =>
      renderToStaticMarkup(
        <Result
          definition={definition}
          rows={[{ dimension_1: 'Jan', metric_1: 10 }]}
          columns={columnsFor(definition)}
          page={page}
          hasMore={hasMore}
          setPage={() => {}}
        />,
      );

    expect(renderPage(0, false)).not.toContain('Next');
    expect(renderPage(0, true)).toContain('Page 1');
    expect(renderPage(2, false)).toContain('Page 3');
  });

  it('renders table summary and comparison label', () => {
    const definition: QueryDefinition = {
      ...base,
      type: 'table',
      dimensions: [{ fieldId: 'month' }],
      metrics: [{ ...metric, resizedWidth: 48 }],
      resultLimit: { mode: 'pagination', amount: 20 },
      showSummaryRow: true,
      comparison: { mode: 'previousYear' },
    };
    const markup = render(
      definition,
      [{ dimension_1: 'Jan', metric_1: null }],
      [{ dimension_1: 'Jan', metric_1: 1234567 }],
      { metric_1: 2345678 },
    );
    expect(markup).toContain(`title="${(1234567).toLocaleString()}"`);
    expect(markup).toContain(`title="${(2345678).toLocaleString()}"`);
    expect(markup).toContain('title="null"');
    expect(markup).toContain('Summary');
    expect(markup).toContain('Previous year');
  });

  it('renders grouped totals and the first matching threshold color', () => {
    const definition: QueryDefinition = {
      ...base,
      type: 'table',
      dimensions: [{ fieldId: 'platform' }, { fieldId: 'placement' }],
      metrics: [
        {
          ...metric,
          conditionalFormat: [
            { comparator: 'gte', value: 100, color: 'positive' },
            { comparator: 'gte', value: 50, color: 'warning' },
          ],
        },
      ],
      resultLimit: { mode: 'top', amount: 20 },
      showSubtotals: true,
      showSummaryRow: true,
    };
    const markup = render(definition, [
      { dimension_1: 'Meta', dimension_2: 'Feed', metric_1: 120, __grouping: 0 },
      { dimension_1: 'Meta', dimension_2: null, metric_1: 120, __grouping: 1 },
      { dimension_1: null, dimension_2: null, metric_1: 120, __grouping: 3 },
    ]);

    expect(markup).toContain('Total');
    expect(markup).toContain('Grand total');
    expect(markup).toContain('bg-emerald-500/20');
    expect(markup).not.toContain('__grouping');
  });

  it('shades heatmap cells from the lowest to the highest data row, leaving totals plain', () => {
    const definition: QueryDefinition = {
      ...base,
      type: 'table',
      dimensions: [{ fieldId: 'platform' }, { fieldId: 'placement' }],
      metrics: [{ ...metric, colorScale: { style: 'heatmap', color: 'positive' } }],
      resultLimit: { mode: 'top', amount: 20 },
      showSubtotals: true,
    };
    const markup = render(definition, [
      { dimension_1: 'Meta', dimension_2: 'Feed', metric_1: 10, __grouping: 0 },
      { dimension_1: 'Meta', dimension_2: 'Reels', metric_1: 20, __grouping: 0 },
      { dimension_1: 'Meta', dimension_2: 'Stories', metric_1: 30, __grouping: 0 },
      { dimension_1: 'Meta', dimension_2: null, metric_1: 60, __grouping: 1 },
    ]);

    expect(markup.match(/var\(--color-emerald-500\) \d+%/g)).toEqual([
      'var(--color-emerald-500) 0%',
      'var(--color-emerald-500) 23%',
      'var(--color-emerald-500) 45%',
    ]);
  });

  it('draws inverted in-cell bars against whole-result bounds of a paged table', () => {
    const definition: QueryDefinition = {
      ...base,
      type: 'table',
      dimensions: [{ fieldId: 'campaign' }],
      metrics: [{ ...metric, colorScale: { style: 'bar', color: 'warning', invert: true } }],
      resultLimit: { mode: 'pagination', amount: 1 },
    };
    const markup = render(
      definition,
      [{ dimension_1: 'Spring', metric_1: 25 }],
      undefined,
      undefined,
      { metric_1: { min: 0, max: 100 } },
    );

    expect(markup).toContain('data-slot="color-scale-bar"');
    expect(markup).toContain('width:75%');
  });

  it('renders pivot values as grouped metric headers', () => {
    const definition: QueryDefinition = {
      ...base,
      type: 'table',
      dimensions: [{ fieldId: 'platform' }, { fieldId: 'placement' }],
      pivotDimension: { fieldId: 'month' },
      metrics: [metric, { ...metric, userDefinedName: 'Clicks' }],
      resultLimit: { mode: 'top', amount: 20 },
      showSubtotals: true,
    };
    const markup = render(definition, [
      {
        dimension_1: 'Meta',
        dimension_2: 'Feed',
        dimension_3: 'Jan',
        metric_1: 10,
        metric_2: 2,
        __grouping: 0,
      },
      {
        dimension_1: 'Meta',
        dimension_2: 'Feed',
        dimension_3: 'Feb',
        metric_1: 20,
        metric_2: 4,
        __grouping: 0,
      },
    ]);

    expect(markup).toContain('colSpan="2"');
    expect(markup).toContain('rowSpan="2"');
    expect(markup).toContain('Jan');
    expect(markup).toContain('Feb');
    expect(markup).not.toContain('Dimension 3');
  });

  it('colours bars individually only while the chart draws one series', () => {
    const bar = {
      ...base,
      type: 'bar' as const,
      metric,
      dimension: { fieldId: 'channel' },
      colorBy: 'category' as const,
    };
    const rows = [
      { dimension_1: 'Paid Search', metric_1: 10 },
      { dimension_1: 'Organic Social', metric_1: 8 },
    ];
    const perBar = render(bar, rows);
    expect(perBar).toContain('--color-chart_bar_0: var(--chart-1)');
    expect(perBar).toContain('--color-chart_bar_1: var(--chart-2)');
    // A comparison adds a second series, so the palette goes back to marking series.
    const withComparison = render({ ...bar, comparison: { mode: 'previousPeriod' } }, rows, [
      { dimension_1: 'Paid Search', metric_1: 6 },
    ]);
    expect(withComparison).not.toContain('chart_bar_');
    expect(withComparison).toContain('--color-chart_series_1');
    // Without the setting a single-series chart keeps one colour for the whole metric.
    expect(render({ ...bar, colorBy: 'series' }, rows)).not.toContain('chart_bar_');
  });

  it('uses stable chart keys while retaining the custom display label', () => {
    const html = renderToStaticMarkup(
      <Result
        definition={{
          type: 'bar',
          title: 'Spend',
          dataSourceId: 'source',
          dateRangeFieldId: 'date',
          dimension: { fieldId: 'account' },
          metric: {
            source: { kind: 'field', fieldId: 'spend', aggregation: 'sum' },
            userDefinedName: currency.label,
            dataType: 'currency',
          },
        }}
        rows={[{ dimension_1: '9223372036854775807', metric_1: '1234.5' }]}
        columns={[dimension, currency]}
        page={0}
        hasMore={false}
        setPage={() => {}}
      />,
    );
    expect(html).toContain('--color-chart_series_0');
    expect(html).not.toContain('--color-Spend');
    expect(html).not.toContain('body { color: red');
  });

  it('renders null and string-null breakdowns as separate stable series', () => {
    const html = renderToStaticMarkup(
      <Result
        definition={{
          type: 'bar',
          title: 'Spend by channel',
          dataSourceId: 'source',
          dateRangeFieldId: 'date',
          dimension: { fieldId: 'account' },
          breakdownDimension: { fieldId: 'channel' },
          metric: {
            source: { kind: 'field', fieldId: 'spend', aggregation: 'sum' },
            dataType: 'currency',
          },
        }}
        rows={[
          { dimension_1: 'A', dimension_2: null, metric_1: '10' },
          { dimension_1: 'A', dimension_2: 'null', metric_1: '20' },
        ]}
        columns={[
          dimension,
          { ...dimension, key: 'dimension_2', label: 'Channel', dataType: 'text' },
          currency,
        ]}
        page={0}
        hasMore={false}
        setPage={() => {}}
      />,
    );
    expect(html).toContain('--color-chart_series_0');
    expect(html).toContain('--color-chart_series_1');
  });

  it('formats metric strings while preserving dimension strings', () => {
    const html = renderToStaticMarkup(
      <Result
        definition={{
          type: 'table',
          title: 'Accounts',
          dataSourceId: 'source',
          dateRangeFieldId: 'date',
          dimensions: [{ fieldId: 'account' }],
          metrics: [
            {
              source: { kind: 'field', fieldId: 'spend', aggregation: 'sum' },
              dataType: 'currency',
              displayFormat: { radix: 2 },
            },
          ],
          resultLimit: { mode: 'top', amount: 10 },
        }}
        rows={[{ dimension_1: '9223372036854775807', metric_1: '1234.5' }]}
        columns={[dimension, currency]}
        page={0}
        hasMore={false}
        setPage={() => {}}
      />,
    );
    expect(html).toContain('9223372036854775807');
    expect(html).toMatch(/1[,.]234[,.]50/u);
  });

  it('marks missing metric values as null instead of blank or 0', () => {
    const scorecard = { ...base, type: 'scorecard' as const, metric };
    expect(render(scorecard, [{ metric_1: null }])).toContain(
      '<span class="italic text-muted-foreground">null</span>',
    );
    expect(render(scorecard, [{ metric_1: 0 }])).not.toContain('null');
    expect(formatValue(null, dimension)).toBe('');
  });

  it('shows currency metrics in EUR unless their field picks another currency', () => {
    expect(formatValue('1234.5', currency)).toContain('€');
    const usd = formatValue('1234.5', { ...currency, currency: 'USD' });
    expect(usd).toContain('$');
    expect(usd).not.toContain('€');
  });

  it('applies percent, duration, and radix formatting to numeric strings', () => {
    expect(formatValue('0.125', { ...currency, dataType: 'percent', radix: 1 })).toMatch(
      /^12[.,]5\s*%$/u,
    );
    expect(formatValue('3661', { ...currency, dataType: 'duration' })).toBe('1h 1m 1s');
    expect(formatValue('3599.6', { ...currency, dataType: 'duration' })).toBe('1h');
    expect(formatValue('1234', { ...currency, dataType: 'number', radix: 0 })).toMatch(/1[,.]234/u);
    expect(formatValue('1234.567', { ...currency, dataType: 'number', radix: 2 })).toMatch(
      /1[,.]234[,.]57/u,
    );
    expect(formatValue('9223372036854775807', dimension)).toBe('9223372036854775807');
    expect(formatValue('9223372036854775807', currency)).toBe('9223372036854775807');
  });

  it('keeps trailing zeroes only when fixed decimals are set', () => {
    const percent = { ...currency, dataType: 'percent' as const, radix: 2 };
    expect(formatValue('0.001', percent)).toMatch(/^0[.,]1\s*%$/u);
    expect(formatValue('0.001', { ...percent, fixedDecimals: true })).toMatch(/^0[.,]10\s*%$/u);
    expect(formatValue('0.98', { ...percent, fixedDecimals: true })).toMatch(/^98[.,]00\s*%$/u);
    expect(formatValue('3', { ...percent, dataType: 'number', fixedDecimals: true })).toMatch(
      /^3[.,]00$/u,
    );
    expect(formatValue('1.5', { ...percent, dataType: 'duration', fixedDecimals: true })).toMatch(
      /^1[.,]50s$/u,
    );
  });

  it('draws tables from their own style over the theme table defaults', () => {
    const table = {
      ...base,
      type: 'table' as const,
      dimensions: [{ fieldId: 'account' }],
      metrics: [metric],
      resultLimit: { mode: 'top' as const, amount: 10 },
    };
    const html = (tableStyle?: object, theme?: object) =>
      renderToStaticMarkup(
        <Result
          definition={{ ...table, tableStyle }}
          theme={theme}
          rows={[{ dimension_1: 'Spring sale prospecting video', metric_1: 1 }]}
          columns={[{ ...dimension, label: 'Campaign', dataType: 'text' }, metricColumn]}
          page={0}
          hasMore={false}
          setPage={() => {}}
        />,
      );
    // Unstyled tables keep the classes they had before table styles existed.
    const plain = html();
    expect(plain).toContain('w-full caption-bottom text-xs');
    expect(plain).not.toContain('box-shadow');

    // Fit shares the width and truncates names, keeping the full text as a tooltip.
    const fit = html({ columnSizing: 'fit', textSize: '2xs', density: 'compact' });
    expect(fit).toContain('text-[11px]');
    // A name column wider than half the table is capped so the metrics still fit.
    expect(fit).toContain('width:min(160px, 50cqw)');
    expect(fit).toContain('title="Spring sale prospecting video"');

    // The theme's separator applies until the table sets its own.
    const theme = { brandColor: '#16a34a', tableDefaults: { headerSeparatorWidth: 3 } };
    expect(html(undefined, theme)).toContain('box-shadow:inset 0 -3px 0 #16a34a');
    expect(html({ headerSeparatorColor: '#ff0000' }, theme)).toContain(
      'box-shadow:inset 0 -3px 0 #ff0000',
    );
    expect(html({ headerSeparatorWidth: 0 }, theme)).not.toContain('box-shadow');
  });

  it('renders date dimensions in the visitor locale instead of the stored timestamp', () => {
    const date: QueryResultColumn = {
      key: 'dimension_1',
      label: 'Day',
      kind: 'dimension',
      dataType: 'date',
    };
    const day = formatDimensionLabel('2026-03-27 00:00:00', date);
    expect(day).not.toContain('00:00:00');
    expect(day).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(2026, 2, 27)),
    );
    // A bucket that carries a real time keeps it, midnight buckets do not.
    expect(formatDimensionLabel('2026-03-27T14:30:00', date)).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(2026, 2, 27, 14, 30),
      ),
    );
    expect(formatDimensionLabel('not a date', date)).toBe('not a date');
    expect(formatDimensionLabel('Account 7', dimension)).toBe('Account 7');
  });

  it('formats each part of a pie breakdown independently', () => {
    const row = { day: '2026-03-07T00:00:00', cohort: '2026-02-01' };
    const columns: QueryResultColumn[] = [
      { ...dimension, key: 'day', dataType: 'date' },
      { ...dimension, key: 'cohort', dataType: 'date', dateFormat: 'DD.MM.YYYY' },
    ];
    const day = new Date(2026, 2, 7);
    expect(chartCategory(row, columns)).toBe(
      `${day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · 01.02.2026`,
    );
    expect(chartCategory(row, columns, formatDimensionLabel)).toBe(
      `${day.toLocaleDateString(undefined, { dateStyle: 'medium' })} · 01.02.2026`,
    );
  });

  it('uses the same date preset for cells, axes and tooltips without shifting the day', () => {
    const date: QueryResultColumn = { ...dimension, dataType: 'date', dateFormat: 'DD.MM.YYYY' };
    const timestamp = '2026-03-07T23:30:00-08:00';
    for (const format of [formatValue, formatAxisValue, formatDimensionLabel]) {
      expect(format(timestamp, date)).toBe('07.03.2026');
      expect(format(timestamp, { ...date, dateFormat: 'YYYY-MM-DD' })).toBe('2026-03-07');
      const month = new Date(2026, 2, 7).toLocaleString(undefined, { month: 'short' });
      expect(format(timestamp, { ...date, dateFormat: 'MMM YYYY' })).toBe(`${month} 2026`);
    }
    expect(formatValue(null, date)).toBe('');
    expect(formatValue('unknown', date)).toBe('unknown');
  });

  it('abbreviates thousands on chart axes with k', () => {
    expect(formatAxisValue(999, currency)).toBe('999');
    expect(formatAxisValue(35_000, currency)).toBe('35k');
    expect(formatAxisValue(-140_000, currency)).toBe('-140k');
    expect(formatAxisValue(1_000_000, currency)).not.toContain('k');
  });
});

describe('content-sized rows', () => {
  const placed = (y: number, height: number, autoHeight?: boolean): DashboardWidget => ({
    id: `w_${y}_${height}_${String(autoHeight)}`,
    layout: { x: 0, y, width: 6, height },
    definitionHash: 'hash',
    definition: {
      type: 'text',
      content: { schemaVersion: 'markdown-v1', document: 'Text' },
      ...(autoHeight ? { autoHeight } : {}),
    },
  });

  it('keeps fixed rows on pages without auto-height widgets', () => {
    expect(contentSizedRows([placed(0, 2)])).toBeUndefined();
  });

  it('lets rows only auto-height widgets cover follow their content', () => {
    // Rows 0-1: fixed; rows 2-3: auto beside a fixed widget; row 4: auto alone; row 5: empty gap;
    // row 6: fixed.
    const rows = contentSizedRows([placed(0, 2), placed(2, 3, true), placed(2, 2), placed(6, 1)]);
    const fixed = 'var(--grid-row-height)';
    const grows = 'minmax(var(--grid-row-height), auto)';
    expect(rows).toBe([fixed, fixed, grows, grows, 'auto', fixed, fixed].join(' '));
  });
});

import { describe, expect, it } from 'vitest';
import { queryResultColumns } from './query-result';

const metadata = {
  fields: [
    { id: 'channel', label: 'Channel', semanticType: 'text' as const },
    { id: 'spend', label: 'Spend', semanticType: 'currency' as const },
    {
      id: 'spend_usd',
      label: 'Spend USD',
      semanticType: 'currency' as const,
      currency: 'USD' as const,
    },
  ],
  calculatedFields: [],
  libraryMetrics: [],
};

describe('query result columns', () => {
  it('keeps user labels separate from stable result keys', () => {
    const columns = queryResultColumns(
      {
        type: 'line',
        title: 'Spend',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimension: { fieldId: 'channel', userDefinedName: 'Channel label' },
        metrics: [
          {
            source: { kind: 'field', fieldId: 'spend', aggregation: 'sum' },
            userDefinedName: 'Spend }; body { color: red; } /*',
            dataType: 'currency',
          },
          {
            source: { kind: 'field', fieldId: 'spend', aggregation: 'average' },
            userDefinedName: 'Spend }; body { color: red; } /*',
            dataType: 'currency',
          },
        ],
      },
      metadata,
    );

    expect(columns.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: 'dimension_1', label: 'Channel label' },
      { key: 'metric_1', label: 'Spend }; body { color: red; } /*' },
      { key: 'metric_2', label: 'Spend }; body { color: red; } /*' },
    ]);
  });

  it('threads metric conditional formatting into result columns', () => {
    const columns = queryResultColumns(
      {
        type: 'table',
        title: 'Spend',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimensions: [{ fieldId: 'channel' }],
        metrics: [
          {
            source: { kind: 'field', fieldId: 'spend', aggregation: 'sum' },
            dataType: 'currency',
            conditionalFormat: [{ comparator: 'gte', value: 100, color: 'warning' }],
          },
        ],
        resultLimit: { mode: 'top', amount: 20 },
      },
      metadata,
    );

    expect(columns[1]?.conditionalFormat).toEqual([
      { comparator: 'gte', value: 100, color: 'warning' },
    ]);
  });

  it('places the table pivot dimension after row dimensions', () => {
    const columns = queryResultColumns(
      {
        type: 'table',
        title: 'Spend',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimensions: [{ fieldId: 'channel' }],
        pivotDimension: { fieldId: 'spend', userDefinedName: 'Month' },
        metrics: [
          {
            source: { kind: 'field', fieldId: 'spend', aggregation: 'sum' },
            dataType: 'currency',
          },
        ],
        resultLimit: { mode: 'top', amount: 20 },
      },
      metadata,
    );

    expect(columns.map((column) => column.label)).toEqual(['Channel', 'Month', 'Spend']);
  });

  it('formats field metrics by the current field type, not the one stored when picked', () => {
    const metric = (
      fieldId: string,
      aggregation: 'sum' | 'count',
      dataType: 'number' | 'currency',
    ) => ({
      source: { kind: 'field' as const, fieldId, aggregation },
      dataType,
    });
    const columns = queryResultColumns(
      {
        type: 'table',
        title: 'Spend',
        dataSourceId: 'source',
        dateRangeFieldId: 'date',
        dimensions: [{ fieldId: 'channel' }],
        metrics: [
          // Picked while the field was still a count, then the field became a USD currency.
          metric('spend_usd', 'sum', 'number'),
          { ...metric('spend_usd', 'sum', 'number'), dataType: 'percent', overrideDataType: true },
          // Counting rows of a currency field is not money.
          metric('spend_usd', 'count', 'currency'),
          {
            source: { kind: 'expression', expression: 'SUM(spend_usd)', formulaDialect: 'duckdb' },
            dataType: 'currency',
          },
        ],
        resultLimit: { mode: 'top', amount: 20 },
      },
      metadata,
    );

    expect(columns.slice(1).map(({ dataType, currency }) => ({ dataType, currency }))).toEqual([
      { dataType: 'currency', currency: 'USD' },
      { dataType: 'percent', currency: undefined },
      { dataType: 'number', currency: undefined },
      { dataType: 'currency', currency: undefined },
    ]);
  });
});

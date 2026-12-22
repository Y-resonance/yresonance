import type { Cell } from 'write-excel-file/universal-single-thread';
import { numericValue, type QueryResultColumn } from '#/domain/query-result';
import type { DashboardWidget, WidgetDefinition } from '#/domain/schema';
import { pivotTableRows, type ScaleBounds } from '#/domain/widget-results';
import { stableStringify } from '#/domain/hash';

export function exportable({ definition: d }: DashboardWidget) {
  return d.type !== 'dateControl' && d.type !== 'control' && (d.type !== 'image' || !!d.assetId);
}

export function hasData({ definition: d }: DashboardWidget) {
  return 'dataSourceId' in d && d.type !== 'control';
}

export interface WidgetQueryResult {
  rows: Record<string, unknown>[];
  columns: QueryResultColumn[];
  comparisonRows?: Record<string, unknown>[];
  summaryRow?: Record<string, unknown>;
  scaleBounds?: Record<string, ScaleBounds>;
  hasMore?: boolean;
}

export const sizeError = 'Export too large. Narrow the date range or filters and try again.';
export const maxCells = 500_000;

export async function collectPages(
  definition: WidgetDefinition,
  read: (page: number) => Promise<WidgetQueryResult>,
) {
  const result = await read(0);
  const rows = [...result.rows];
  const comparisonRows = [...(result.comparisonRows ?? [])];
  if (definition.type === 'table' && definition.resultLimit.mode === 'pagination') {
    let last = result;
    // hasMore describes the current period only. A full comparison page may have a tail.
    for (
      let page = 1;
      last.hasMore || last.comparisonRows?.length === definition.resultLimit.amount;
      page++
    ) {
      if (page >= 500 || (rows.length + comparisonRows.length) * result.columns.length > maxCells)
        throw new Error(sizeError);
      last = await read(page);
      if (stableStringify(last.columns) !== stableStringify(result.columns))
        throw new Error('The table changed. Reload and try again.');
      rows.push(...last.rows);
      comparisonRows.push(...(last.comparisonRows ?? []));
    }
  }
  return { ...result, rows, comparisonRows };
}

export function sheet(definition: WidgetDefinition, result: WidgetQueryResult) {
  let { columns, rows, comparisonRows = [] } = result;
  const dimensions = columns.filter((c) => c.kind === 'dimension');
  const metrics = columns.filter((c) => c.kind === 'metric');
  if (definition.type === 'table' && definition.pivotDimension) {
    const pivot = dimensions.pop()!;
    const keys = dimensions.map((c) => c.key);
    const values = metrics.map((c) => c.key);
    const { series } = pivotTableRows([...rows, ...comparisonRows], keys, pivot.key, values);
    if (series.length * metrics.length + keys.length > 16384) throw new Error(sizeError);
    columns = [
      ...dimensions,
      ...series.flatMap((s) =>
        metrics.map((c) => ({ ...c, key: s.key + '_' + c.key, label: s.label + ' / ' + c.label })),
      ),
    ];
    rows = pivotTableRows(rows, keys, pivot.key, values, series).rows;
    comparisonRows = pivotTableRows(comparisonRows, keys, pivot.key, values, series).rows;
  }
  const compare = comparisonRows.length > 0;
  if (compare)
    columns = [{ key: 'period', label: 'Period', kind: 'dimension', dataType: 'text' }, ...columns];
  if (
    columns.length > 16384 ||
    (rows.length + comparisonRows.length + 2) * columns.length > maxCells
  )
    throw new Error(sizeError);
  function cells(row: Record<string, unknown>, period: string) {
    const grouping = Number(row.__grouping) > 0;
    return columns.map((c) => {
      if (c.key === 'period') return period;
      if (grouping && row.dimension_1 == null && c === dimensions[0]) return 'Grand total';
      if (grouping && row.dimension_1 != null && c === dimensions.at(-1)) return 'Total';
      const value = row[c.key];
      if (value == null) return null;
      if (c.dataType === 'text' || c.dataType === 'id' || c.dataType === 'date')
        return String(value);
      return numericValue(value) ?? String(value);
    });
  }
  const data = rows.map((row) => cells(row, 'Current'));
  if (
    definition.type === 'table' &&
    definition.showSummaryRow &&
    result.summaryRow &&
    !definition.pivotDimension
  ) {
    data.push(cells({ ...result.summaryRow, dimension_1: 'Summary' }, 'Current'));
  }
  const previous =
    'comparison' in definition && definition.comparison?.mode === 'previousYear'
      ? 'Previous year'
      : 'Previous period';
  for (const row of comparisonRows) data.push(cells(row, previous));
  return { columns, data };
}

type Sheet = ReturnType<typeof sheet>;
export function delimited({ columns, data }: Sheet, separator: ',' | ';' | '\t') {
  const decimal =
    separator === '\t'
      ? (new Intl.NumberFormat().formatToParts(1.1).find((part) => part.type === 'decimal')
          ?.value ?? '.')
      : separator === ';'
        ? ','
        : '.';
  function encode(value: string | number | null) {
    if (typeof value === 'number') return String(value).replace('.', decimal);
    let text = value ?? '';
    if (separator === '\t') text = text.replace(/[\t\r\n]/g, ' ');
    if (/^\s*[=+@\-＝＋＠－]/u.test(text)) text = "'" + text;
    return separator !== '\t' ? '"' + text.replaceAll('"', '""') + '"' : text;
  }
  return [columns.map((c) => c.label), ...data]
    .map((row) => row.map(encode).join(separator))
    .join('\r\n');
}

export function excelCell(value: string | number | null, column: QueryResultColumn): Cell {
  if (typeof value === 'string') {
    if (value.length > 32767) throw new Error(sizeError);
    if (column.dataType === 'date') {
      // Excel serial dates have no timezone. Keep the bucket's wall clock, as in the chart.
      const parts =
        /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|[+-]\d{2}:?\d{2})?)?$/u.exec(
          value,
        );
      if (parts) {
        const date = new Date(parts[1] + 'T' + (parts[2] ?? '00:00') + 'Z');
        const time = parts[2] && !/^00:00(:00)?$/.test(parts[2]);
        if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(parts[1]!))
          return { value: date, type: Date, format: time ? 'yyyy-mm-dd hh:mm:ss' : 'yyyy-mm-dd' };
      }
    }
    return { value, type: String };
  }
  if (value === null) return null;
  const { dataType, radix = 2, currency = 'EUR' } = column;
  const digit = column.fixedDecimals || dataType === 'currency' ? '0' : '#';
  const decimals = radix ? '.' + digit.repeat(radix) : '';
  if (dataType === 'duration') return { value: value / 86400, format: '[h]:mm:ss' };
  const prefix = dataType === 'currency' ? (currency === 'EUR' ? '€' : '$') : '';
  return {
    value,
    format:
      prefix + '#,##0' + decimals + (dataType === 'percent' || dataType === 'ratio' ? '%' : ''),
  };
}

export function excelSheet({ columns, data }: Sheet) {
  if (columns.some((c) => c.label.length > 32767)) throw new Error(sizeError);
  return {
    data: [
      columns.map((c) => ({ fontWeight: 'bold' as const, value: c.label })),
      ...data.map((row) => row.map((v, i) => excelCell(v, columns[i]!))),
    ],
    columns: columns.map(() => ({ width: 22 })),
  };
}

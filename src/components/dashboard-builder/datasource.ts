import { type WidgetDefinition } from '#/domain/schema';
import { yearToDateRange } from '#/domain/dates';
import { remapWidgetDefinition } from '#/domain/remap';
import type { ApiExecutor } from '#/api/query';
import {
  type BuilderType,
  type BuilderDataSource,
  type QueryDefinition,
  type SourceDescription,
} from './shared';

export async function defaultDefinition(
  callApi: ApiExecutor,
  type: BuilderType,
  source?: BuilderDataSource,
): Promise<WidgetDefinition> {
  if (type === 'dateControl') return { type, defaultDateRange: yearToDateRange };
  if (type === 'text')
    return { type, content: { schemaVersion: 'markdown-v1', document: 'Add text' } };
  // Starts as a placeholder. The editor picks the image in the inspector.
  if (type === 'image') return { type, fit: 'contain' };
  if (!source) throw new Error('Register a datasource before adding a data widget.');
  const description = await describeSource(callApi, source.id);
  const fields = [...description.fields, ...description.calculatedFields];
  const date = fields.find((field) => field.semanticType === 'date');
  const dimension = fields.find(
    (field) => field.role === 'dimension' && field.semanticType !== 'date',
  );
  const metricField = fields.find((field) => field.role === 'metric');
  if (type === 'control') {
    if (!dimension) throw new Error('This datasource has no dimension for a filter control.');
    return {
      type,
      dataSourceId: source.id,
      fieldId: dimension.id,
      userDefinedName: 'Filter',
      allowMultiple: true,
    };
  }
  if (!date || !metricField)
    throw new Error('The datasource needs a date field and a metric field.');
  const metricFor = (field: (typeof fields)[number]) => ({
    source: {
      kind: 'field' as const,
      fieldId: field.id,
      aggregation: field.defaultAggregation ?? 'sum',
    },
    dataType:
      field.semanticType === 'currency'
        ? ('currency' as const)
        : field.semanticType === 'ratio'
          ? ('percent' as const)
          : ('number' as const),
  });
  const metric = metricFor(metricField);
  const base = { title: `New ${type}`, dataSourceId: source.id, dateRangeFieldId: date.id };
  if (type === 'scorecard') return { ...base, type, metric };
  if (type === 'gauge') return { ...base, type, metric };
  // Time-series widgets start on the date field, the same one the date range filters on.
  if (type === 'line') return { ...base, type, dimension: { fieldId: date.id }, metrics: [metric] };
  // No bar limit: rows come oldest first, so a limit would cut off the latest buckets, and the
  // automatic date granularity already keeps the bar count readable.
  if (type === 'bar') return { ...base, type, dimension: { fieldId: date.id }, metric };
  if (type === 'combo') {
    // Starts as the volume-plus-efficiency chart it exists for: the first metric as bars, another
    // metric as a line on the right axis, preferably one with a different unit.
    const metrics = fields.filter(
      (field) => field.role === 'metric' && field.id !== metricField.id,
    );
    const second =
      metrics.find((field) => metricFor(field).dataType !== metric.dataType) ?? metrics[0];
    return {
      ...base,
      type,
      dimension: { fieldId: date.id },
      metrics: [
        { ...metric, mark: 'bar', axis: 'left' },
        ...(second
          ? [{ ...metricFor(second), mark: 'line' as const, axis: 'right' as const }]
          : []),
      ],
    };
  }
  if (type === 'table')
    return {
      ...base,
      type,
      dimensions: [{ fieldId: date.id }],
      metrics: [metric],
      // Tables list raw days oldest first, so pages keep the latest days reachable.
      resultLimit: { mode: 'pagination', amount: 50 },
      showSubtotals: true,
    };
  // A pie split by day is unreadable, so it keeps a categorical dimension.
  if (!dimension) throw new Error('The datasource needs a dimension for this widget.');
  return { ...base, type, dimension: { fieldId: dimension.id }, metric, limit: 20 };
}

export async function changeSource(
  callApi: ApiExecutor,
  definition: QueryDefinition,
  sourceId: string,
  dashboardId: string,
  latestDefinition: () => WidgetDefinition = () => definition,
) {
  const [currentSource, targetSource] = await Promise.all([
    describeSource(callApi, definition.dataSourceId, dashboardId),
    describeSource(callApi, sourceId, dashboardId),
  ]);
  const latest = latestDefinition();
  if (!('dataSourceId' in latest) || latest.dataSourceId !== definition.dataSourceId)
    throw new Error('Widget datasource changed while loading.');
  const remapped = remapWidgetDefinition(latest, currentSource, sourceId, targetSource);
  return remapped.type === 'control' ? { ...remapped, defaultValues: undefined } : remapped;
}

export function describeSource(callApi: ApiExecutor, sourceId: string, dashboardId?: string) {
  return callApi<SourceDescription>({
    action: 'describeDatasource',
    dataSourceId: sourceId,
    dashboardId,
  });
}

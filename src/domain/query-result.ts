import type { Aggregation, Currency, SemanticType, WidgetDefinition, WidgetMetric } from './schema';

interface NamedField {
  id: string;
  label: string;
  semanticType: SemanticType;
  currency?: Currency;
}

interface NamedLibraryMetric {
  id: string;
  name: string;
  semanticType: SemanticType;
}

interface QueryResultMetadata {
  fields: NamedField[];
  calculatedFields: NamedField[];
  libraryMetrics: NamedLibraryMetric[];
}

export interface QueryResultColumn {
  key: string;
  label: string;
  kind: 'dimension' | 'metric';
  dataType: SemanticType | 'number' | 'percent' | 'duration';
  /** Set for currency metrics read straight from a field; formatting falls back to EUR. */
  currency?: Currency;
  radix?: number;
  fixedDecimals?: boolean;
  conditionalFormat?: Array<
    | {
        comparator: 'gt' | 'lt' | 'gte' | 'lte';
        value: number;
        color: 'positive' | 'warning' | 'negative' | 'neutral';
      }
    | {
        comparator: 'between';
        min: number;
        max: number;
        color: 'positive' | 'warning' | 'negative' | 'neutral';
      }
  >;
  colorScale?: WidgetMetric['colorScale'];
}

export function queryResultColumns(
  definition: WidgetDefinition,
  metadata: QueryResultMetadata,
): QueryResultColumn[] {
  const dimensions = widgetDimensions(definition).map((dimension, index) => {
    const field = fieldById(dimension.fieldId, metadata);
    return {
      key: `dimension_${index + 1}`,
      label: dimension.userDefinedName ?? field.label,
      kind: 'dimension' as const,
      dataType: field.semanticType,
    };
  });
  const metrics = widgetMetrics(definition).map((metric, index) => ({
    key: `metric_${index + 1}`,
    label: metric.userDefinedName ?? metricSourceName(metric.source, metadata),
    kind: 'metric' as const,
    dataType: liveMetricDataType(metric, metadata),
    ...metricCurrency(metric, metadata),
    ...(metric.displayFormat?.radix === undefined ? {} : { radix: metric.displayFormat.radix }),
    ...(metric.displayFormat?.fixedDecimals ? { fixedDecimals: true } : {}),
    ...(metric.conditionalFormat ? { conditionalFormat: metric.conditionalFormat } : {}),
    ...(metric.colorScale ? { colorScale: metric.colorScale } : {}),
  }));
  return [...dimensions, ...metrics];
}

function widgetDimensions(definition: WidgetDefinition) {
  if (definition.type === 'line' || definition.type === 'combo') return [definition.dimension];
  if (definition.type === 'bar' || definition.type === 'pie') {
    return [
      definition.dimension,
      ...(definition.breakdownDimension ? [definition.breakdownDimension] : []),
    ];
  }
  return definition.type === 'table'
    ? [...definition.dimensions, ...(definition.pivotDimension ? [definition.pivotDimension] : [])]
    : [];
}

function widgetMetrics(definition: WidgetDefinition) {
  if (
    definition.type === 'scorecard' ||
    definition.type === 'gauge' ||
    definition.type === 'bar' ||
    definition.type === 'pie'
  )
    return [definition.metric];
  return definition.type === 'line' || definition.type === 'combo' || definition.type === 'table'
    ? definition.metrics
    : [];
}

/**
 * How a metric built on a field or library metric is shown. Counting rows of a currency field
 * yields a plain number, not money.
 */
export function metricDataType(
  semanticType: SemanticType,
  aggregation?: Aggregation,
): WidgetMetric['dataType'] {
  if (aggregation === 'count' || aggregation === 'countDistinct') return 'number';
  if (semanticType === 'currency') return 'currency';
  if (semanticType === 'ratio') return 'percent';
  return 'number';
}

// Widgets store a dataType, but for field and library metrics the datasource is the source of
// truth, so changing a field type there reformats every widget without re-picking the metric.
// Expressions have no field to read from, and no field type means duration, so both keep theirs.
function liveMetricDataType(metric: WidgetMetric, metadata: QueryResultMetadata) {
  if (metric.source.kind === 'expression' || metric.dataType === 'duration') return metric.dataType;
  if (metric.source.kind === 'field')
    return metricDataType(
      fieldById(metric.source.fieldId, metadata).semanticType,
      metric.source.aggregation,
    );
  return metricDataType(libraryMetricById(metric.source.libraryMetricId, metadata).semanticType);
}

// The currency belongs to the field, so changing it on the datasource updates every widget at once.
function metricCurrency(metric: WidgetMetric, metadata: QueryResultMetadata) {
  if (liveMetricDataType(metric, metadata) !== 'currency' || metric.source.kind !== 'field')
    return {};
  const currency = fieldById(metric.source.fieldId, metadata).currency;
  return currency ? { currency } : {};
}

function fieldById(fieldId: string, metadata: QueryResultMetadata) {
  const field = [...metadata.fields, ...metadata.calculatedFields].find(
    (candidate) => candidate.id === fieldId,
  );
  if (!field) throw new Error(`Unknown field ${fieldId}.`);
  return field;
}

/** What an expression metric is called until someone names it. */
export const expressionMetricName = 'Custom expression';

function metricSourceName(
  source: ReturnType<typeof widgetMetrics>[number]['source'],
  metadata: QueryResultMetadata,
) {
  if (source.kind === 'field') return fieldById(source.fieldId, metadata).label;
  if (source.kind === 'expression') return expressionMetricName;
  return libraryMetricById(source.libraryMetricId, metadata).name;
}

function libraryMetricById(libraryMetricId: string, metadata: QueryResultMetadata) {
  const metric = metadata.libraryMetrics.find((candidate) => candidate.id === libraryMetricId);
  if (!metric) throw new Error(`Unknown library metric ${libraryMetricId}.`);
  return metric;
}

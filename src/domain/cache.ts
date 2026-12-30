import type { SqlDialect } from '#/query/dialect';
import type { SemanticType, WidgetDefinition } from './schema';

interface QueryMetadata {
  fields: Array<{
    id: string;
    columnName: string;
    canonicalName: string;
    label: string;
    semanticType: SemanticType;
    castTo: string | null;
  }>;
  calculatedFields: Array<{
    id: string;
    canonicalName: string;
    label: string;
    semanticType: SemanticType;
    expression: string;
    formulaDialect?: SqlDialect | null;
  }>;
  libraryMetrics: Array<{
    id: string;
    canonicalName: string;
    name: string;
    expression: string;
    formulaDialect?: SqlDialect | null;
  }>;
}

export function widgetDependencyState(definition: WidgetDefinition, metadata: QueryMetadata) {
  const libraryMetricIds = new Set([
    ...metricsIn(definition).flatMap((metric) =>
      metric.source.kind === 'library' ? [metric.source.libraryMetricId] : [],
    ),
    ...(definition.type === 'gauge' && definition.upperLimit?.kind === 'library'
      ? [definition.upperLimit.libraryMetricId]
      : []),
  ]);
  return {
    // Bump when compiled results change for an unchanged definition, such as a new row order.
    queryResultVersion: 5,
    definition: queryDefinition(definition),
    fields: metadata.fields
      .map(({ id, columnName, canonicalName, label, semanticType, castTo }) => ({
        id,
        columnName,
        canonicalName,
        label,
        semanticType,
        castTo,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    calculatedFields: metadata.calculatedFields
      .map(({ id, canonicalName, label, semanticType, expression, formulaDialect }) => ({
        id,
        canonicalName,
        label,
        semanticType,
        expression,
        formulaDialect,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    libraryMetrics: metadata.libraryMetrics
      .filter((metric) => libraryMetricIds.has(metric.id))
      .map(({ id, canonicalName, name, expression, formulaDialect }) => ({
        id,
        canonicalName,
        name,
        expression,
        formulaDialect,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
}

// These only restyle or relabel a card, so they never change what its query returns.
export function withoutCardPresentation(definition: WidgetDefinition) {
  const {
    appearance: _appearance,
    title: _title,
    titleStyle: _titleStyle,
    textStyle: _textStyle,
    valueStyle: _valueStyle,
    tableStyle: _tableStyle,
    autoHeight: _autoHeight,
    showDataLabels: _showDataLabels,
    ...query
  } = definition as WidgetDefinition & {
    title?: string;
    titleStyle?: unknown;
    textStyle?: unknown;
    valueStyle?: unknown;
    tableStyle?: unknown;
    autoHeight?: unknown;
    showDataLabels?: unknown;
  };
  if (query.type === 'table') {
    const withoutWidth = <
      Column extends {
        columnWidth?: number;
        resizedWidth?: number;
        pivotWidths?: Record<string, number>;
      },
    >({
      columnWidth: _width,
      resizedWidth: _resized,
      pivotWidths: _pivotWidths,
      ...column
    }: Column) => column;
    return {
      ...query,
      dimensions: query.dimensions.map(withoutWidth),
      ...(query.pivotDimension && { pivotDimension: withoutWidth(query.pivotDimension) }),
      metrics: query.metrics.map(withoutWidth),
    };
  }
  return query;
}

function queryDefinition(definition: WidgetDefinition) {
  // colorScale stays in the key: paged results carry scale bounds only when a metric has one.
  const withoutMetricPresentation = (metric: ReturnType<typeof metricsIn>[number]) => {
    const {
      conditionalFormat: _conditionalFormat,
      displayFormat: _displayFormat,
      styling: _styling,
      userDefinedName: _userDefinedName,
      ...queryMetric
    } = metric;
    return queryMetric;
  };
  const query = withoutCardPresentation(withoutDimensionPresentation(definition));
  if ('metric' in query) return { ...query, metric: withoutMetricPresentation(query.metric) };
  if ('metrics' in query)
    return { ...query, metrics: query.metrics.map(withoutMetricPresentation) };
  return query;
}

// Names and date formats only change labels, so keep the cached rows.
function withoutDimensionPresentation(definition: WidgetDefinition): WidgetDefinition {
  const unnamed = <Dimension extends { userDefinedName?: string; dateFormat?: string }>({
    userDefinedName: _userDefinedName,
    dateFormat: _dateFormat,
    ...dimension
  }: Dimension) => dimension;
  let query = definition;
  if ('dimension' in query) query = { ...query, dimension: unnamed(query.dimension) };
  if ('dimensions' in query) query = { ...query, dimensions: query.dimensions.map(unnamed) };
  if ('drillDimensions' in query && query.drillDimensions)
    query = { ...query, drillDimensions: query.drillDimensions.map(unnamed) };
  if ('breakdownDimension' in query && query.breakdownDimension)
    query = { ...query, breakdownDimension: unnamed(query.breakdownDimension) };
  if ('pivotDimension' in query && query.pivotDimension)
    query = { ...query, pivotDimension: unnamed(query.pivotDimension) };
  return query;
}

export function queryCacheState(input: {
  definitionHash: string;
  requestedDateRange: unknown;
  resolvedDateRange: { start: string; end: string };
  resolvedControls: unknown;
  drillPath: unknown[];
  dataSourceConnector: string;
  dataSourceVersion: string;
  timezone: string;
  dateBucketTarget: number;
}) {
  return {
    version: 3,
    definitionHash: input.definitionHash,
    controlState: {
      dateRange: {
        requested: input.requestedDateRange,
        resolved: input.resolvedDateRange,
      },
      values: input.resolvedControls,
    },
    drillPath: input.drillPath,
    dataSource: {
      connector: input.dataSourceConnector,
      version: input.dataSourceVersion,
    },
    timezone: input.timezone,
    dateBucketTarget: input.dateBucketTarget,
  };
}

function metricsIn(definition: WidgetDefinition) {
  return 'metric' in definition
    ? [definition.metric]
    : 'metrics' in definition
      ? definition.metrics
      : [];
}

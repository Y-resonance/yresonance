import { scopedDefinition, groups, filterError, validNumber } from '#/domain/filters';
import type { WidgetQueryResult } from '#/domain/export-data';
import { platform } from '#/platform/index.server';
import { dashboardControlWidgets, dashboardWidgets } from '#/domain/schema';
import { type ApiRequest } from '#/api/contracts';
import {
  type ControlState,
  type WidgetDefinition,
  type DashboardDocument,
  type DashboardWidget,
  type DrillPath,
  type WidgetSort,
  controlStateSchema,
} from '#/domain/schema';
import { drilledQuery, drillLevels } from '#/domain/drill-down';
import { isSortableColumn, withViewerSort } from '#/domain/table-sort';
import { activeDashboardPage } from '#/domain/dashboard-pages';
import { recordProductMetric } from '#/observability';
import {
  mergeControlState,
  controlDefaultValues,
  singleValueControlWithMultipleSelections,
} from '#/domain/control-state';
import { loadQueryMetadata, loadQueryContext } from './records.server';
import { queryResultColumns } from '#/domain/query-result';
import {
  comparisonDateRange,
  invalidRangeMessage,
  latestQueryableDate,
  resolveDateRange,
} from '#/domain/dates';
import { dateBucketTarget, resolveDateGranularity } from '#/domain/date-granularity';
import { hashJson } from '#/domain/hash';
import { widgetDependencyState, queryCacheState } from '#/domain/cache';
import { alignDateComparisonRows, pivotWidthKey, valueKey } from '#/domain/widget-results';
import { ApiError } from './errors';
import { type DataSourceRecord, type FieldRecord } from '#/query/types';
import { formulaTypeForSemanticType } from '#/query/formula';
import { filterConditionValues } from '#/domain/widget-editing';
import { authorizeDashboard } from './dashboard-access.server';
import { assertWorkspaceAsset } from './image-assets.server';
import { widgetById } from './dashboard-records.server';
import { connectorFor, normalize, datasourceOperation } from './datasource-operations.server';

export async function previewWidget(request: Extract<ApiRequest, { action: 'previewWidget' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  if (request.widgetId) widgetById(access.document, request.widgetId);
  else if (request.pageId && !access.document.pages.some((p) => p.id === request.pageId))
    throw new ApiError(404, 'page_not_found', 'Page not found.');
  await validateDefinition(access.document, request.definition);
  return runDefinition(
    access.document,
    scopedDefinition(
      access.document,
      request.definition,
      request.widgetId,
      request.pageId ?? access.document.pages[0]?.id,
    ),
    request.controlState ?? {},
    request.width,
    request.drillPath,
  );
}

export async function queryWidget(
  dashboardId: string,
  widgetId: string,
  state: ControlState | undefined,
  shareToken?: string,
  page = 0,
  refresh = false,
  drillPath: DrillPath = [],
  sort?: WidgetSort,
) {
  const access = await authorizeDashboard(dashboardId, 'viewer', shareToken);
  const result: WidgetQueryResult = await queryDashboardWidget(
    access.document,
    widgetId,
    state,
    page,
    refresh,
    drillPath,
    sort,
  );
  if (access.role !== 'viewer') return result;
  const { definition } = widgetById(access.document, widgetId);
  if (
    definition.type !== 'table' ||
    !definition.pivotDimension ||
    !definition.metrics.some((metric) => metric.pivotWidths)
  )
    return result;
  // Resolve only groups in this response, after reading the shared query cache.
  const pivot = result.columns[definition.dimensions.length];
  if (!pivot) return result;
  const keys = new Set(
    [...result.rows, ...(result.comparisonRows ?? [])].map((row) =>
      pivotWidthKey(definition.pivotDimension!.fieldId, valueKey(row[pivot.key])),
    ),
  );
  result.columns
    .filter((column) => column.kind === 'metric')
    .forEach((column, index) => {
      const saved = definition.metrics[index]?.pivotWidths;
      if (saved)
        column.pivotWidths = Object.fromEntries(
          Object.entries(saved).filter(([key]) => keys.has(key)),
        );
    });
  return result;
}

// Excel reads every page against the same authorized dashboard revision.
export async function queryDashboardWidget(
  dashboard: DashboardDocument,
  widgetId: string,
  state: ControlState | undefined,
  page: number,
  refresh: boolean,
  drillPath: DrillPath = [],
  sort?: WidgetSort,
  asOf?: Date,
) {
  const dashboardId = dashboard.id;
  const widget = widgetById(dashboard, widgetId);
  const definition = viewerSortedDefinition(
    scopedDefinition(dashboard, widget.definition, widget.id),
    sort,
  );
  const { controlState, query } = await prepareWidgetQuery(
    dashboard,
    definition,
    state,
    widget.layout.width,
    drillPath,
    asOf,
  );
  if (drillPath.length) {
    // Counted per query, so a control change while drilled counts again. Good enough to see which
    // widgets and levels viewers and agents actually use.
    console.info('yresonance.widget_drill', {
      dashboardId,
      widgetId,
      widgetType: widget.definition.type,
      level: drillPath.length,
    });
    recordProductMetric('widget_drill', {
      labels: [widget.definition.type, String(drillPath.length), widgetId],
      index: dashboardId,
    });
  }
  if (!query) return { rows: [], columns: [], controlState };
  const {
    dataSource,
    connector,
    metadata,
    columns,
    resolvedControls,
    dateRange,
    resolvedDateRange,
    bucketTarget,
  } = query;
  // The sort is part of the definition, so each viewer sort is cached on its own.
  const currentDefinitionHash = await hashJson(widgetDependencyState(definition, metadata));
  const pageSize =
    widget.definition.type === 'table' && widget.definition.resultLimit.mode === 'pagination'
      ? widget.definition.resultLimit.amount
      : undefined;
  const datasourceIdentity = await datasourceOperation(() => connector.cacheIdentity(dataSource));
  const ttlSeconds = cacheTtlSeconds(dataSource);
  const cacheKey = await hashJson({
    workspaceId: dataSource.workspaceId,
    datasourceId: dataSource.id,
    datasourceIdentity,
    cacheTtlSeconds: ttlSeconds,
    ...queryCacheState({
      definitionHash: currentDefinitionHash,
      requestedDateRange: dateRange,
      resolvedDateRange,
      resolvedControls: normalize(resolvedControls),
      drillPath,
      dataSourceConnector: connector.type,
      dataSourceVersion: dataSource.version,
      timezone: dashboard.timezone,
      dateBucketTarget: bucketTarget,
    }),
    page: pageSize === undefined ? 0 : page,
  });
  const cached =
    ttlSeconds > 0 && !refresh
      ? await platform.cache.get<{ cachedAt: number; result: Omit<WidgetQueryResult, 'columns'> }>(
          cacheKey,
          'json',
        )
      : null;
  if (cached && Date.now() - cached.cachedAt < ttlSeconds * 1000) {
    console.info('yresonance.query_cache', { dashboardId, widgetId, outcome: 'hit' });
    return { ...cached.result, columns, controlState, cache: 'hit' };
  }
  console.info('yresonance.query_cache', {
    dashboardId,
    widgetId,
    outcome: ttlSeconds === 0 ? 'disabled' : refresh ? 'refresh' : 'miss',
  });
  const pageOffset = pageSize === undefined ? undefined : page * pageSize;
  const [{ rows, comparisonRows: alignedComparisonRows }, scaleBounds] = await Promise.all([
    executeWidgetQuery(query, pageOffset),
    pageSize === undefined ? undefined : colorScaleBounds(query),
  ]);
  const hasMore = pageSize !== undefined && rows.length > pageSize;
  const result = {
    rows: normalize(pageSize === undefined ? rows : rows.slice(0, pageSize)),
    ...(alignedComparisonRows
      ? {
          comparisonRows: normalize(
            pageSize === undefined
              ? alignedComparisonRows
              : alignedComparisonRows.slice(0, pageSize),
          ),
        }
      : {}),
    ...(scaleBounds ? { scaleBounds } : {}),
    ...(pageSize === undefined ? {} : { page, hasMore }),
  };
  if (ttlSeconds > 0) {
    // KV permits one write per key per second. Identical widgets can refresh together.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await platform.cache.put(cacheKey, JSON.stringify({ cachedAt: Date.now(), result }), {
          expirationTtl: Math.max(60, ttlSeconds),
        });
        break;
      } catch (error) {
        if (attempt === 0 && error instanceof Error && error.message.includes('429')) {
          console.info('yresonance.query_cache_write', { dashboardId, widgetId, outcome: 'retry' });
          await new Promise((resolve) => setTimeout(resolve, 1100));
          continue;
        }
        // A cache outage must not discard rows that the datasource already returned.
        console.warn('yresonance.query_cache_write', {
          dashboardId,
          widgetId,
          outcome: 'failed',
          error: error instanceof Error ? error.message : String(error),
        });
        break;
      }
    }
  }
  return { ...result, columns, controlState, cache: 'miss' };
}

// Viewers only run queries the dashboard defines, so their sort may only reorder a table by a
// column it already shows. A column the editor has since removed falls back to the saved sort, so
// an open page or an old link keeps working.
function viewerSortedDefinition(definition: WidgetDefinition, sort: WidgetSort | undefined) {
  if (!sort) return definition;
  if (definition.type !== 'table')
    throw new ApiError(400, 'invalid_sort', 'Only table widgets can be sorted.');
  return isSortableColumn(definition, sort.target) ? withViewerSort(definition, sort) : definition;
}

/**
 * The day a dashboard page's data reaches, shown as "Data available through" in the header. Each
 * card filters one datasource by one date field; this reads the latest date of every such pair on
 * the page and returns the earliest of them, so every widget there has data up to that day. Scoped
 * to one page so a stale source elsewhere does not hold back the date. When any source fails or has
 * no readable date, the date is unknown and `through` is null.
 */
export async function getDataAvailability(
  dashboardId: string,
  pageId?: string,
  shareToken?: string,
  refresh = false,
) {
  const access = await authorizeDashboard(dashboardId, 'viewer', shareToken);
  const pairs = new Map(
    (activeDashboardPage(access.document, pageId)?.widgets ?? []).flatMap(({ definition }) =>
      'dateRangeFieldId' in definition
        ? [
            [
              `${definition.dataSourceId}:${definition.dateRangeFieldId}`,
              { dataSourceId: definition.dataSourceId, fieldId: definition.dateRangeFieldId },
            ] as const,
          ]
        : [],
    ),
  );
  const results = await Promise.allSettled(
    [...pairs.values()].map((pair) =>
      latestFieldDate(access.document.workspaceId, pair.dataSourceId, pair.fieldId, refresh),
    ),
  );
  const dates = results.map((result) => (result.status === 'fulfilled' ? result.value : null));
  const failed = results.filter((result) => result.status === 'rejected').length;
  const undated = dates.filter((date) => !date).length - failed;
  if (failed || undated)
    console.warn('yresonance.data_availability', {
      dashboardId,
      pageId,
      sources: pairs.size,
      failed,
      undated,
    });
  // Leaving out a source without a readable date (failed, empty, or field removed) could claim
  // more recent data than its widgets have, so the page date is unknown then.
  return {
    through: dates.every((date): date is string => !!date) ? (dates.sort()[0] ?? null) : null,
  };
}

async function latestFieldDate(
  workspaceId: string,
  dataSourceId: string,
  fieldId: string,
  refresh: boolean,
) {
  const { dataSource, metadata } = await loadQueryContext(dataSourceId, workspaceId);
  const field = [...metadata.fields, ...metadata.calculatedFields].find(
    (candidate) => candidate.id === fieldId,
  );
  if (!field) return undefined;
  const connector = connectorFor(dataSource);
  const ttlSeconds = cacheTtlSeconds(dataSource);
  const cacheKey = await hashJson({
    kind: 'latestFieldDate',
    workspaceId,
    datasourceId: dataSource.id,
    datasourceIdentity: await datasourceOperation(() => connector.cacheIdentity(dataSource)),
    dataSourceVersion: dataSource.version,
    cacheTtlSeconds: ttlSeconds,
    field,
  });
  const cached =
    ttlSeconds > 0 && !refresh
      ? await platform.cache.get<{ cachedAt: number; date: string | null }>(cacheKey, 'json')
      : null;
  if (cached && Date.now() - cached.cachedAt < ttlSeconds * 1000) return cached.date;
  // Filter options sorted descending put the latest non-empty dates first on every backend. The
  // first real calendar day wins, so a stray impossible value does not hide the rest.
  const rows = await datasourceOperation(() =>
    connector.executeQuery<{ value: unknown }>(dataSource, {
      kind: 'controlOptions',
      field,
      metadata,
      direction: 'DESC',
    }),
  );
  const date =
    rows
      .map((row) => normalize(row.value))
      .map((value) => (typeof value === 'string' ? calendarDay(value) : null))
      .find((day) => day !== null) ?? null;
  if (ttlSeconds > 0)
    await platform.cache
      .put(cacheKey, JSON.stringify({ cachedAt: Date.now(), date }), {
        expirationTtl: Math.max(60, ttlSeconds),
      })
      .catch((error: unknown) =>
        console.warn('yresonance.query_cache_write', {
          kind: 'latestFieldDate',
          outcome: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  return date;
}

// The leading YYYY-MM-DD of a date or timestamp, or null when it is not a real calendar day. A text
// column marked as a date can hold values like 2026-02-30, which Date would roll into March.
function calendarDay(value: string) {
  const day = /^\d{4}-\d{2}-\d{2}/u.exec(value)?.[0];
  if (!day) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(day) ? day : null;
}

function cacheTtlSeconds(dataSource: DataSourceRecord) {
  const policy = dataSource.cachePolicy ?? { mode: 'default' };
  return policy.mode === 'disabled'
    ? 0
    : policy.mode === 'duration'
      ? policy.ttlSeconds
      : connectorFor(dataSource).defaultCacheTtlSeconds(dataSource);
}

export async function explainWidget(dashboardId: string, widgetId: string, shareToken?: string) {
  const access = await authorizeDashboard(dashboardId, 'viewer', shareToken);
  const widget = widgetById(access.document, widgetId);
  if (!compilesToQuery(widget.definition)) return { sql: null, definitions: [] };
  const { dataSource, metadata } = await loadQueryContext(
    widget.definition.dataSourceId,
    access.document.workspaceId,
  );
  const definition = scopedDefinition(access.document, widget.definition, widget.id);
  const explanation = await datasourceOperation(() =>
    connectorFor(dataSource).explainQuery(dataSource, {
      kind: 'widget',
      dashboard: access.document,
      definition,
      metadata,
      controlState: {},
      dateBucketTarget: dateBucketTarget(widget.layout.width),
    }),
  );
  const calculatedDefinitions = metadata.calculatedFields
    .filter((field) => definitionFieldIds(definition).includes(field.id))
    .map((field) => ({
      name: field.label,
      expression: field.expression,
      description: field.description,
    }));
  return {
    sql: explanation.sql,
    definitions: [...calculatedDefinitions, ...explanation.definitions],
  };
}

export async function getControlOptions(
  dashboardId: string,
  controlId: string,
  search: string | undefined,
  shareToken?: string,
) {
  const access = await authorizeDashboard(dashboardId, 'viewer', shareToken);
  const control = widgetById(access.document, controlId);
  if (control.definition.type !== 'control')
    throw new ApiError(400, 'not_a_control', 'The selected widget is not a filter control.');
  const controlDefinition = scopedDefinition(access.document, control.definition, control.id);
  if (controlDefinition.type !== 'control') throw new Error('Invalid control.');
  return options(access.document.workspaceId, controlDefinition, search);
}
export async function suggestFilterValues(
  request: Extract<ApiRequest, { action: 'suggestFilterValues' }>,
) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  return options(access.document.workspaceId, request, request.search);
}
async function options(
  workspaceId: string,
  controlDefinition: Pick<
    Extract<WidgetDefinition, { type: 'control' }>,
    'dataSourceId' | 'fieldId' | 'filter' | 'optionsSortDirection'
  >,
  search?: string,
) {
  const { dataSource, metadata } = await loadQueryContext(
    controlDefinition.dataSourceId,
    workspaceId,
  );
  const field =
    metadata.fields.find((item) => item.id === controlDefinition.fieldId) ??
    metadata.calculatedFields.find((item) => item.id === controlDefinition.fieldId);
  if (!field) throw new ApiError(400, 'unknown_field', 'The control field no longer exists.');
  const direction = controlDefinition.optionsSortDirection === 'desc' ? 'DESC' : 'ASC';
  const rows = await datasourceOperation(() =>
    connectorFor(dataSource).executeQuery<{ value: unknown }>(dataSource, {
      kind: 'controlOptions',
      field,
      metadata,
      search,
      filter: controlDefinition.filter,
      direction,
    }),
  );
  return { values: rows.map((row) => normalize(row.value)) };
}

export function defaultControlState(dashboard: DashboardDocument): ControlState {
  const dateControl = dashboardControlWidgets(dashboard).find(
    (widget) => widget.definition.type === 'dateControl',
  );
  const values = Object.fromEntries(
    dashboardControlWidgets(dashboard).flatMap((widget) =>
      widget.definition.type === 'control' && controlDefaultValues(widget)?.length
        ? [[widget.id, controlDefaultValues(widget)]]
        : [],
    ),
  );
  return {
    ...(dateControl?.definition.type === 'dateControl'
      ? { dateRange: dateControl.definition.defaultDateRange ?? dashboard.defaultDateRange }
      : {}),
    ...(Object.keys(values).length ? { values } : {}),
  };
}

export async function validateDefinition(
  dashboard: DashboardDocument,
  definition: WidgetDefinition,
  context?: Awaited<ReturnType<typeof loadQueryContext>>,
) {
  if (
    definition.type === 'control' &&
    !definition.allowMultiple &&
    (definition.defaultValues?.length ?? 0) > 1
  )
    throw new ApiError(
      400,
      'multiple_default_values_not_allowed',
      'A single-select filter accepts only one default value.',
    );
  if (definition.type === 'image') {
    for (const assetId of [definition.assetId, definition.darkAssetId])
      if (assetId) await assertWorkspaceAsset(dashboard.workspaceId, assetId);
    return;
  }
  if (!('dataSourceId' in definition)) return;
  const { dataSource, metadata } =
    context ?? (await loadQueryContext(definition.dataSourceId, dashboard.workspaceId));
  if (
    definition.filterIds?.some(
      (id) =>
        !dashboard.filterLibrary?.some(
          (f) => f.id === id && f.dataSourceId === definition.dataSourceId,
        ),
    )
  )
    throw new ApiError(400, 'invalid_filter', 'Choose a saved filter for this datasource.');
  const filter = definition.filter;
  if (
    filter &&
    (filter.and ||
      filter.conditions.some(
        (c) =>
          c.typed ||
          c.exclude !== undefined ||
          [
            'between',
            'literalContains',
            'regexMatch',
            'regexContains',
            'startsWith',
            'endsWith',
          ].includes(c.operator),
      ))
  ) {
    const error = filterError(filter, [...metadata.fields, ...metadata.calculatedFields]);
    if (error) throw new ApiError(400, 'invalid_filter', error);
  }
  const referenced = definitionFieldIds(definition);
  const known = new Set(
    [...metadata.fields, ...metadata.calculatedFields].map((field) => field.id),
  );
  if (referenced.some((id) => !known.has(id)))
    throw new ApiError(
      400,
      'unknown_field',
      'The widget references a field that does not belong to its datasource.',
    );
  const metadataById = new Map(
    [...metadata.fields, ...metadata.calculatedFields].map((field) => [field.id, field]),
  );
  if (
    definitionDimensions(definition).some(
      (dimension) =>
        (dimension.dateGranularity || dimension.dateFormat) &&
        metadataById.get(dimension.fieldId)?.semanticType !== 'date',
    )
  )
    throw new ApiError(
      400,
      'invalid_date_granularity',
      'Date grouping and formatting require a date dimension.',
    );
  // Clicked values filter by equality, which a date bucket cannot express. Only the level nobody
  // clicks, the last one, may be a date.
  if (
    drillLevels(definition)
      .slice(0, -1)
      .some((dimension) => metadataById.get(dimension.fieldId)?.semanticType === 'date')
  )
    throw new ApiError(
      400,
      'invalid_drill_dimension',
      'Only the last drill-down level can be a date dimension.',
    );
  if (!compilesToQuery(definition)) return;
  await datasourceOperation(() =>
    connectorFor(dataSource).validateQuery(dataSource, {
      kind: 'widget',
      dashboard,
      definition,
      metadata,
      controlState: {},
      dateBucketTarget: 60,
    }),
  );
}

async function runDefinition(
  dashboard: DashboardDocument,
  definition: WidgetDefinition,
  state: ControlState,
  width = 8,
  drillPath: DrillPath = [],
) {
  const { controlState, query } = await prepareWidgetQuery(
    dashboard,
    definition,
    state,
    width,
    drillPath,
  );
  if (!query) return { rows: [], controlState };
  const { rows, comparisonRows } = await executeWidgetQuery(query);
  return {
    rows: normalize(rows),
    columns: query.columns,
    ...(comparisonRows ? { comparisonRows: normalize(comparisonRows) } : {}),
    controlState,
  };
}

// Resolve once before either cache lookup or execution, including relative dates and controls.
async function prepareWidgetQuery(
  dashboard: DashboardDocument,
  storedDefinition: WidgetDefinition,
  state: ControlState | undefined,
  width: number,
  drillPath: DrillPath = [],
  asOf = new Date(),
) {
  const defaults = defaultControlState(dashboard);
  const controlState = validateControlState(dashboard, mergeControlState(defaults, state));
  const drilled = drilledQuery(storedDefinition, drillPath);
  if (!drilled)
    throw new ApiError(
      400,
      'invalid_drill_path',
      'The drill path is deeper than the drill-down levels this widget defines.',
    );
  const definition = drilled.definition;
  if (!compilesToQuery(definition)) return { controlState, query: undefined };
  const { dataSource, metadata } = await loadQueryContext(
    definition.dataSourceId,
    dashboard.workspaceId,
  );
  assertNumericFilterValues(definition, [...metadata.fields, ...metadata.calculatedFields]);
  const columns = queryResultColumns(definition, metadata);
  const resolvedControls = [
    ...(await resolveControls(
      dashboard,
      definition,
      [...metadata.fields, ...metadata.calculatedFields],
      controlState,
    )),
    ...drilled.filters,
  ];
  const dateRange = controlState.dateRange ?? dashboard.defaultDateRange;
  const resolvedDateRange = resolveDateRange(dateRange, dashboard.timezone, asOf);
  // Ranges are cut off at yesterday, so "This month" on the 1st has no complete day yet. Such a
  // range returns no rows without asking the datasource. Any other reversed range is a bad request.
  const latest = latestQueryableDate(dashboard.timezone, asOf);
  const noCompleteDays = resolvedDateRange.start > latest && resolvedDateRange.end === latest;
  if (!noCompleteDays && resolvedDateRange.start > resolvedDateRange.end)
    throw new ApiError(400, 'invalid_date_range', invalidRangeMessage);
  const bucketTarget = dateBucketTarget(width);
  const comparisonGranularity = resolvedWidgetDateGranularity(
    definition,
    metadata,
    resolvedDateRange,
    bucketTarget,
  );
  const resolvedControlState: ControlState = {
    ...controlState,
    dateRange: {
      startDate: { fixed: resolvedDateRange.start },
      endDate: { fixed: resolvedDateRange.end },
    },
  };
  return {
    controlState,
    query: {
      dashboard,
      definition,
      dataSource,
      connector: connectorFor(dataSource),
      metadata,
      columns,
      resolvedControls,
      dateRange,
      resolvedDateRange,
      bucketTarget,
      comparisonGranularity,
      resolvedControlState,
      noCompleteDays,
    },
  };
}

// Paging and caching belong to the saved-widget caller; preview uses the same query without them.
async function executeWidgetQuery(
  query: NonNullable<Awaited<ReturnType<typeof prepareWidgetQuery>>['query']>,
  offset?: number,
) {
  const {
    dashboard,
    definition,
    dataSource,
    connector,
    metadata,
    resolvedControls,
    resolvedDateRange,
    bucketTarget,
    comparisonGranularity,
    resolvedControlState,
    noCompleteDays,
  } = query;
  const comparison = widgetComparison(definition);
  if (noCompleteDays) return { rows: [], comparisonRows: comparison ? [] : undefined };
  const run = (queryControlState: ControlState) =>
    datasourceOperation(() =>
      connector.executeQuery<Record<string, unknown>>(dataSource, {
        kind: 'widget',
        dashboard,
        definition,
        metadata,
        controlState: queryControlState,
        resolvedControls,
        offset,
        dateBucketTarget: bucketTarget,
      }),
    );
  const [rows, comparisonRows] = await Promise.all([
    run(resolvedControlState),
    comparison
      ? run({
          ...resolvedControlState,
          dateRange: comparisonDateRange(
            resolvedControlState.dateRange!,
            comparison,
            dashboard.timezone,
          ),
        })
      : Promise.resolve(undefined),
  ]);
  const alignedComparisonRows =
    comparisonRows && comparison && hasDateDimension(definition, metadata)
      ? alignDateComparisonRows(
          comparisonRows,
          comparison,
          resolvedDateRange,
          comparisonGranularity,
        )
      : comparisonRows;
  return { rows, comparisonRows: alignedComparisonRows };
}

// A page only sees its own rows, so paged tables read color scale bounds over the whole result.
async function colorScaleBounds(
  query: NonNullable<Awaited<ReturnType<typeof prepareWidgetQuery>>['query']>,
) {
  const { definition, dataSource, connector } = query;
  if (
    query.noCompleteDays ||
    definition.type !== 'table' ||
    !definition.metrics.some((metric) => metric.colorScale)
  )
    return undefined;
  const [bounds] = await datasourceOperation(() =>
    connector.executeQuery<Record<string, unknown>>(dataSource, {
      kind: 'widget',
      dashboard: query.dashboard,
      definition,
      metadata: query.metadata,
      controlState: query.resolvedControlState,
      resolvedControls: query.resolvedControls,
      scaleBounds: true,
      dateBucketTarget: query.bucketTarget,
    }),
  );
  // Empty or non-finite bounds (all NULL, or infinity that ClickHouse sends as null) get no scale.
  const bound = (value: unknown) => (value == null ? NaN : Number(value));
  return Object.fromEntries(
    definition.metrics.flatMap((metric, index) => {
      const min = bound(bounds?.[`min_${index + 1}`]);
      const max = bound(bounds?.[`max_${index + 1}`]);
      return metric.colorScale && Number.isFinite(min) && Number.isFinite(max)
        ? [[`metric_${index + 1}`, { min, max }]]
        : [];
    }),
  );
}

export async function compiledSql(
  dashboard: DashboardDocument,
  widget: DashboardWidget,
  context?: Awaited<ReturnType<typeof loadQueryContext>>,
) {
  if (!compilesToQuery(widget.definition)) return null;
  const { dataSource, metadata } =
    context ?? (await loadQueryContext(widget.definition.dataSourceId, dashboard.workspaceId));
  return datasourceOperation(
    () =>
      connectorFor(dataSource).explainQuery(dataSource, {
        kind: 'widget',
        dashboard,
        definition: scopedDefinition(dashboard, widget.definition, widget.id),
        metadata,
        controlState: {},
        dateBucketTarget: dateBucketTarget(widget.layout.width),
      }).sql,
  );
}

export async function definitionHash(
  definition: WidgetDefinition,
  workspaceId: string,
  metadata?: Awaited<ReturnType<typeof loadQueryMetadata>>,
) {
  if (!('dataSourceId' in definition)) return hashJson(definition);
  return hashJson(
    widgetDependencyState(
      definition,
      metadata ?? (await loadQueryMetadata(definition.dataSourceId, workspaceId)),
    ),
  );
}

export function validateControlState(dashboard: DashboardDocument, input: ControlState) {
  const state = controlStateSchema.parse(input);
  if (
    dashboardControlWidgets(dashboard).some((widget) => widget.definition.type === 'dateControl') &&
    !state.dateRange
  )
    throw new ApiError(400, 'date_range_required', 'This dashboard requires a date range.');
  const controlIds = new Set(
    dashboardWidgets(dashboard)
      .filter((widget) => widget.definition.type === 'control')
      .map((widget) => widget.id),
  );
  for (const key of Object.keys(state.values ?? {}))
    if (!controlIds.has(key))
      throw new ApiError(400, 'unknown_control', `Unknown dashboard control ${key}.`);
  if (singleValueControlWithMultipleSelections(dashboard, state))
    throw new ApiError(400, 'multiple_values_not_allowed', 'This filter accepts only one value.');
  const visibleControls = dashboardControlWidgets(dashboard);
  const visibleIds = new Set(
    visibleControls
      .filter((widget) => widget.definition.type === 'control')
      .map((widget) => widget.id),
  );
  const hasHiddenDateControl = dashboard.pages.some(
    (page) =>
      page.hidden && page.widgets.some((widget) => widget.definition.type === 'dateControl'),
  );
  return {
    ...state,
    ...(hasHiddenDateControl ? { dateRange: undefined } : {}),
    values: Object.fromEntries(
      Object.entries(state.values ?? {}).filter(([id]) => visibleIds.has(id)),
    ),
  };
}

function widgetComparison(definition: WidgetDefinition) {
  if (!('comparison' in definition) || !definition.comparison) return undefined;
  return definition.comparison.mode === 'none' ? undefined : definition.comparison.mode;
}

function hasDateDimension(
  definition: WidgetDefinition,
  metadata: {
    fields: Array<{ id: string; semanticType: string }>;
    calculatedFields: Array<{ id: string; semanticType: string }>;
  },
) {
  const fieldId = definitionDimensions(definition)[0]?.fieldId;
  return [...metadata.fields, ...metadata.calculatedFields].some(
    (field) => field.id === fieldId && field.semanticType === 'date',
  );
}

function resolvedWidgetDateGranularity(
  definition: WidgetDefinition,
  metadata: {
    fields: Array<{ id: string; semanticType: string }>;
    calculatedFields: Array<{ id: string; semanticType: string }>;
  },
  range: { start: string; end: string },
  targetBuckets: number,
) {
  const dimension = definitionDimensions(definition)[0];
  if (!dimension) return undefined;
  const field = [...metadata.fields, ...metadata.calculatedFields].find(
    (candidate) => candidate.id === dimension.fieldId,
  );
  if (field?.semanticType !== 'date') return undefined;
  return resolveDateGranularity(
    dimension.dateGranularity ?? (definition.type === 'table' ? 'raw' : 'auto'),
    range,
    targetBuckets,
  );
}

async function resolveControls(
  dashboard: DashboardDocument,
  definition: WidgetDefinition,
  targetFields: Array<{ id: string; canonicalName: string; semanticType: string }>,
  state: ControlState,
) {
  if (!('dataSourceId' in definition)) return [];
  const fieldsBySource = new Map([[definition.dataSourceId, targetFields]]);
  const resolved: Array<{ fieldId: string; values: unknown[] }> = [];
  for (const [controlId, values] of Object.entries(state.values ?? {})) {
    const control = widgetById(dashboard, controlId);
    if (control.definition.type !== 'control') continue;
    const { dataSourceId, fieldId } = control.definition;
    let sourceFields = fieldsBySource.get(dataSourceId);
    if (!sourceFields) {
      const metadata = await loadQueryMetadata(dataSourceId, dashboard.workspaceId);
      sourceFields = [...metadata.fields, ...metadata.calculatedFields];
      fieldsBySource.set(dataSourceId, sourceFields);
    }
    const sourceField = sourceFields.find((field) => field.id === fieldId);
    if (!sourceField) continue;
    const target = targetFields.find(
      (field) =>
        field.canonicalName === sourceField.canonicalName &&
        compatibleSemanticTypes(field.semanticType, sourceField.semanticType),
    );
    if (target) resolved.push({ fieldId: target.id, values });
  }
  return resolved;
}

// Number fields are compared as numbers, so text such as "abc" or "1,5" would fail inside the
// datasource with messages like "Bad int64 value". This names the filter and the value instead.
// Typed values must be plain decimals, since ClickHouse integer columns reject forms like "1e3" or
// " 2". Numbers sent as JSON numbers, as agents do, are bound as numbers and pass as they are.
function assertNumericFilterValues(
  definition: WidgetDefinition,
  fields: Array<Pick<FieldRecord, 'id' | 'label' | 'semanticType'>>,
) {
  if (!('filter' in definition)) return;
  for (const [index, condition] of groups(definition.filter)
    .flatMap((g) => g.conditions)
    .entries()) {
    if (condition.operator === 'contains' || condition.operator === 'notContains') continue;
    const field = fields.find((item) => item.id === condition.fieldId);
    if (!field || formulaTypeForSemanticType(field.semanticType) !== 'number') continue;
    const invalid = filterConditionValues(condition).find((value) => !validNumber(value));
    if (invalid !== undefined)
      throw new ApiError(
        400,
        'invalid_filter_value',
        `Filter ${index + 1} (${field.label}) needs a number, not "${String(invalid)}".`,
      );
  }
}

function compatibleSemanticTypes(left: string, right: string) {
  return left === right || (left === 'text' && right === 'text');
}

/**
 * Text, date controls, and filter controls have no query of their own. Filter controls do name a
 * datasource, so a datasource check alone is not enough to keep them out of the compiler.
 */
function compilesToQuery(definition: WidgetDefinition) {
  return 'dataSourceId' in definition && 'dateRangeFieldId' in definition;
}

function definitionFieldIds(definition: WidgetDefinition) {
  const ids: string[] = [];
  if ('dateRangeFieldId' in definition) ids.push(definition.dateRangeFieldId);
  if ('fieldId' in definition) ids.push(definition.fieldId);
  if ('filter' in definition)
    ids.push(...groups(definition.filter).flatMap((g) => g.conditions.map((c) => c.fieldId)));
  if ('dimension' in definition) ids.push(definition.dimension.fieldId);
  if ('drillDimensions' in definition)
    ids.push(...(definition.drillDimensions?.map((dimension) => dimension.fieldId) ?? []));
  if ('dimensions' in definition)
    ids.push(...definition.dimensions.map((dimension) => dimension.fieldId));
  if ('pivotDimension' in definition && definition.pivotDimension)
    ids.push(definition.pivotDimension.fieldId);
  if ('breakdownDimension' in definition && definition.breakdownDimension)
    ids.push(definition.breakdownDimension.fieldId);
  const metrics =
    'metric' in definition
      ? [definition.metric]
      : 'metrics' in definition
        ? definition.metrics
        : [];
  ids.push(
    ...metrics.flatMap((metric) => (metric.source.kind === 'field' ? [metric.source.fieldId] : [])),
  );
  return ids;
}

function definitionDimensions(definition: WidgetDefinition) {
  if (definition.type === 'line')
    return [definition.dimension, ...(definition.drillDimensions ?? [])];
  if (definition.type === 'combo') return [definition.dimension];
  if (definition.type === 'bar' || definition.type === 'pie')
    return [
      definition.dimension,
      ...(definition.breakdownDimension ? [definition.breakdownDimension] : []),
      ...(definition.drillDimensions ?? []),
    ];
  return definition.type === 'table'
    ? [...definition.dimensions, ...(definition.pivotDimension ? [definition.pivotDimension] : [])]
    : [];
}

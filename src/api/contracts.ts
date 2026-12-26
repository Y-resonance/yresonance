import { catalogueSettingsSchema, definitionsSchema } from '#/domain/metric-catalogue';
import { z } from 'zod';
import {
  aggregationSchema,
  namedFilterSchema,
  filterIdsSchema,
  formulaDialectSchema,
  bigqueryDatasetIdSchema,
  bigqueryProjectIdSchema,
  controlStateSchema,
  dashboardThemeSchema,
  dataSourceLocationSchema,
  datasourceCachePolicySchema,
  dateRangeSchema,
  drillPathSchema,
  fieldRoleSchema,
  sortSchema,
  gridPlacementSchema,
  semanticTypeSchema,
  currencySchema,
  timezoneSchema,
  widgetDefinitionSchema,
} from '#/domain/schema';
import {
  datasourceUploadEventSchema,
  prepareDatasourceUploadSchema,
} from '#/domain/datasource-upload';

const dashboardRef = { dashboardId: z.string().min(1), shareToken: z.string().min(1).optional() };

const libraryMetricInputSchema = z.object({
  name: z.string().trim().min(1),
  canonicalName: z.string().trim().min(1).optional(),
  formulaDialect: formulaDialectSchema,
  expression: z.string().min(1),
  semanticType: semanticTypeSchema,
  description: z.string().optional(),
});

// Later widgets on a page paint on top. `front` and `back` move the widget to either end.
const widgetStackingSchema = z.enum(['front', 'back']);

export const registerDatasourceSchema = z.object({
  action: z.literal('registerDatasource'),
  previewOnly: z.boolean().optional(),
  definitions: definitionsSchema.optional(),
  cachePolicy: datasourceCachePolicySchema.optional(),
  backend: z.enum(['duckdb', 'clickhouse', 'bigquery']).optional(),
  provider: z.string().min(1).optional(),
  connection: z.record(z.string(), z.string()).optional(),
  name: z.string().trim().min(1),
  location: dataSourceLocationSchema,
  cleanupToken: z.string().min(1).optional(),
});

export const apiRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('bootstrap') }),
  z.object({ action: z.literal('listDashboards') }),
  z.object({
    action: z.literal('getDashboard'),
    ...dashboardRef,
    includeSharing: z.boolean().optional(),
  }),
  z.object({ action: z.literal('getSharedDashboard'), shareToken: z.string().min(1) }),
  z.object({
    action: z.literal('createDashboard'),
    name: z.string().trim().min(1),
    dataSourceIds: z.array(z.string()).max(100).default([]),
    timezone: timezoneSchema.default('Europe/Berlin'),
    defaultDateRange: dateRangeSchema.optional(),
  }),
  z.object({
    action: z.literal('updateDashboard'),
    saveFilter: namedFilterSchema.extend({ revision: z.string().min(1).optional() }).optional(),
    deleteFilterId: z.string().min(1).optional(),
    dashboardId: z.string().min(1),
    name: z.string().trim().min(1).optional(),
    timezone: timezoneSchema.optional(),
    defaultDateRange: dateRangeSchema.optional(),
    // Replaces the whole stored theme, like updateWidget replaces a definition. {} clears it.
    theme: dashboardThemeSchema.optional(),
  }),
  z.object({ action: z.literal('deleteDashboard'), dashboardId: z.string().min(1) }),
  z.object({
    action: z.literal('setDashboardFavorite'),
    dashboardId: z.string().min(1),
    favorite: z.boolean(),
  }),
  z.object({
    action: z.literal('addPage'),
    parentId: z.string().min(1).optional(),
    hidden: z.boolean().default(false),
    dashboardId: z.string().min(1),
    name: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('updatePage'),
    parentId: z.string().min(1).nullable().optional(),
    baseFilterIds: filterIdsSchema,
    filterIds: filterIdsSchema,
    hidden: z.boolean().optional(),
    dashboardId: z.string().min(1),
    pageId: z.string().min(1),
    name: z.string().trim().min(1).optional(),
    position: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal('removePage'),
    dashboardId: z.string().min(1),
    pageId: z.string().min(1),
    confirm: z.boolean().default(false),
  }),
  z.object({ action: z.literal('trackPageView'), ...dashboardRef, pageId: z.string().min(1) }),
  z.object({
    action: z.literal('duplicateDashboard'),
    dashboardId: z.string().min(1),
    name: z.string().trim().min(1),
    // { [sourceDataSourceId]: targetDataSourceId }. Unmapped datasources stay as they are.
    dataSourceMapping: z.record(z.string().min(1), z.string().min(1)).optional(),
  }),
  z.object({
    action: z.literal('addWidget'),
    pageId: z.string().min(1),
    dashboardId: z.string().min(1),
    definition: widgetDefinitionSchema,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  z.object({
    action: z.literal('updateWidget'),
    baseRevision: z.string().min(1),
    dashboardId: z.string().min(1),
    widgetId: z.string().min(1),
    definition: widgetDefinitionSchema,
    libraryMetric: libraryMetricInputSchema.optional(),
  }),
  z.object({
    action: z.literal('removeWidget'),
    dashboardId: z.string().min(1),
    widgetId: z.string().min(1),
  }),
  z.object({
    action: z.literal('moveWidget'),
    pageId: z.string().min(1).optional(),
    dashboardId: z.string().min(1),
    widgetId: z.string().min(1),
    placement: gridPlacementSchema,
    stacking: widgetStackingSchema.optional(),
  }),
  z.object({
    action: z.literal('updateLayout'),
    pageId: z.string().min(1),
    dashboardId: z.string().min(1),
    canvasRows: z.number().int().min(10),
    placements: z
      .array(
        z.object({
          widgetId: z.string().min(1),
          placement: gridPlacementSchema,
          stacking: widgetStackingSchema.optional(),
        }),
      )
      .max(1_000),
  }),
  z.object({
    action: z.literal('copyWidget'),
    pageId: z.string().min(1),
    dashboardId: z.string().min(1),
    fromDashboardId: z.string().min(1),
    widgetId: z.string().min(1),
    targetDataSourceId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('previewWidget'),
    widgetId: z.string().optional(),
    pageId: z.string().optional(),
    dashboardId: z.string().min(1),
    definition: widgetDefinitionSchema,
    width: z.number().int().positive(),
    controlState: controlStateSchema.optional(),
    drillPath: drillPathSchema.optional(),
  }),
  z.object({
    action: z.literal('exportExcel'),
    ...dashboardRef,
    updatedAt: z.string().min(1),
    widgetId: z.string().min(1).optional(),
    controlState: controlStateSchema,
    sorts: z.record(z.string(), sortSchema).optional(),
    drillPaths: z.record(z.string(), drillPathSchema).optional(),
  }),
  z.object({
    action: z.literal('queryWidget'),
    ...dashboardRef,
    widgetId: z.string().min(1),
    controlState: controlStateSchema.optional(),
    drillPath: drillPathSchema.optional(),
    // A viewer's table sort in place of the saved one, for this query only. It may only name a
    // dimension or metric the table already shows.
    sort: sortSchema.optional(),
    page: z.number().int().nonnegative().optional(),
    refresh: z.boolean().optional(),
  }),
  z.object({ action: z.literal('explainWidget'), ...dashboardRef, widgetId: z.string().min(1) }),
  z.object({
    action: z.literal('suggestFilterValues'),
    dashboardId: z.string().min(1),
    dataSourceId: z.string().min(1),
    fieldId: z.string().min(1),
    search: z.string().optional(),
  }),
  z.object({
    action: z.literal('getControlOptions'),
    ...dashboardRef,
    controlId: z.string().min(1),
    search: z.string().optional(),
  }),
  z.object({
    action: z.literal('getDataAvailability'),
    ...dashboardRef,
    pageId: z.string().min(1).optional(),
    refresh: z.boolean().optional(),
  }),
  // The builder's heartbeat. The tab's session comes from the X-YRESONANCE-SESSION header, like
  // for every write: it decides whose lock, presence and undo stack a request belongs to.
  z.object({
    action: z.literal('syncPresence'),
    dashboardId: z.string().min(1),
    claims: z.array(z.string().min(1)).max(1_000).default([]),
    leave: z.boolean().optional(),
  }),
  z.object({ action: z.literal('listVersions'), dashboardId: z.string().min(1) }),
  z.object({
    action: z.literal('getVersion'),
    dashboardId: z.string().min(1),
    versionId: z.string().min(1),
  }),
  z.object({
    action: z.literal('restoreVersion'),
    dashboardId: z.string().min(1),
    versionId: z.string().min(1),
  }),
  z.object({ action: z.literal('undo'), dashboardId: z.string().min(1) }),
  z.object({ action: z.literal('redo'), dashboardId: z.string().min(1) }),
  z.object({ action: z.literal('listAssets'), dashboardId: z.string().min(1) }),
  z.object({ action: z.literal('listDataSources') }),
  z.object({ action: z.literal('listDatasourceProviders') }),
  z.object({
    action: z.literal('browseDatasource'),
    provider: z.literal('bigquery'),
    connectionId: z.string().min(1),
    project: bigqueryProjectIdSchema.optional(),
    dataset: bigqueryDatasetIdSchema.optional(),
    cursor: z.string().max(4096).optional(),
  }),
  z.object({ action: z.literal('listMetricCatalogues') }),
  z.object({ action: z.literal('saveMetricCatalogues'), settings: catalogueSettingsSchema }),
  z.object({
    action: z.literal('applyMetricCatalogue'),
    dataSourceId: z.string().min(1),
    definitions: definitionsSchema,
    overwrite: z.boolean().optional(),
    previewOnly: z.boolean().optional(),
  }),
  z.object({ action: z.literal('listLibraryMetrics') }),
  z.object({
    action: z.literal('describeDatasource'),
    dataSourceId: z.string().min(1),
    dashboardId: z.string().min(1).optional(),
    shareToken: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('listR2Objects'),
    prefix: z.string().optional(),
    cursor: z.string().optional(),
  }),
  prepareDatasourceUploadSchema.extend({ action: z.literal('prepareDatasourceUpload') }),
  z.object({
    action: z.literal('removeDatasourceUpload'),
    key: z.string().min(1),
    cleanupToken: z.string().min(1),
  }),
  datasourceUploadEventSchema.extend({ action: z.literal('trackDatasourceUpload') }),
  registerDatasourceSchema,
  z.object({
    action: z.literal('listDatasourceConnections'),
    provider: z.string().min(1),
    dataSourceId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('beginDatasourceConnection'),
    provider: z.string().min(1),
    replace: z.boolean().optional(),
    connectionId: z.string().min(1).optional(),
    dataSourceId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('disconnectDatasourceConnection'),
    connectionId: z.string().min(1),
  }),
  z.object({
    action: z.literal('updateDatasource'),
    dataSourceId: z.string().min(1),
    name: z.string().trim().min(1).optional(),
    cachePolicy: datasourceCachePolicySchema.optional(),
  }),
  z.object({
    action: z.literal('updateFieldMetadata'),
    dataSourceId: z.string().min(1),
    dashboardId: z.string().min(1).optional(),
    columnName: z.string().min(1),
    patch: z.object({
      canonicalName: z.string().min(1).optional(),
      label: z.string().min(1).optional(),
      role: fieldRoleSchema.optional(),
      semanticType: semanticTypeSchema.optional(),
      currency: currencySchema.optional(),
      defaultAggregation: aggregationSchema.nullable().optional(),
      description: z.string().nullable().optional(),
      hidden: z.boolean().optional(),
      castTo: z.string().nullable().optional(),
    }),
  }),
  z.object({
    action: z.literal('validateCalculatedField'),
    dashboardId: z.string().min(1).optional(),
    dataSourceId: z.string().min(1),
    id: z.string().optional(),
    name: z.string().trim().min(1),
    canonicalName: z.string().trim().min(1).optional(),
    formulaDialect: formulaDialectSchema,
    expression: z.string(),
    semanticType: semanticTypeSchema.optional(),
  }),
  z.object({
    action: z.literal('previewCalculatedFieldValues'),
    dashboardId: z.string().min(1).optional(),
    dataSourceId: z.string().min(1),
    id: z.string().optional(),
    name: z.string().trim().min(1),
    canonicalName: z.string().trim().min(1).optional(),
    formulaDialect: formulaDialectSchema,
    expression: z.string().min(1),
    semanticType: semanticTypeSchema,
  }),
  z.object({
    action: z.literal('upsertCalculatedField'),
    dashboardId: z.string().min(1).optional(),
    dataSourceId: z.string().min(1),
    id: z.string().optional(),
    name: z.string().trim().min(1),
    canonicalName: z.string().trim().min(1).optional(),
    formulaDialect: formulaDialectSchema,
    expression: z.string().min(1),
    role: fieldRoleSchema,
    semanticType: semanticTypeSchema,
    defaultAggregation: aggregationSchema.nullable().optional(),
    description: z.string().optional(),
  }),
  z.object({
    action: z.literal('validateMetricExpression'),
    dashboardId: z.string().min(1).optional(),
    dataSourceId: z.string().min(1),
    formulaDialect: formulaDialectSchema,
    expression: z.string(),
  }),
  z.object({
    action: z.literal('upsertLibraryMetric'),
    dataSourceId: z.string().min(1),
    dashboardId: z.string().min(1).optional(),
    id: z.string().optional(),
    ...libraryMetricInputSchema.shape,
  }),
  z.object({
    action: z.literal('shareDashboard'),
    dashboardId: z.string().min(1),
    operation: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('createLink') }),
      z.object({ kind: z.literal('revokeLink'), token: z.string().min(1) }),
      z.object({
        kind: z.literal('grant'),
        userEmail: z.email(),
        role: z.enum(['editor', 'viewer']),
      }),
      z.object({
        kind: z.literal('revoke'),
        userEmail: z.email().optional(),
        userId: z.string().min(1).optional(),
      }),
    ]),
  }),
]);

export type ApiRequest = z.infer<typeof apiRequestSchema>;

export type ApiResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; issues?: unknown } };

export const apiResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string(), issues: z.unknown().optional() }),
  }),
]);

export interface DatasourceCatalogPage {
  entries: Array<{ id: string; label: string; location?: string; type?: string }>;
  cursor?: string;
}

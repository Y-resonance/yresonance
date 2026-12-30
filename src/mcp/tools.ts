import { z } from 'zod';
import { fileDataSourceLocationSchema, clickhouseLocationSchema } from '#/domain/schema';
import { pageTools, inputSchemaFor, toolSchema } from '#/webmcp/catalog';
import { apiRequestSchema, registerDatasourceSchema, type ApiRequest } from '#/api/contracts';
import { ApiError } from '#/server/errors';

// A new page tool needs write access until explicitly approved for read-only tokens.
const readActions = new Set<ApiRequest['action']>([
  'describeDatasource',
  'explainWidget',
  'getControlOptions',
  'suggestFilterValues',
  'getDashboard',
  'getDataAvailability',
  'getVersion',
  'listAssets',
  'listDashboards',
  'listDataSources',
  'listDatasourceProviders',
  'listMetricCatalogues',
  'listLibraryMetrics',
  'listR2Objects',
  'listVersions',
  'previewWidget',
  'queryWidget',
  'validateCalculatedField',
  'validateMetricExpression',
]);
const excluded = new Set([
  'undo',
  'redo',
  'beginDatasourceConnection',
  'disconnectDatasourceConnection',
  'listDatasourceConnections',
  'browseDatasource',
]);
const options = {
  canCreate: true,
  canEdit: true,
  isAdmin: true,
  isEditor: true,
  canManageDataSources: true,
};
// Take both page contexts, but never carry their fixed arguments into remote calls.
const specs = new Map<string, ReturnType<typeof pageTools>[number]>(
  [...pageTools(options), ...pageTools({ ...options, dashboardId: 'explicit' })]
    .filter((spec) => !excluded.has(spec.action))
    .map((spec) => [spec.action, spec]),
);

function danger(action: ApiRequest['action'], readOnly: boolean) {
  if (readOnly) return 'none';
  switch (action) {
    case 'createDashboard':
    case 'duplicateDashboard':
    case 'addWidget':
    case 'copyWidget':
    case 'addPage':
    case 'setDashboardFavorite':
      return 'low';
    case 'updateWidget':
    case 'moveWidget':
    case 'updateLayout':
    case 'updateDashboard':
    case 'updatePage':
      return 'medium';
    case 'deleteDashboard':
    case 'shareDashboard':
      return 'critical';
    default:
      return 'high';
  }
}

const registration = registerDatasourceSchema.extend({
  backend: registerDatasourceSchema.shape.backend.unwrap().exclude(['bigquery']).optional(),
  location: z.union([fileDataSourceLocationSchema, clickhouseLocationSchema]),
});

function descriptors() {
  return [...specs.values()].map(({ action: name, description, readOnly }) => {
    const level = danger(name, readOnly);
    return {
      name,
      description,
      inputSchema:
        name === 'registerDatasource'
          ? toolSchema(registration)
          : inputSchemaFor(name, { shareToken: true }),
      annotations: {
        readOnlyHint: readOnly,
        destructiveHint: ['medium', 'high', 'critical'].includes(level),
        idempotentHint: readOnly || name === 'setDashboardFavorite',
        openWorldHint: [
          'queryWidget',
          'previewWidget',
          'getControlOptions',
          'suggestFilterValues',
          'getDataAvailability',
          'describeDatasource',
          'registerDatasource',
          'validateMetricExpression',
          'validateCalculatedField',
          'upsertCalculatedField',
          'upsertLibraryMetric',
          'shareDashboard',
        ].includes(name),
      },
      _meta: { 'com.yresonance/danger-level': level },
    };
  });
}
let catalog: ReturnType<typeof descriptors> | undefined;
export function listTools(write: boolean) {
  catalog ??= descriptors();
  return catalog.filter((tool) => write || readActions.has(tool.name));
}

export function toolRequest(name: string, args: Record<string, unknown>, write: boolean) {
  const spec = specs.get(name);
  if (!spec) throw new ApiError(400, 'unknown_tool', 'Unknown tool.');
  if (!readActions.has(spec.action) && !write)
    throw new ApiError(403, 'insufficient_scope', 'Read/write access required.');
  const request = apiRequestSchema.parse({ ...args, action: spec.action, shareToken: undefined });
  if (
    request.action === 'registerDatasource' &&
    (request.provider === 'bigquery' ||
      request.backend === 'bigquery' ||
      request.location.kind === 'bigquery')
  )
    throw new ApiError(403, 'unsupported_provider', 'Connect BigQuery in the app.');
  return request;
}

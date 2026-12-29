import { z } from 'zod';
import { MAX_DATASOURCE_FILE_BYTES } from '#/domain/datasource-upload';
import { apiRequestSchema } from '#/api/contracts';
import { definitionSchema } from './definition';
import { isRead, routes, type Operation } from './operations';

const example = {
  version: 1,
  name: 'Weekly report',
  pages: [{ id: 'overview', name: 'Overview', widgets: [] }],
};
const receipt = {
  id: 'dash_123',
  revision: '2026-01-01T12:00:00.000Z',
  url: 'https://reports.example.org/dashboards/dash_123',
};
const json = (schema: unknown, example?: unknown) => ({ 'application/json': { schema, example } });
const binary = { type: 'string', format: 'binary' };
const string = { type: 'string' };
const ref = {
  type: 'object',
  properties: { id: string, revision: string, url: string },
  required: ['id', 'revision', 'url'],
};

const object = (properties: Record<string, unknown>) => ({ type: 'object', properties });
const array = (items: unknown) => ({ type: 'array', items });
const bool = { type: 'boolean' };
const nullableText = { type: ['string', 'null'] };
const named = { id: string, name: string };
const field = object({
  id: string,
  columnName: string,
  canonicalName: string,
  semanticType: string,
  role: string,
});
const source = {
  ...named,
  connectorType: string,
  version: string,
  location: object({ kind: string }),
};
const asset = object({
  ...named,
  contentType: string,
  width: { type: 'integer' },
  height: { type: 'integer' },
});
const version = object({
  id: string,
  createdAt: string,
  updatedAt: string,
  createdBy: nullableText,
});
const calculatedField = object({
  id: string,
  label: string,
  canonicalName: string,
  expression: string,
  role: string,
  semanticType: string,
});
const metric = object({ ...named, expression: string, semanticType: string });
const values = object({ values: array({}) });
const query = object({
  page: { type: 'integer' },
  hasMore: bool,
  rows: array({ type: 'object' }),
  columns: array(object({ key: string })),
  controlState: { type: 'object' },
});
const validation = object({ valid: bool, error: object({ message: string }) });
const definitionRef = { $ref: '#/components/schemas/DashboardDefinition' };
const dashboard = {
  allOf: [
    ref,
    object({
      definition: { $ref: '#/components/schemas/VisibleDefinition' },
      role: string,
      dataSources: array(object(named)),
      assets: array(asset),
      controlState: { type: 'object' },
      sharing: { type: 'object' },
    }),
  ],
};
const responses = {
  listDashboards: object({
    items: array(
      object({
        ...ref.properties,
        name: string,
        favorite: bool,
        widgetCount: { type: 'integer' },
        dataSourceIds: array(string),
      }),
    ),
    nextCursor: nullableText,
  }),
  createDashboard: ref,
  duplicateDashboard: ref,
  replaceDashboard: ref,
  getDashboard: dashboard,
  validateDashboard: object({ valid: { const: true } }),
  deleteDashboard: object({ id: string, deleted: bool }),
  setDashboardFavorite: object({ dashboardId: string, favorite: bool }),
  updateDashboard: dashboard,
  addPage: dashboard,
  removePage: dashboard,
  updatePage: dashboard,
  addWidget: dashboard,
  copyWidget: dashboard,
  updateWidget: dashboard,
  moveWidget: dashboard,
  removeWidget: dashboard,
  updateLayout: dashboard,
  restoreVersion: dashboard,
  listVersions: object({ versions: array(version) }),
  getVersion: object({ version, definition: definitionRef }),
  uploadAsset: asset,
  listAssets: object({ assets: array(asset), uploadLimitBytes: { type: 'integer' } }),
  getAsset: binary,
  uploadData: binary,
  exportExcel: binary,
  queryWidget: query,
  previewWidget: query,
  explainWidget: object({ sql: nullableText, definitions: array({}) }),
  getControlOptions: values,
  suggestFilterValues: values,
  getDataAvailability: object({ through: nullableText }),
  listDataSources: array(object(source)),
  describeDatasource: object({
    ...source,
    fields: array(field),
    calculatedFields: array(calculatedField),
    libraryMetrics: array(metric),
  }),
  listDatasourceProviders: array(object({ id: string })),
  browseDatasource: object({
    entries: array(object({ id: string, label: string })),
    cursor: string,
  }),
  listR2Objects: object({
    objects: array(object({ key: string, size: { type: 'integer' } })),
    truncated: bool,
    cursor: string,
  }),
  prepareDatasourceUpload: object({ key: string, uploadUrl: string, cleanupToken: string }),
  removeDatasourceUpload: object({ removed: bool }),
  registerDatasource: object({ ...source, fields: array(field) }),
  updateDatasource: object(source),
  updateFieldMetadata: field,
  listDatasourceConnections: object({
    connections: array(object({ id: string, status: string })),
    configured: bool,
  }),
  disconnectDatasourceConnection: object({ id: string, status: string }),
  validateCalculatedField: validation,
  validateMetricExpression: validation,
  previewCalculatedFieldValues: values,
  upsertCalculatedField: calculatedField,
  upsertLibraryMetric: metric,
  listLibraryMetrics: array(metric),
  shareDashboard: object({
    token: string,
    url: string,
    links: array(object({ token: string, url: string })),
    grants: array(object({ role: string, clerkUserId: string })),
  }),
} satisfies Record<Operation, unknown>;

export function openApi(imageLimitBytes: number) {
  const paths: Record<string, Record<string, unknown>> = {
    '/': {
      get: {
        operationId: 'discover',
        security: [],
        responses: {
          200: {
            description: 'Instance settings at GET /v1',
            content: json(
              object({
                resource: string,
                issuer: string,
                oauth: bool,
                personalTokens: bool,
                read: array(string),
                edit: array(string),
                maxJsonBytes: { type: 'integer' },
                openapi: string,
              }),
            ),
          },
        },
      },
    },
  };
  const schemas: Record<string, unknown> = {};
  function schema(name: string, model: z.ZodObject, remove: string[] = []) {
    const spec = z.toJSONSchema(model, { io: 'input', unrepresentable: 'any', reused: 'ref' });
    delete spec.$schema;
    for (const field of remove) if (spec.properties) delete spec.properties[field];
    if (spec.required) spec.required = spec.required.filter((field) => !remove.includes(field));
    schemas[name] = JSON.parse(
      JSON.stringify(spec).replaceAll('#/$defs/', '#/components/schemas/' + name + '/$defs/'),
    );
    return { $ref: '#/components/schemas/' + name };
  }
  const definition = schema('DashboardDefinition', definitionSchema);
  // A viewer may have no visible pages when every page is a draft.
  schema(
    'VisibleDefinition',
    definitionSchema.extend({ pages: z.array(definitionSchema.shape.pages.unwrap().element) }),
  );
  for (const [method, path, operationId] of routes) {
    const option = apiRequestSchema.options.find((item) => item.shape.action.value === operationId);
    const full = ['validateDashboard', 'createDashboard', 'replaceDashboard'].includes(operationId);
    const retry = ['createDashboard', 'replaceDashboard', 'duplicateDashboard'].includes(
      operationId,
    );
    const upload = ['uploadAsset', 'uploadData'].includes(operationId);
    const download =
      operationId === 'exportExcel'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : operationId === 'getAsset'
          ? 'image/*'
          : null;
    const parameters: unknown[] = Array.from(path.matchAll(/\{(\w+)\}/g), ([, name]) => ({
      name,
      in: 'path',
      required: true,
      schema: string,
      ...(operationId === 'replaceDashboard'
        ? {
            description:
              'For creation, choose a workspace ID of 1–128 ASCII letters, digits, hyphens or underscores starting with a letter or digit. The dash_ prefix is reserved.',
          }
        : {}),
    }));
    if (upload)
      parameters.push({
        name: 'Content-Length',
        in: 'header',
        required: true,
        description: 'Exact size of the upload in bytes.',
        schema: {
          type: 'integer',
          minimum: 1,
          maximum: operationId === 'uploadAsset' ? imageLimitBytes : MAX_DATASOURCE_FILE_BYTES,
        },
      });
    if (retry)
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: false,
        description: 'Reuse the same key for retries of one request.',
        schema: { type: 'string', minLength: 1, maxLength: 200 },
      });
    if (operationId === 'listDashboards')
      parameters.push(
        {
          name: 'limit',
          in: 'query',
          schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
        },
        { name: 'cursor', in: 'query', schema: string },
      );
    if (
      !isRead(operationId) &&
      (path.includes('{id}') || (option && 'dashboardId' in option.shape)) &&
      operationId !== 'uploadAsset'
    )
      parameters.push({
        name: 'If-Match',
        in: 'header',
        required: false,
        schema: string,
        description:
          operationId === 'replaceDashboard'
            ? 'Omit to create. Required to replace an existing dashboard. Send the quoted ETag from GET.'
            : 'Quoted revision from GET',
      });
    const body = full
      ? json(definition, example)
      : upload
        ? { 'application/octet-stream': { schema: binary } }
        : option && method === 'POST'
          ? json(
              schema(operationId, option, [
                'action',
                'shareToken',
                ...(operationId === 'duplicateDashboard' ? ['dashboardId'] : []),
              ]),
            )
          : undefined;
    const data = responses[operationId];
    const success = download
      ? { [download]: { schema: binary } }
      : json(
          { type: 'object', required: ['data'], properties: { data } },
          retry ? { data: receipt } : undefined,
        );
    const entry = (paths[path] ??= {});
    entry[method.toLowerCase()] = {
      operationId,
      summary: operationId,
      description: isRead(operationId) ? 'Read access' : 'Edit access',
      parameters,
      requestBody: body ? { required: true, content: body } : undefined,
      responses: {
        ...(operationId === 'replaceDashboard'
          ? { 201: { description: 'Created', content: success } }
          : {}),
        [operationId === 'uploadData' ? '201' : '200']: {
          description: 'Success',
          content: operationId === 'uploadData' ? undefined : success,
        },
        default: {
          description:
            (operationId === 'uploadAsset' ? '411 length required, ' : '') +
            '400 validation, 401 authentication, 403 permission, 404 missing, 409 conflict, 413 too large, 423 locked, 428 revision required',
          content: json(
            {
              type: 'object',
              properties: {
                error: {
                  type: 'object',
                  properties: {
                    code: string,
                    message: string,
                    issues: { type: 'array', items: {} },
                  },
                },
              },
            },
            {
              error: {
                code: 'invalid_request',
                message: 'Invalid fields.',
                issues: [{ path: 'name', message: 'Required' }],
              },
            },
          ),
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'yresonance REST API', version: '1.0.0' },
    servers: [{ url: '/v1' }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } }, schemas },
    paths,
  };
}

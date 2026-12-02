import type { ApiRequest } from '#/api/contracts';
import { datasourceProviders } from '#/data/providers/catalog';
import type { DatasourceProvider } from '#/data/providers/contract';
import { duckdbFileConnector } from '#/data/connectors/duckdb-file.server';
import { clickhouseBackend } from '#/data/connectors/clickhouse.server';
import { s3DuckdbBackend } from '#/data/connectors/duckdb-s3.server';
import { externalClickhouseBackend } from '#/data/connectors/clickhouse-external.server';
import { s3ConnectionSchema, clickhouseConnectionSchema } from '#/data/providers/config';
import { isWorkspaceR2Key } from '#/domain/tenancy';
import {
  isManagedDatasourceUpload,
  datasourcePrefixOverlapsManagedUploads,
} from '#/domain/datasource-upload';
import { ApiError } from '#/server/errors';
import type { AnalyticsDataBackend } from '#/data/analytics-data-backend';
import { bigqueryBackend } from '#/data/connectors/bigquery.server';
import { authorizationReferenceSchema } from '#/data/google-oauth.server';

function managedSource(
  request: Extract<ApiRequest, { action: 'registerDatasource' }>,
  prefix: string,
  requiresUpload: boolean,
) {
  if (request.connection)
    throw new ApiError(400, 'invalid_connection', 'Managed providers do not accept credentials.');
  const location = request.location;
  // Retain authorized tables from the original API. New managed setup offers uploads only.
  if (location.kind === 'bigquery')
    throw new ApiError(
      400,
      'invalid_datasource_location',
      'Choose a file or ClickHouse table for this provider.',
    );
  if (location.kind === 'clickhouse') {
    if (!requiresUpload || location.ownership !== 'external' || request.cleanupToken)
      throw new ApiError(
        400,
        'invalid_datasource_location',
        'Register an external table or upload a file for managed ClickHouse data.',
      );
    return undefined;
  }
  if (!isWorkspaceR2Key(prefix, location.key))
    throw new ApiError(400, 'invalid_r2_prefix', `Datasource keys must start with ${prefix}.`);
  if (location.kind === 'prefix' && datasourcePrefixOverlapsManagedUploads(prefix, location.key))
    throw new ApiError(
      400,
      'managed_upload_prefix_not_allowed',
      'Prefixes cannot include yresonance-managed uploads.',
    );
  const uploadKey =
    location.kind === 'object' && isManagedDatasourceUpload(prefix, location.key)
      ? location.key
      : undefined;
  if (uploadKey && !uploadKey.toLowerCase().endsWith(`.${location.format}`))
    throw new ApiError(
      400,
      'invalid_upload_format',
      `Managed ${location.format} uploads need a .${location.format} key.`,
    );
  if (requiresUpload && !uploadKey)
    throw new ApiError(
      400,
      'managed_upload_required',
      'Upload a file or register an authorized external table for ClickHouse.',
    );
  return uploadKey;
}

function provider(
  id: string,
  backend: AnalyticsDataBackend,
  setup: (
    request: Parameters<DatasourceProvider['prepare']>[0],
    context: Parameters<DatasourceProvider['prepare']>[1],
  ) => Pick<ReturnType<DatasourceProvider['prepare']>, 'connection' | 'managedUploadKey'> & {
    backend?: AnalyticsDataBackend;
  },
): DatasourceProvider {
  const definition = datasourceProviders.find((candidate) => candidate.id === id);
  if (!definition) throw new Error(`Missing provider definition: ${id}`);
  return {
    definition,
    backend,
    prepare(request, context) {
      if (request.backend && request.backend !== definition.engine)
        throw new ApiError(
          400,
          'invalid_datasource_provider',
          'The provider and backend do not match.',
        );
      const prepared = setup(request, context);
      return {
        ...prepared,
        backend: prepared.backend ?? backend,
        source: {
          id: `ds_${crypto.randomUUID()}`,
          workspaceId: context.workspaceId,
          name: request.name,
          connectorType: id,
          location: request.location,
          cachePolicy: request.cachePolicy,
        },
      };
    },
  };
}

function externalSource(request: Parameters<DatasourceProvider['prepare']>[0]) {
  if (request.cleanupToken)
    throw new ApiError(
      400,
      'invalid_connection',
      'Bring your own providers do not import managed uploads.',
    );
}

// Provider-specific setup lives here; registration and dashboard callers use only the interfaces.
// Each export is one provider for the `datasources` config slot, e.g. `datasources: [bigquery()]`.

/** Managed DuckDB over files uploaded to yresonance storage. */
export function duckdbFile(): DatasourceProvider {
  return provider('duckdb-file', duckdbFileConnector, (request, context) => ({
    managedUploadKey: managedSource(request, context.workspacePrefix, false),
  }));
}

/** Managed ClickHouse with tables imported from uploads. */
export function clickhouse(): DatasourceProvider {
  return provider('clickhouse', clickhouseBackend, (request, context) => ({
    managedUploadKey: managedSource(request, context.workspacePrefix, true),
  }));
}

/** DuckDB over CSV or Parquet files in the customer's own S3 bucket. */
export function duckdbS3(): DatasourceProvider {
  return provider('duckdb-s3', s3DuckdbBackend(), (request) => {
    externalSource(request);
    if (request.location.kind !== 'object' && request.location.kind !== 'prefix')
      throw new ApiError(400, 'invalid_datasource_location', 'Choose an S3 file or prefix.');
    if (request.location.key.split('/').some((segment) => segment === '.' || segment === '..'))
      throw new ApiError(
        400,
        'invalid_datasource_location',
        'Object keys cannot contain dot path segments.',
      );
    const connection = s3ConnectionSchema.parse(request.connection);
    return { connection, backend: s3DuckdbBackend(async () => connection) };
  });
}

/** The customer's own ClickHouse server over HTTPS. */
export function clickhouseExternal(): DatasourceProvider {
  return provider('clickhouse-external', externalClickhouseBackend(), (request) => {
    externalSource(request);
    if (request.location.kind !== 'clickhouse' || request.location.ownership !== 'external')
      throw new ApiError(
        400,
        'invalid_datasource_location',
        'Choose an external ClickHouse table.',
      );
    const connection = clickhouseConnectionSchema.parse(request.connection);
    return { connection, backend: externalClickhouseBackend(async () => connection) };
  });
}

/** A BigQuery table or view, queried through the editor's Google account. Needs no query engine. */
export function bigquery(): DatasourceProvider {
  return provider('bigquery', bigqueryBackend(), (request) => {
    externalSource(request);
    if (request.location.kind !== 'bigquery')
      throw new ApiError(400, 'invalid_datasource_location', 'Choose a BigQuery table or view.');
    const connection = authorizationReferenceSchema.parse(request.connection);
    return { connection, backend: bigqueryBackend(async () => connection) };
  });
}

/** Every shipped provider, in the order the creation screen lists them. */
export function currentDatasources(): readonly DatasourceProvider[] {
  return [duckdbFile(), clickhouse(), duckdbS3(), clickhouseExternal(), bigquery()];
}

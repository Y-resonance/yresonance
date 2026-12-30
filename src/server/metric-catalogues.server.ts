import { formulaIdentifiers, formulaTypeForSemanticType } from '#/query/formula';
import { and, eq, sql } from 'drizzle-orm';
import { fields, libraryMetrics, metricCatalogues } from '#/db/schema';
import type { ApiRequest } from '#/api/contracts';
import { slug, type CatalogueSettings, type Definitions } from '#/domain/metric-catalogue';
import type { DatasourceQueryMetadata, DatasourceConnector } from '#/data/connectors/contract';
import { DatasourceError } from '#/data/connectors/contract';
import { datasourceDialect } from '#/query/dialect';
import type { DataSourceRecord } from '#/query/types';
import { database } from './database.server';
import { requireSession } from './auth.server';
import { loadQueryContext } from './records.server';
import { connectorFor, datasourceOperation } from './datasource-operations.server';
import { ApiError } from './errors';

export async function listMetricCatalogues() {
  const { workspace } = await requireSession();
  const row = await database().query.metricCatalogues.findFirst({
    where: eq(metricCatalogues.workspaceId, workspace.id),
  });
  return row?.settings ?? { revision: 0, defaultId: null, catalogues: [] };
}

async function adminWorkspace() {
  const session = await requireSession();
  if (!session.isAdmin)
    throw new ApiError(
      403,
      'catalogue_admin_required',
      'Only admins can change catalogues or apply them to existing datasources.',
    );
  return session.workspace.id;
}

export async function saveMetricCatalogues(input: CatalogueSettings) {
  const workspaceId = await adminWorkspace();
  const settings = { ...input, revision: input.revision + 1 };
  const saved =
    input.revision === 0
      ? await database()
          .insert(metricCatalogues)
          .values({ workspaceId, settings })
          .onConflictDoNothing()
          .returning()
      : await database()
          .update(metricCatalogues)
          .set({ settings })
          .where(
            and(
              eq(metricCatalogues.workspaceId, workspaceId),
              sql`${metricCatalogues.settings}->>'revision' = ${String(input.revision)}`,
            ),
          )
          .returning();
  if (!saved.length)
    throw new ApiError(409, 'catalogue_conflict', 'Catalogues changed. Reload before saving.');
  return settings;
}

function needsNumber(aggregation: string | null | undefined) {
  return !!aggregation && aggregation !== 'count' && aggregation !== 'countDistinct';
}

export async function planCatalogue(
  source: DataSourceRecord,
  connector: DatasourceConnector,
  metadata: DatasourceQueryMetadata,
  input: Definitions,
  overwrite: boolean,
) {
  const changes: string[] = [];
  const definitions: Definitions = { fields: [], metrics: [] };
  const updated = metadata.fields.map((field) => ({ ...field }));
  const columns = new Set<string>();
  const ambiguous = new Set<string>();
  const byName = new Map<string, (typeof updated)[number]>();
  for (const field of updated) {
    const column = slug(field.columnName);
    if (columns.has(column)) ambiguous.add(column);
    columns.add(column);
    const key = slug(field.canonicalName);
    if (byName.has(key)) ambiguous.add(key);
    byName.set(key, field);
  }
  const patches = [];
  for (const { canonicalName, ...entry } of input.fields) {
    const key = slug(canonicalName);
    const field = byName.get(key);
    if (!field || field.hidden || ambiguous.has(key)) {
      changes.push(
        `Skipped ${canonicalName} · ${ambiguous.has(key) ? 'ambiguous' : 'missing'} field`,
      );
      continue;
    }
    const patch: typeof entry = {};
    const preserved = [];
    for (const property of [
      'description',
      'semanticType',
      'currency',
      'defaultAggregation',
    ] as const) {
      const value = entry[property];
      if (value === undefined || !value.trim()) continue;
      if (!overwrite && field[property] != null && field[property] !== '') preserved.push(property);
      else Object.assign(patch, { [property]: value });
    }
    const type = patch.semanticType ?? field.semanticType;
    if (formulaTypeForSemanticType(type) !== 'number') {
      if (needsNumber(patch.defaultAggregation)) {
        changes.push(
          `Skipped ${field.columnName} · ${patch.defaultAggregation} requires a numeric field`,
        );
        delete patch.defaultAggregation;
      }
      if (patch.semanticType && needsNumber(patch.defaultAggregation ?? field.defaultAggregation)) {
        changes.push(
          `Skipped ${field.columnName} · ${type} conflicts with the existing ${field.defaultAggregation} aggregation`,
        );
        delete patch.semanticType;
      }
    }
    Object.assign(field, patch);
    definitions.fields.push({ canonicalName: field.canonicalName, ...patch });
    if (Object.keys(patch).length) {
      patches.push({ id: field.id, patch, type: field.semanticType });
      changes.push(
        `Changed ${field.columnName} · ${Object.entries(patch)
          .map(([k, v]) => k + ' = ' + v)
          .join(', ')}`,
      );
    }
    if (preserved.length) changes.push(`Preserved ${field.columnName} · ${preserved.join(', ')}`);
  }
  // The formula compiler resolves canonical names case-insensitively, without slugging.
  const blockedFields = new Map<string, string>();
  for (const field of updated) {
    const key = field.canonicalName.toLowerCase();
    if (ambiguous.has(slug(field.canonicalName))) blockedFields.set(key, 'ambiguous');
    else if (field.hidden) blockedFields.set(key, 'hidden');
  }
  const metrics = [];
  for (const entry of input.metrics) {
    const canonicalName = slug(entry.canonicalName);
    const current = metadata.libraryMetrics.find(
      (m) => m.dataSourceId === source.id && m.canonicalName === canonicalName,
    );
    if (current && !overwrite) {
      changes.push(`Preserved ${current.name} · formula and format`);
      if (current.description || !entry.description?.trim()) continue;
    }
    const metric =
      current && !overwrite
        ? {
            ...entry,
            name: current.name,
            expression: current.expression,
            formulaDialect: current.formulaDialect,
            semanticType: current.semanticType,
          }
        : entry;
    if (metric.formulaDialect && metric.formulaDialect !== datasourceDialect(source)) {
      changes.push(
        `Skipped ${entry.name} · ${metric.formulaDialect} formula is incompatible with ${datasourceDialect(source)}`,
      );
      continue;
    }
    try {
      // Calculated fields need their full dependency graph. Restrict only direct references.
      const blocked = formulaIdentifiers(metric.expression, metric.formulaDialect).find((name) =>
        blockedFields.has(name.toLowerCase()),
      );
      if (blocked) {
        changes.push(
          `Skipped ${entry.name} · ${blockedFields.get(blocked.toLowerCase())} field ${blocked}`,
        );
        continue;
      }
    } catch (error) {
      changes.push(
        `Skipped ${entry.name} · ${error instanceof Error ? error.message : 'Invalid formula'}`,
      );
      continue;
    }
    try {
      await connector.validateExpression(source, {
        kind: 'libraryMetric',
        expression: metric.expression,
        semanticType: metric.semanticType,
        formulaDialect: metric.formulaDialect,
        metadata: {
          fields: updated,
          calculatedFields: metadata.calculatedFields,
        },
      });
    } catch (error) {
      if (!(error instanceof DatasourceError && error.code === 'invalid_query')) throw error;
      changes.push(`Skipped ${entry.name} · ${error.message}`);
      continue;
    }
    changes.push(
      `${current ? 'Changed' : 'Added'} ${metric.name} · ${metric.expression} · ${metric.semanticType} ${metric.description ?? ''}`,
    );
    definitions.metrics.push(entry);
    metrics.push({
      id: current?.id ?? 'metric_' + crypto.randomUUID(),
      workspaceId: source.workspaceId,
      dataSourceId: source.id,
      name: metric.name,
      canonicalName,
      expression: metric.expression,
      formulaDialect: metric.formulaDialect ?? null,
      semanticType: metric.semanticType,
      description: metric.description?.trim() || current?.description || null,
      updatedAt: new Date().toISOString(),
    });
  }
  return { preview: { changes, definitions }, patches, metrics, updated };
}

// Evaluate each fill against the row PostgreSQL locks, independently of other properties.
function fillMissing(
  column: (typeof fields)['description' | 'semanticType' | 'currency' | 'defaultAggregation'],
  value?: string,
) {
  return value === undefined ? undefined : sql`coalesce(nullif(${column}, ''), ${value})`;
}

export async function applyMetricCatalogue(
  request: Extract<ApiRequest, { action: 'applyMetricCatalogue' }>,
) {
  const workspaceId = await adminWorkspace();
  const { dataSource, metadata } = await loadQueryContext(request.dataSourceId, workspaceId);
  const { preview, patches, metrics } = await datasourceOperation(() =>
    planCatalogue(
      dataSource,
      connectorFor(dataSource),
      metadata,
      request.definitions,
      request.overwrite ?? false,
    ),
  );
  if (request.previewOnly) return preview;
  await database().transaction(async (tx) => {
    for (const { id, patch, type } of patches) {
      const aggregation = fillMissing(fields.defaultAggregation, patch.defaultAggregation);
      await tx
        .update(fields)
        .set(
          request.overwrite
            ? patch
            : {
                description: fillMissing(fields.description, patch.description),
                currency: fillMissing(fields.currency, patch.currency),
                semanticType: fillMissing(fields.semanticType, patch.semanticType),
                defaultAggregation: needsNumber(patch.defaultAggregation)
                  ? sql`case when ${fields.semanticType} = ${type} then ${aggregation} else ${fields.defaultAggregation} end`
                  : aggregation,
              },
        )
        .where(
          and(
            eq(fields.id, id),
            eq(fields.dataSourceId, dataSource.id),
            eq(fields.workspaceId, workspaceId),
          ),
        );
    }
    for (const metric of metrics) {
      if (metadata.libraryMetrics.some((m) => m.id === metric.id)) {
        await tx
          .update(libraryMetrics)
          .set(
            request.overwrite
              ? metric
              : { description: metric.description, updatedAt: metric.updatedAt },
          )
          .where(
            and(
              eq(libraryMetrics.id, metric.id),
              !request.overwrite
                ? sql`coalesce(${libraryMetrics.description}, '') = ''`
                : undefined,
              eq(libraryMetrics.dataSourceId, dataSource.id),
              eq(libraryMetrics.workspaceId, workspaceId),
            ),
          );
      } else await tx.insert(libraryMetrics).values(metric);
    }
  });
  console.info('yresonance.catalogue_applied', {
    workspaceId,
    dataSourceId: dataSource.id,
    overwrite: !!request.overwrite,
    fields: patches.length,
    metrics: metrics.length,
  });
  return preview;
}

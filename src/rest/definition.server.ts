import {
  dashboardDocumentSchema,
  dashboardWidgets,
  defaultDateRange,
  type DashboardDocument,
} from '#/domain/schema';
import { filterError } from '#/domain/filters';
import { stableStringify } from '#/domain/hash';
import { withDateControlDefault } from '#/server/dashboards.server';
import { requireSession } from '#/server/auth.server';
import { loadQueryContext } from '#/server/records.server';
import { nextDashboardTimestamp } from '#/server/dashboard-records.server';
import { validateDefinition, compiledSql, definitionHash } from '#/server/widget-queries.server';
import { assertWorkspaceAsset } from '#/server/image-assets.server';
import { ApiError } from '#/server/errors';
import { definitionSchema } from './definition';

async function at<T>(path: string, check: () => Promise<T>) {
  try {
    return await check();
  } catch (error) {
    if (error instanceof ApiError)
      throw new ApiError(error.status, error.code, error.message, [
        { path, message: error.message },
      ]);
    throw error;
  }
}

export async function buildDocument(input: unknown, previous?: DashboardDocument) {
  const {
    name,
    timezone,
    theme,
    filterLibrary,
    pages,
    defaultDateRange: range,
  } = definitionSchema.parse(input);
  const { workspace, userId } = await requireSession();
  const now = new Date().toISOString();
  const document = dashboardDocumentSchema.parse({
    id: previous?.id ?? 'dash_' + crypto.randomUUID(),
    workspaceId: workspace.id,
    createdAt: previous?.createdAt ?? now,
    createdBy: previous?.createdBy ?? userId,
    updatedAt: previous ? nextDashboardTimestamp(previous.updatedAt) : now,
    schemaVersion: 3,
    name,
    timezone,
    theme,
    defaultDateRange: range ?? defaultDateRange,
    filterLibrary,
    pages: pages?.map((page) => ({
      ...page,
      widgets: page.widgets.map((widget) => ({ ...widget, definitionHash: 'pending' })),
    })) ?? [{ id: 'page_' + crypto.randomUUID(), name: 'Overview', canvasRows: 10, widgets: [] }],
  });
  const logo = theme?.header?.logo;
  for (const id of [logo?.assetId, logo?.darkAssetId])
    if (id) await at('theme.header.logo', () => assertWorkspaceAsset(workspace.id, id));
  const sources = new Map<string, ReturnType<typeof loadQueryContext>>();
  function context(id: string) {
    const value = sources.get(id) ?? loadQueryContext(id, workspace.id);
    sources.set(id, value);
    return value;
  }
  const filters = new Set<string>();
  for (const [index, filter] of (document.filterLibrary ?? []).entries()) {
    await at('filterLibrary.' + index, async () => {
      if (filters.has(filter.id))
        throw new ApiError(400, 'duplicate_filter', 'Filter IDs must be unique.');
      filters.add(filter.id);
      const { metadata } = await context(filter.dataSourceId);
      const message = filterError(filter, [...metadata.fields, ...metadata.calculatedFields]);
      if (message) throw new ApiError(400, 'invalid_filter', message);
      const old = previous?.filterLibrary?.find((item) => item.id === filter.id);
      filter.revision =
        old && stableStringify({ ...filter, revision: old.revision }) === stableStringify(old)
          ? old.revision
          : crypto.randomUUID();
    });
  }
  const existing = new Map(
    previous ? dashboardWidgets(previous).map((widget) => [widget.id, widget]) : [],
  );
  let hasDate = false;
  for (const [i, page] of document.pages.entries()) {
    if (page.filterIds?.some((id) => !filters.has(id)))
      throw new ApiError(
        400,
        'invalid_filter',
        `pages.${i}.filterIds references an unknown filter.`,
      );
    for (const [j, widget] of page.widgets.entries()) {
      await at(`pages.${i}.widgets.${j}`, async () => {
        widget.definition = withDateControlDefault(widget.definition);
        const { definition, layout } = widget;
        if (layout.x + layout.width > document.columns)
          throw new ApiError(400, 'invalid_layout', 'Widget exceeds the grid.');
        if (definition.type === 'dateControl') {
          if (hasDate)
            throw new ApiError(400, 'date_control_exists', 'Only one date control is allowed.');
          hasDate = true;
        }
        const source =
          'dataSourceId' in definition ? await context(definition.dataSourceId) : undefined;
        await validateDefinition(document, definition, source);
        await compiledSql(document, widget, source);
        widget.definitionHash = await definitionHash(definition, workspace.id, source?.metadata);
        const old = existing.get(widget.id);
        widget.revision =
          old && stableStringify(old.definition) === stableStringify(definition)
            ? old.revision
            : crypto.randomUUID();
      });
    }
  }
  return document;
}

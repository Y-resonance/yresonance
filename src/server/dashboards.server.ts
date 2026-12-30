import { placePage } from '#/domain/dashboard-pages';
import { datasourceDialect } from '#/query/dialect';
import { widgetMetrics } from '#/domain/query-result';
import { isIncompleteFilterCondition } from '#/domain/widget-editing';
import { groups, filterUses, filterError, scopedDefinition } from '#/domain/filters';
import { loadQueryContext } from './records.server';
import { requireSession } from './auth.server';
import {
  dataSources,
  shareLinks,
  dashboards,
  dashboardGrants,
  dashboardFavorites,
} from '#/db/schema';
import { eq, inArray, and, isNull } from 'drizzle-orm';
import { hashJson } from '#/domain/hash';
import { ApiError } from './errors';
import { type ApiRequest } from '#/api/contracts';
import {
  dashboardWidgets,
  type DashboardPage,
  type DashboardDocument,
  defaultDateRange,
  type DashboardWidget,
  dashboardDocumentSchema,
  type WidgetDefinition,
} from '#/domain/schema';
import {
  appendPlacement,
  checkPlacement,
  validateLayoutUpdate,
  pushDownBelow,
  restack,
  requiredCanvasRows,
} from '#/domain/layout';
import { placementMessage, layoutMessage, canvasRowsMessage } from '#/domain/layout-messages';
import { widgetLabel } from '#/domain/widget-label';
import { loadDataSource, loadQueryMetadata } from './records.server';
import { remapNamedFilter, remapWidgetDefinition, UnmatchedFieldsError } from '#/domain/remap';
import { recordProductMetric } from '#/observability';
import { yearToDateRange } from '#/domain/dates';
import { seedPreviewWorkspace } from './preview-seed.server';
import {
  visibleDashboardRows,
  authorizeDashboard,
  viewerDocument,
} from './dashboard-access.server';
import { database } from './database.server';
import {
  defaultControlState,
  validateDefinition,
  definitionHash,
  compiledSql,
} from './widget-queries.server';
import { sharingState, dashboardCollaborators } from './sharing.server';
import {
  insertVersion,
  persistDashboard,
  widgetById,
  nextDashboardTimestamp,
} from './dashboard-records.server';
import { validateLibraryMetricInput, newLibraryMetricValues } from './formulas.server';
import { assertWorkspaceAsset, dashboardImageAssets } from './image-assets.server';

export async function bootstrap() {
  const session = await requireSession();
  await seedPreviewWorkspace(session);
  const [dashboardRows, sourceRows] = await Promise.all([
    visibleDashboardRows(session),
    database()
      .select({ id: dataSources.id, name: dataSources.name })
      .from(dataSources)
      .where(eq(dataSources.workspaceId, session.workspace.id)),
  ]);
  const ids = dashboardRows.map((row) => row.id);
  const [collaborators, favorites] = await Promise.all([
    dashboardCollaborators(ids),
    favoriteDashboardIds(session.userId, ids),
  ]);
  return {
    userId: session.userId,
    workspace: { id: session.workspace.id, name: session.workspace.name },
    isAdmin: session.isAdmin,
    // Same rule as isWorkspaceEditor: the rows already hold the user's dashboard roles.
    isEditor: session.isAdmin || dashboardRows.some((row) => row.role === 'editor'),
    dashboards: favoritesFirst(
      dashboardRows.map((row) => ({
        ...summary(row),
        collaborators: collaborators.get(row.id) ?? [],
        favorite: favorites.has(row.id),
        canEdit: session.isAdmin || row.role === 'editor',
      })),
    ),
    dataSources: sourceRows,
  };
}

export async function listDashboards() {
  const session = await requireSession();
  const rows = await visibleDashboardRows(session);
  const ids = rows.map((row) => row.id);
  const [collaborators, favorites] = await Promise.all([
    dashboardCollaborators(ids),
    favoriteDashboardIds(session.userId, ids),
  ]);
  return favoritesFirst(
    rows.map((row) => ({
      ...summary(row),
      restId: row.restId,
      collaborators: collaborators.get(row.id) ?? [],
      favorite: favorites.has(row.id),
    })),
  );
}

// Stars or unstars a dashboard for the signed-in user only. Anyone who can view it may star it.
export async function setDashboardFavorite(
  request: Extract<ApiRequest, { action: 'setDashboardFavorite' }>,
) {
  const access = await authorizeDashboard(request.dashboardId, 'viewer');
  const userId = access.session!.userId;
  if (request.favorite)
    await database()
      .insert(dashboardFavorites)
      .values({ userId, dashboardId: request.dashboardId, createdAt: new Date().toISOString() })
      .onConflictDoNothing();
  else
    await database()
      .delete(dashboardFavorites)
      .where(
        and(
          eq(dashboardFavorites.userId, userId),
          eq(dashboardFavorites.dashboardId, request.dashboardId),
        ),
      );
  return { dashboardId: request.dashboardId, favorite: request.favorite };
}

async function favoriteDashboardIds(userId: string, dashboardIds: string[]) {
  if (!dashboardIds.length) return new Set<string>();
  const rows = await database()
    .select({ dashboardId: dashboardFavorites.dashboardId })
    .from(dashboardFavorites)
    .where(
      and(
        eq(dashboardFavorites.userId, userId),
        inArray(dashboardFavorites.dashboardId, dashboardIds),
      ),
    );
  return new Set(rows.map((row) => row.dashboardId));
}

// Starred dashboards come first; each group keeps its order.
function favoritesFirst<T extends { favorite: boolean }>(dashboards: T[]) {
  return [...dashboards].sort((a, b) => Number(b.favorite) - Number(a.favorite));
}

// Saved keys can name groups no longer visible to a viewer, even in a copied widget.
function stripPivotWidths(definition: WidgetDefinition) {
  for (const metric of widgetMetrics(definition)) delete metric.pivotWidths;
}

export async function getDashboard(id: string, shareToken?: string, includeSharing = true) {
  const access = await authorizeDashboard(id, 'viewer', shareToken);
  // Give legacy widgets a stable base even across restores of older versions.
  if (access.role === 'editor' || access.role === 'admin') {
    await Promise.all(
      dashboardWidgets(access.document).map(async (widget) => {
        widget.revision ??= await hashJson(widget.definition);
      }),
    );
  }
  // The client uses this hash for both widget results and control options.
  for (const page of access.document.pages) {
    for (const widget of page.widgets) {
      const resolved = scopedDefinition(access.document, widget.definition, undefined, page.id);
      if (resolved !== widget.definition)
        widget.definitionHash = await hashJson([widget.definitionHash, resolved]);
      if (access.role === 'viewer' && 'dataSourceId' in widget.definition) {
        delete widget.definition.filterIds;
        stripPivotWidths(widget.definition);
      }
    }
    if (access.role === 'viewer') delete page.filterIds;
  }
  if (access.role === 'viewer') delete access.document.filterLibrary;
  const referencedSourceIds = [
    ...new Set(
      dashboardWidgets(access.document).flatMap((widget) =>
        'dataSourceId' in widget.definition ? [widget.definition.dataSourceId] : [],
      ),
    ),
  ];
  const sourceColumns = {
    id: dataSources.id,
    name: dataSources.name,
    connectorType: dataSources.connectorType,
  };
  const [sources, assets, sharing] = await Promise.all([
    access.role === 'admin' || access.role === 'editor'
      ? database()
          .select(sourceColumns)
          .from(dataSources)
          .where(eq(dataSources.workspaceId, access.document.workspaceId))
      : referencedSourceIds.length
        ? database()
            .select(sourceColumns)
            .from(dataSources)
            .where(inArray(dataSources.id, referencedSourceIds))
        : [],
    dashboardImageAssets(access.document),
    includeSharing && (access.role === 'admin' || access.role === 'editor')
      ? sharingState(access.document.id)
      : undefined,
  ]);
  return {
    dashboard: access.document,
    role: access.role,
    dataSources: sources.map(({ id, name, connectorType }) => ({
      id,
      name,
      dialect: datasourceDialect({ connectorType }),
    })),
    assets,
    controlState: defaultControlState(access.document),
    ...(sharing && { sharing }),
  };
}

export async function getSharedDashboard(shareToken: string) {
  const link = await database().query.shareLinks.findFirst({
    where: and(eq(shareLinks.token, shareToken), isNull(shareLinks.revokedAt)),
  });
  if (!link)
    throw new ApiError(
      404,
      'invalid_share_link',
      'This share link is invalid or has been revoked.',
    );
  return getDashboard(link.dashboardId, shareToken);
}

export async function createDashboard(request: Extract<ApiRequest, { action: 'createDashboard' }>) {
  const session = await requireSession();
  if (request.dataSourceIds.length) {
    const owned = await database()
      .select({ id: dataSources.id })
      .from(dataSources)
      .where(
        and(
          eq(dataSources.workspaceId, session.workspace.id),
          inArray(dataSources.id, request.dataSourceIds),
        ),
      );
    if (owned.length !== new Set(request.dataSourceIds).size)
      throw new ApiError(
        400,
        'invalid_datasource',
        'One or more datasources do not belong to this workspace.',
      );
  }
  const now = new Date().toISOString();
  const document: DashboardDocument = {
    id: `dash_${crypto.randomUUID()}`,
    workspaceId: session.workspace.id,
    name: request.name,
    schemaVersion: 3,
    timezone: request.timezone,
    defaultDateRange: request.defaultDateRange ?? defaultDateRange,
    columns: 12,
    pages: [
      {
        id: `page_${crypto.randomUUID()}`,
        name: 'Overview',
        hidden: false,
        canvasRows: 10,
        widgets: [],
      },
    ],
    createdBy: session.userId,
    createdAt: now,
    updatedAt: now,
  };
  await insertDashboard(document);
  return document;
}

// Stores a new dashboard, grants its creator editor access and starts its version history in one
// transaction.
export async function insertDashboard(document: DashboardDocument, restId?: string) {
  await database().transaction(async (tx) => {
    const [inserted] = await tx
      .insert(dashboards)
      .values({
        id: document.id,
        restId,
        workspaceId: document.workspaceId,
        name: document.name,
        document,
        createdBy: document.createdBy,
        createdAt: document.createdAt,
        updatedAt: document.updatedAt,
      })
      .onConflictDoNothing({ target: [dashboards.workspaceId, dashboards.restId] })
      .returning({ id: dashboards.id });
    if (!inserted)
      throw new ApiError(
        428,
        'revision_required',
        'Dashboard already exists. Send its current ETag in If-Match.',
      );
    await tx.insert(dashboardGrants).values({
      dashboardId: document.id,
      clerkUserId: document.createdBy,
      role: 'editor',
      grantedBy: document.createdBy,
      grantedAt: document.createdAt,
    });
    await insertVersion(tx, document, document.createdBy);
  });
}

/**
 * Copies a dashboard inside its workspace under a new name. `dataSourceMapping` points every
 * widget that uses a mapped datasource at its target, matching fields by canonical name. A single
 * unmatched field fails the whole copy and lists the gaps per widget, so no half-working copy is
 * stored. Share links and grants stay with the original; the caller becomes the only editor.
 */
export async function duplicateDashboard(
  request: Extract<ApiRequest, { action: 'duplicateDashboard' }>,
) {
  const original = await authorizeDashboard(request.dashboardId, 'editor');
  const session = original.session!;
  const workspaceId = original.document.workspaceId;
  const mapping = new Map(
    Object.entries(request.dataSourceMapping ?? {}).filter(([from, to]) => from !== to),
  );
  const targetIds = new Set(mapping.values());
  if (targetIds.size) {
    const owned = await database()
      .select({ id: dataSources.id })
      .from(dataSources)
      .where(
        and(eq(dataSources.workspaceId, workspaceId), inArray(dataSources.id, [...targetIds])),
      );
    if (owned.length !== targetIds.size)
      throw new ApiError(
        400,
        'invalid_datasource',
        'One or more target datasources do not belong to this workspace.',
      );
  }
  const usedIds = new Set(
    dashboardWidgets(original.document).flatMap((widget) =>
      'dataSourceId' in widget.definition ? [widget.definition.dataSourceId] : [],
    ),
  );
  const unusedId = [...mapping.keys()].find((id) => !usedIds.has(id));
  if (unusedId)
    throw new ApiError(
      400,
      'invalid_datasource',
      `The dashboard does not use datasource ${unusedId}.`,
    );
  // In a chain like A → B → C, B's target context also supplies its source metadata.
  const sourceOnly = [...mapping.keys()].filter((id) => !targetIds.has(id));
  const [targetEntries, sourceEntries] = await Promise.all([
    Promise.all(
      [...targetIds].map(async (id) => [id, await loadQueryContext(id, workspaceId)] as const),
    ),
    Promise.all(
      sourceOnly.map(async (id) => [id, await loadQueryMetadata(id, workspaceId)] as const),
    ),
  ]);
  const targets = new Map(targetEntries);
  const metadata = new Map(sourceEntries);
  for (const [id, context] of targets) metadata.set(id, context.metadata);

  const filterLibrary = original.document.filterLibrary?.map((filter) => {
    const target = mapping.get(filter.dataSourceId);
    if (!target) return filter;
    const fields = metadata.get(target)!;
    try {
      const mapped = remapNamedFilter(filter, metadata.get(filter.dataSourceId)!, target, fields);
      const error = filterError(mapped, [...fields.fields, ...fields.calculatedFields]);
      if (error) throw new Error(error);
      return mapped;
    } catch (error) {
      throw new ApiError(
        400,
        'incompatible_datasource',
        `${filter.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });

  // Remap every widget before failing, so one response lists all gaps.
  const unmatched: Array<{ widgetId: string; widget: string; canonicalNames: string[] }> = [];
  const remapped = dashboardWidgets(original.document).map((widget) => {
    const from = 'dataSourceId' in widget.definition ? widget.definition.dataSourceId : undefined;
    const to = from && mapping.get(from);
    if (!from || !to) return { widget };
    const context = targets.get(to)!;
    try {
      const definition = remapWidgetDefinition(
        widget.definition,
        metadata.get(from)!,
        to,
        context.metadata,
      );
      // Default filter values belong to the original datasource, as when switching it in the builder.
      return {
        widget: {
          ...widget,
          definition:
            definition.type === 'control'
              ? { ...definition, defaultValues: undefined }
              : definition,
        },
        context,
      };
    } catch (error) {
      if (!(error instanceof UnmatchedFieldsError))
        throw new ApiError(
          400,
          'incompatible_datasource',
          `${widgetLabel(widget)}: ${error instanceof Error ? error.message : String(error)}`,
        );
      unmatched.push({
        widgetId: widget.id,
        widget: widgetLabel(widget),
        canonicalNames: error.canonicalNames,
      });
      return { widget };
    }
  });
  if (unmatched.length) {
    console.info('yresonance.dashboard_duplicate', {
      dashboardId: original.document.id,
      result: 'unmatched_fields',
      unmatchedWidgetCount: unmatched.length,
      canonicalNames: [...new Set(unmatched.flatMap((item) => item.canonicalNames))],
    });
    recordProductMetric('dashboard_duplicate', {
      labels: ['mapped', 'unmatched_fields'],
      numbers: [dashboardWidgets(original.document).length, unmatched.length],
      index: workspaceId,
    });
    throw new ApiError(
      400,
      'canonical_field_missing',
      `The target datasource is missing canonical fields for: ${unmatched
        .map((item) => `${item.widget} (${item.widgetId}): ${item.canonicalNames.join(', ')}`)
        .join('; ')}. Add or rename these fields on the target datasource and retry.`,
      unmatched,
    );
  }
  const widgets = await Promise.all(
    remapped.map(async (item): Promise<DashboardWidget> => {
      const id = `widget_${crypto.randomUUID()}`;
      if (!item.context) return { ...item.widget, id };
      const { definition } = item.widget;
      try {
        await validateDefinition({ ...original.document, filterLibrary }, definition, item.context);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        throw new ApiError(
          error.status,
          error.code,
          `${widgetLabel(item.widget)}: ${error.message}`,
        );
      }
      return {
        ...item.widget,
        id,
        definitionHash: await definitionHash(definition, workspaceId, item.context.metadata),
      };
    }),
  );
  const remappedCount = remapped.filter((item) => item.context).length;
  const copiedWidgets = new Map(remapped.map((item, index) => [item.widget.id, widgets[index]!]));

  const now = new Date().toISOString();
  const pageIds = new Map(
    original.document.pages.map((page) => [page.id, `page_${crypto.randomUUID()}`]),
  );
  const document: DashboardDocument = {
    ...original.document,
    filterLibrary,
    id: `dash_${crypto.randomUUID()}`,
    name: request.name,
    pages: original.document.pages.map((page) => ({
      ...page,
      id: pageIds.get(page.id)!,
      parentId: page.parentId ? pageIds.get(page.parentId) : undefined,
      widgets: page.widgets.map((widget) => copiedWidgets.get(widget.id)!),
    })),
    createdBy: session.userId,
    createdAt: now,
    updatedAt: now,
  };
  await insertDashboard(document);
  console.info('yresonance.dashboard_duplicate', {
    dashboardId: original.document.id,
    result: 'success',
    duplicateId: document.id,
    widgetCount: widgets.length,
    remappedWidgetCount: remappedCount,
    mapped: mapping.size > 0,
  });
  recordProductMetric('dashboard_duplicate', {
    labels: [mapping.size ? 'mapped' : 'plain', 'success'],
    numbers: [widgets.length, remappedCount],
    index: workspaceId,
  });
  return document;
}

export async function updateDashboard(request: Extract<ApiRequest, { action: 'updateDashboard' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const { saveFilter, deleteFilterId } = request;
  let filterLibrary = access.document.filterLibrary;
  if (saveFilter) {
    const previous = filterLibrary?.find((f) => f.id === saveFilter.id);
    if (previous?.revision !== saveFilter.revision)
      throw new ApiError(409, 'filter_conflict', 'Filter changed. Refresh and retry.');
    if (previous && previous.dataSourceId !== saveFilter.dataSourceId)
      throw new ApiError(400, 'invalid_filter', 'A saved filter cannot change datasource.');
    const { metadata } = await loadQueryContext(
      saveFilter.dataSourceId,
      access.document.workspaceId,
    );
    const error = filterError(saveFilter, [...metadata.fields, ...metadata.calculatedFields]);
    if (error) throw new ApiError(400, 'invalid_filter', error);
    filterLibrary = [
      ...(filterLibrary ?? []).filter((f) => f.id !== saveFilter.id),
      { ...saveFilter, revision: crypto.randomUUID() },
    ];
  }
  if (deleteFilterId) {
    const uses = filterUses(access.document, deleteFilterId);
    if (uses.length) throw new ApiError(400, 'filter_in_use', `Still used by ${uses.join(', ')}.`);
    filterLibrary = filterLibrary?.filter((f) => f.id !== deleteFilterId);
  }
  const logo = request.theme?.header?.logo;
  for (const assetId of [logo?.assetId, logo?.darkAssetId])
    if (assetId) await assertWorkspaceAsset(access.document.workspaceId, assetId);
  const updated = {
    ...access.document,
    name: request.name ?? access.document.name,
    timezone: request.timezone ?? access.document.timezone,
    defaultDateRange: request.defaultDateRange ?? access.document.defaultDateRange,
    theme: request.theme ?? access.document.theme,
    filterLibrary,
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, updated);
  if (saveFilter || deleteFilterId)
    recordProductMetric('dashboard_filter', {
      labels: [
        saveFilter
          ? access.document.filterLibrary?.some((f) => f.id === saveFilter.id)
            ? 'edit'
            : 'create'
          : 'delete',
      ],
    });
  return updated;
}

export async function deleteDashboard(dashboardId: string) {
  await authorizeDashboard(dashboardId, 'editor');
  await database().delete(dashboards).where(eq(dashboards.id, dashboardId));
  return { id: dashboardId, deleted: true };
}

export function pageById(document: DashboardDocument, pageId: string) {
  const page = document.pages.find((page) => page.id === pageId);
  if (!page) throw new ApiError(404, 'page_not_found', 'Page not found.');
  return page;
}

function positionPage(
  pages: DashboardPage[],
  page: DashboardPage,
  parentId?: string,
  position?: number,
) {
  const result = placePage(pages, page, parentId, position);
  if (result.error === 'invalid_page_parent')
    throw new ApiError(400, result.error, 'Choose a parent outside this page and its subpages.');
  if (result.error)
    throw new ApiError(400, result.error, 'Page position is outside its sibling list.');
  return result.pages;
}

export async function addPage(request: Extract<ApiRequest, { action: 'addPage' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const page: DashboardPage = {
    id: `page_${crypto.randomUUID()}`,
    name: request.name,
    hidden: request.hidden,
    canvasRows: 10,
    widgets: [],
  };
  const updated = {
    ...access.document,
    pages: positionPage(access.document.pages, page, request.parentId),
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, updated);
  return updated;
}

export async function updatePage(request: Extract<ApiRequest, { action: 'updatePage' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const page = pageById(access.document, request.pageId);
  if (request.filterIds) {
    if (
      request.baseFilterIds &&
      JSON.stringify(request.baseFilterIds) !== JSON.stringify(page.filterIds ?? [])
    )
      throw new ApiError(409, 'filter_conflict', 'Page filters changed. Refresh and retry.');
    const sources = new Set(
      page.widgets.flatMap(({ definition: d }) => ('dataSourceId' in d ? [d.dataSourceId] : [])),
    );
    if (
      request.filterIds.some(
        (id) =>
          !access.document.filterLibrary?.some(
            (f) => f.id === id && (page.filterIds?.includes(id) || sources.has(f.dataSourceId)),
          ),
      )
    )
      throw new ApiError(400, 'invalid_filter', 'Choose a filter for a datasource on this page.');
  }
  const parentId = request.parentId === undefined ? page.parentId : (request.parentId ?? undefined);
  const ordered =
    parentId !== page.parentId || request.position !== undefined
      ? positionPage(access.document.pages, page, parentId, request.position)
      : access.document.pages;
  const pages = ordered.map((item) =>
    item.id !== page.id
      ? item
      : {
          ...item,
          name: request.name ?? page.name,
          hidden: request.hidden ?? page.hidden,
          filterIds: request.filterIds ?? page.filterIds,
        },
  );
  const updated = {
    ...access.document,
    pages,
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  assertRemainingPage(pages);
  await persistDashboard(access, updated);
  if (request.filterIds)
    recordProductMetric('dashboard_filter', {
      labels: ['page_links'],
      numbers: [request.filterIds.length],
    });
  return updated;
}

export async function removePage(request: Extract<ApiRequest, { action: 'removePage' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const page = pageById(access.document, request.pageId);
  if (page.widgets.length && !request.confirm)
    throw new ApiError(
      400,
      'page_confirmation_required',
      'Removing a page with widgets requires confirm: true.',
    );
  const pages = access.document.pages
    .filter((item) => item.id !== page.id)
    .map((item) => (item.parentId === page.id ? { ...item, parentId: page.parentId } : item));
  assertRemainingPage(pages);
  const updated = {
    ...access.document,
    pages,
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, updated);
  return updated;
}

function assertRemainingPage(pages: DashboardPage[]) {
  if (!pages.length)
    throw new ApiError(400, 'page_required', 'A dashboard must have at least one page.');
}

export async function addWidget(request: Extract<ApiRequest, { action: 'addWidget' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const page = pageById(access.document, request.pageId);
  const definition = withDateControlDefault(request.definition);
  assertSingleDateControl(access.document, definition);
  const context =
    'dataSourceId' in definition
      ? await loadQueryContext(definition.dataSourceId, access.document.workspaceId)
      : undefined;
  await validateDefinition(access.document, definition, context);
  const id = `widget_${crypto.randomUUID()}`;
  const widget: DashboardWidget = {
    id,
    layout: appendPlacement(page.widgets, request.width, request.height, access.document.columns),
    definition,
    revision: crypto.randomUUID(),
    definitionHash: await definitionHash(
      definition,
      access.document.workspaceId,
      context?.metadata,
    ),
  };
  const updated = {
    ...access.document,
    pages: access.document.pages.map((item) =>
      item.id === page.id
        ? {
            ...item,
            widgets: [...item.widgets, widget],
            canvasRows: Math.max(item.canvasRows, widget.layout.y + widget.layout.height + 2),
          }
        : item,
    ),
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  const sql = await compiledSql(updated, widget, context);
  await persistDashboard(access, updated);
  return { widget, compiledSql: sql };
}

export async function updateWidget(request: Extract<ApiRequest, { action: 'updateWidget' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const existing = widgetById(access.document, request.widgetId);
  if (request.baseRevision !== (existing.revision ?? (await hashJson(existing.definition)))) {
    throw new ApiError(
      409,
      'widget_conflict',
      'This widget changed. Reload it and reapply your edit.',
    );
  }
  const definition = withDateControlDefault(request.definition);
  assertSingleDateControl(access.document, definition, existing.id);
  const context =
    'dataSourceId' in definition
      ? await loadQueryContext(definition.dataSourceId, access.document.workspaceId)
      : undefined;
  await validateDefinition(access.document, definition, context);
  const widget = {
    ...existing,
    definition,
    revision: crypto.randomUUID(),
    definitionHash: await definitionHash(
      definition,
      access.document.workspaceId,
      context?.metadata,
    ),
  };
  const updated = {
    ...access.document,
    pages: access.document.pages.map((page) => ({
      ...page,
      widgets: page.widgets.map((item) => (item.id === widget.id ? widget : item)),
    })),
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  const sql = await compiledSql(updated, widget, context);
  if (!request.libraryMetric) {
    await persistDashboard(access, updated);
    if (
      'dataSourceId' in definition &&
      'dataSourceId' in existing.definition &&
      definition.filterIds?.some(
        (id) =>
          !('dataSourceId' in existing.definition && existing.definition.filterIds?.includes(id)),
      )
    )
      recordProductMetric('dashboard_filter', {
        labels: [existing.definition.filter && !definition.filter ? 'promote' : 'widget_link'],
      });
    return { widget, compiledSql: sql };
  }

  await validateLibraryMetricInput(
    { ...request.libraryMetric, dashboardId: request.dashboardId },
    access.session!,
  );
  const libraryMetric = newLibraryMetricValues(request.libraryMetric, access.document.workspaceId);
  await persistDashboard(access, updated, { libraryMetric });
  return { widget, libraryMetric, compiledSql: sql };
}

export async function removeWidget(request: Extract<ApiRequest, { action: 'removeWidget' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  widgetById(access.document, request.widgetId);
  const updated = {
    ...access.document,
    pages: access.document.pages.map((page) => ({
      ...page,
      widgets: page.widgets.filter((item) => item.id !== request.widgetId),
    })),
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, updated);
  return updated;
}

export async function moveWidget(request: Extract<ApiRequest, { action: 'moveWidget' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const existing = widgetById(access.document, request.widgetId);
  const sourcePage = access.document.pages.find((page) =>
    page.widgets.some((widget) => widget.id === existing.id),
  )!;
  const page = pageById(access.document, request.pageId ?? sourcePage.id);
  const check = checkPlacement(request.placement, access.document.columns);
  if (!check.ok)
    throw new ApiError(400, 'invalid_placement', placementMessage(check, widgetLabel(existing)));
  const updatedWidget = { ...existing, layout: request.placement };
  const updated = {
    ...access.document,
    pages: access.document.pages.map((item) => {
      if (item.id !== page.id)
        return { ...item, widgets: item.widgets.filter((widget) => widget.id !== existing.id) };
      // On its own page the widget keeps its paint position and a resize pushes the widgets it
      // now covers down, like on the canvas. From another page it lands on top.
      const sameSize =
        existing.layout.width === request.placement.width &&
        existing.layout.height === request.placement.height;
      const placed =
        item.id === sourcePage.id
          ? item.widgets.map((widget) => (widget.id === existing.id ? updatedWidget : widget))
          : [...item.widgets, updatedWidget];
      const widgets =
        item.id === sourcePage.id && !sameSize
          ? pushDownBelow(placed, existing.id, existing.layout)
          : placed;
      return {
        ...item,
        widgets: request.stacking ? restack(widgets, existing.id, request.stacking) : widgets,
        canvasRows: Math.max(item.canvasRows, requiredCanvasRows(widgets)),
      };
    }),
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, updated);
  return updatedWidget;
}

export async function updateLayout(request: Extract<ApiRequest, { action: 'updateLayout' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const page = pageById(access.document, request.pageId);
  const validation = validateLayoutUpdate(
    page.widgets,
    request.placements,
    access.document.columns,
  );
  if (!validation.ok)
    throw new ApiError(400, 'invalid_layout', layoutMessage(validation, page.widgets));
  const placements = new Map(
    request.placements.map((update) => [update.widgetId, update.placement]),
  );
  // Stacking entries apply in list order, so the last `front` entry ends up on top.
  const widgets = request.placements.reduce(
    (current, update) =>
      update.stacking ? restack(current, update.widgetId, update.stacking) : current,
    page.widgets.map((widget) => ({ ...widget, layout: placements.get(widget.id)! })),
  );
  if (request.canvasRows < requiredCanvasRows(widgets))
    throw new ApiError(400, 'invalid_layout', canvasRowsMessage(widgets, request.canvasRows));
  const updated = {
    ...access.document,
    pages: access.document.pages.map((item) =>
      item.id === page.id ? { ...item, widgets, canvasRows: request.canvasRows } : item,
    ),
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, updated);
  return updated;
}

export async function copyWidget(request: Extract<ApiRequest, { action: 'copyWidget' }>) {
  const target = await authorizeDashboard(request.dashboardId, 'editor');
  const source = await authorizeDashboard(request.fromDashboardId, 'viewer');
  const original = widgetById(source.document, request.widgetId);
  let definition = original.definition;
  if (source.role === 'viewer') stripPivotWidths(definition);
  if ('dataSourceId' in original.definition) {
    const sourceDataSource = await loadDataSource(
      original.definition.dataSourceId,
      source.document.workspaceId,
    );
    const targetDataSource = await loadDataSource(
      request.targetDataSourceId ?? original.definition.dataSourceId,
      target.document.workspaceId,
    );
    if (
      original.definition.filterIds?.length &&
      (source.document.id !== target.document.id || sourceDataSource.id !== targetDataSource.id)
    ) {
      if (source.role === 'viewer')
        throw new ApiError(
          403,
          'filter_access_denied',
          'Only editors can copy linked filter conditions.',
        );
      // Dashboard-local links have no meaning in another library. Copy only widget rules.
      // Copy only active inline conditions. Legacy drafts can have unfinished rows.
      const inline = groups(original.definition.filter)
        .map((group) => ({
          ...group,
          conditions: group.conditions.filter((c) => !isIncompleteFilterCondition(c)),
        }))
        .filter((group) => group.conditions.length);
      const [first, ...and] = inline;
      const resolved = scopedDefinition(source.document, {
        ...original.definition,
        filter: first ? { ...first, and } : undefined,
      });
      if ('dataSourceId' in resolved) definition = { ...resolved, filterIds: undefined };
    }
    if (sourceDataSource.id !== targetDataSource.id) {
      const [sourceMetadata, targetMetadata] = await Promise.all([
        loadQueryMetadata(sourceDataSource.id, source.document.workspaceId),
        loadQueryMetadata(targetDataSource.id, target.document.workspaceId),
      ]);
      try {
        definition = remapWidgetDefinition(
          definition,
          sourceMetadata,
          targetDataSource.id,
          targetMetadata,
        );
      } catch (error) {
        throw new ApiError(
          400,
          'canonical_field_missing',
          error instanceof Error ? error.message : 'The target datasource is not compatible.',
        );
      }
    }
  }
  return addWidget({
    action: 'addWidget',
    dashboardId: target.document.id,
    pageId: request.pageId,
    definition,
    width: original.layout.width,
    height: original.layout.height,
  });
}

function summary(row: {
  id: string;
  name: string;
  document: unknown;
  updatedAt: string;
  role?: string;
}) {
  const stored = dashboardDocumentSchema.parse(row.document);
  const document = row.role === 'viewer' ? viewerDocument(stored) : stored;
  return {
    id: row.id,
    name: row.name,
    widgetCount: dashboardWidgets(document).length,
    dataSourceIds: [
      ...new Set(
        dashboardWidgets(document).flatMap((widget) =>
          'dataSourceId' in widget.definition ? [widget.definition.dataSourceId] : [],
        ),
      ),
    ],
    updatedAt: row.updatedAt,
  };
}

function assertSingleDateControl(
  document: DashboardDocument,
  definition: WidgetDefinition,
  replacingWidgetId?: string,
) {
  if (
    definition.type === 'dateControl' &&
    dashboardWidgets(document).some(
      (widget) => widget.id !== replacingWidgetId && widget.definition.type === 'dateControl',
    )
  )
    throw new ApiError(
      400,
      'date_control_exists',
      'A dashboard can contain only one date control.',
    );
}

export function withDateControlDefault(definition: WidgetDefinition): WidgetDefinition {
  return definition.type === 'dateControl' && !definition.defaultDateRange
    ? { ...definition, defaultDateRange: yearToDateRange }
    : definition;
}

import { placePage, publishedPages } from '#/domain/dashboard-pages';
import { apiRequestSchema } from '#/api/contracts';
import { datasourceProviders } from '#/data/providers/catalog';
import { restack } from '#/domain/layout';
import type { Page, Route } from '@playwright/test';
import type { DatasourceDescription } from '#/domain/datasource-fields';
import type { ImageAsset } from '#/domain/image-assets';
import type { DatasourceCachePolicy, DashboardDocument, DashboardWidget } from '#/domain/schema';

const fixedRange = {
  startDate: { fixed: '2026-08-01' },
  endDate: { fixed: '2026-08-31' },
};

function widget(
  id: string,
  layout: DashboardWidget['layout'],
  definition: DashboardWidget['definition'],
): DashboardWidget {
  return { id, layout, definition, revision: crypto.randomUUID(), definitionHash: `hash_${id}` };
}

export const dataSourceId = 'src_reporting';

export function buildDashboard(): DashboardDocument {
  return {
    id: 'dash_demo',
    workspaceId: 'ws_demo',
    name: 'Client weekly',
    schemaVersion: 3,
    timezone: 'Europe/Berlin',
    defaultDateRange: fixedRange,
    columns: 12,

    createdBy: 'user_demo',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    pages: [
      {
        id: 'page_overview',
        name: 'Overview',
        hidden: false,
        canvasRows: 10,
        widgets: [
          widget('w_date', { x: 0, y: 0, width: 4, height: 2 }, { type: 'dateControl' }),
          widget(
            'w_platform',
            { x: 4, y: 0, width: 4, height: 2 },
            {
              type: 'control',
              dataSourceId,
              fieldId: 'f_platform',
              userDefinedName: 'Platform',
              allowMultiple: true,
            },
          ),
          widget(
            'w_spend',
            { x: 0, y: 2, width: 4, height: 3 },
            {
              type: 'scorecard',
              title: 'Media spend',
              dataSourceId,
              dateRangeFieldId: 'f_date',
              metric: {
                source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
                dataType: 'currency',
              },
            },
          ),
          widget(
            'w_campaigns',
            { x: 4, y: 2, width: 8, height: 5 },
            {
              type: 'table',
              title: 'Campaigns',
              dataSourceId,
              dateRangeFieldId: 'f_date',
              dimensions: [{ fieldId: 'f_campaign' }],
              metrics: [
                {
                  source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
                  dataType: 'currency',
                },
              ],
              resultLimit: { mode: 'top', amount: 10 },
            },
          ),
        ],
      },
    ],
  };
}

const fields = [
  {
    id: 'f_campaign',
    label: 'Campaign',
    canonicalName: 'campaign',
    role: 'dimension',
    semanticType: 'text',
    columnName: 'Campaign',
  },
  {
    id: 'f_platform',
    label: 'Platform',
    canonicalName: 'platform',
    role: 'dimension',
    semanticType: 'text',
    columnName: 'Platform',
  },
  {
    id: 'f_date',
    label: 'Date start',
    canonicalName: 'date_start',
    role: 'dimension',
    semanticType: 'date',
    columnName: 'DateStart',
  },
  {
    id: 'f_spend',
    label: 'Media cost',
    canonicalName: 'media_cost',
    role: 'metric',
    semanticType: 'currency',
    columnName: 'MediaCost',
    defaultAggregation: 'sum',
  },
  {
    id: 'f_impressions',
    label: 'Impressions',
    canonicalName: 'impressions',
    role: 'metric',
    semanticType: 'count',
    columnName: 'Impressions',
    defaultAggregation: 'sum',
  },
];

const calculatedFields = [
  {
    id: 'calc_vtr',
    canonicalName: 'vtr',
    label: 'VTR',
    expression: 'impressions / 100',
    role: 'metric',
    semanticType: 'ratio',
    defaultAggregation: 'average' as string | null,
    description: null as string | null,
  },
];

const location = { kind: 'object', key: 'ws/demo/report.csv', format: 'csv' } as const;

const description = () => ({
  id: dataSourceId,
  name: 'Reporting example',
  location,
  cachePolicy: { mode: 'default' } as DatasourceCachePolicy,
  defaultCacheTtlSeconds: 86_400,
  fields: fields.map((field) => ({ ...field })),
  calculatedFields: calculatedFields.map((field) => ({ ...field })),
  libraryMetrics: [] as DatasourceDescription['libraryMetrics'],
});

interface MockOptions {
  role?: 'admin' | 'editor' | 'viewer';
  isAdmin?: boolean;
}

/**
 * Serves the signed-in API surface from an in-memory dashboard so mobile and keyboard
 * behaviour can be exercised against the real routes without a Clerk session.
 */
export async function mockYresonanceApi(page: Page, options: MockOptions = {}) {
  const state = {
    dashboard: buildDashboard(),
    source: description(),
    additionalSources: [] as { id: string; name: string; dialect: string }[],
    sharing: { links: [] as { token: string; url: string }[], grants: [] },
    nextWidget: 0,
    duplicateRequests: [] as unknown[],
    assets: [] as ImageAsset[],
    // Other editors and the widgets they hold, as a heartbeat reports them. Tests fill these in.
    presence: {
      editors: [] as Array<{ userId: string; name: string; imageUrl: null; color: string }>,
      locks: [] as Array<{ widgetId: string; userId: string; name: string; color: string }>,
      claims: [] as string[][],
    },
    undoRequests: [] as Array<'undo' | 'redo'>,
    undoResult: { result: 'empty', undoDepth: 0, redoDepth: 0 } as {
      result: 'applied' | 'dropped' | 'empty';
      message?: string;
      undoDepth: number;
      redoDepth: number;
    },
  };
  const ok = (route: Route, data: unknown) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data }),
    });

  await page.route('**/api/yresonance', async (route) => {
    const request = apiRequestSchema.parse(route.request().postDataJSON());
    const targetPage =
      state.dashboard.pages.find((page) =>
        'pageId' in request && request.pageId
          ? page.id === request.pageId
          : 'widgetId' in request && page.widgets.some((widget) => widget.id === request.widgetId),
      ) ?? state.dashboard.pages[0]!;
    switch (request.action) {
      case 'addPage': {
        const result = placePage(
          state.dashboard.pages,
          {
            id: `page_${state.dashboard.pages.length}`,
            name: request.name!,
            hidden: request.hidden ?? false,
            canvasRows: 10,
            widgets: [],
          },
          request.parentId,
        );
        if (!result.pages) throw new Error(result.error);
        state.dashboard.pages = result.pages;
        return ok(route, state.dashboard);
      }
      case 'updatePage': {
        const parentId =
          request.parentId === undefined ? targetPage.parentId : (request.parentId ?? undefined);
        if (parentId !== targetPage.parentId || request.position !== undefined) {
          const result = placePage(state.dashboard.pages, targetPage, parentId, request.position);
          if (!result.pages) throw new Error(result.error);
          state.dashboard.pages = result.pages;
        }
        const updated = state.dashboard.pages.find((item) => item.id === targetPage.id)!;
        updated.filterIds = request.filterIds ?? targetPage.filterIds;
        updated.name = request.name ?? targetPage.name;
        updated.hidden = request.hidden ?? targetPage.hidden;
        return ok(route, state.dashboard);
      }
      case 'removePage': {
        state.dashboard.pages = state.dashboard.pages
          .filter((page) => page.id !== request.pageId)
          .map((page) =>
            page.parentId === request.pageId ? { ...page, parentId: targetPage.parentId } : page,
          );
        return ok(route, state.dashboard);
      }
      case 'moveWidget': {
        const original = state.dashboard.pages
          .flatMap((page) => page.widgets)
          .find((widget) => widget.id === request.widgetId)!;
        const moved = { ...original, layout: request.placement as DashboardWidget['layout'] };
        state.dashboard.pages.forEach((page) => {
          page.widgets =
            page === targetPage && page.widgets.includes(original)
              ? page.widgets.map((widget) => (widget === original ? moved : widget))
              : page.widgets.filter((widget) => widget !== original);
        });
        if (!targetPage.widgets.includes(moved)) targetPage.widgets.push(moved);
        if (request.stacking)
          targetPage.widgets = restack(targetPage.widgets, moved.id, request.stacking);
        return ok(route, moved);
      }
      case 'updateDashboard':
        if (request.saveFilter)
          state.dashboard.filterLibrary = [
            ...(state.dashboard.filterLibrary ?? []).filter((f) => f.id !== request.saveFilter?.id),
            { ...request.saveFilter, revision: crypto.randomUUID() },
          ];
        state.dashboard = {
          ...state.dashboard,
          name: request.name ?? state.dashboard.name,
          theme: request.theme ?? state.dashboard.theme,
        };
        return ok(route, state.dashboard);
      case 'trackPageView':
        return ok(route, { pageId: request.pageId });
      case 'bootstrap':
        return ok(route, {
          workspace: { id: 'ws_demo', name: 'Demo workspace' },
          isAdmin: options.isAdmin ?? true,
          isEditor: (options.isAdmin ?? true) || (options.role ?? 'editor') !== 'viewer',
          dashboards: [
            {
              id: state.dashboard.id,
              name: state.dashboard.name,
              canEdit: (options.role ?? 'editor') !== 'viewer',
              dataSourceIds: [dataSourceId],
              updatedAt: state.dashboard.updatedAt,
            },
          ],
          dataSources: [
            { id: dataSourceId, name: state.source.name },
            { id: 'src_client_b', name: 'Client B reporting' },
          ],
        });
      case 'listDashboards':
        return ok(route, [{ id: state.dashboard.id, name: state.dashboard.name }]);
      case 'getSharedDashboard':
      case 'getDashboard':
        for (const page of state.dashboard.pages) {
          for (const item of page.widgets) item.revision ??= crypto.randomUUID();
        }
        return ok(route, {
          dashboard:
            options.role === 'viewer' || request.action === 'getSharedDashboard'
              ? { ...state.dashboard, pages: publishedPages(state.dashboard.pages) }
              : state.dashboard,
          role: options.role ?? 'editor',
          dataSources: [
            { id: dataSourceId, name: state.source.name, dialect: 'duckdb' },
            ...state.additionalSources,
          ],
          // Matches the server, which only lists the images the dashboard shows.
          assets: state.assets.filter(
            (asset) =>
              [
                state.dashboard.theme?.header?.logo?.assetId,
                state.dashboard.theme?.header?.logo?.darkAssetId,
              ].includes(asset.id) ||
              state.dashboard.pages.some((page) =>
                page.widgets.some(
                  ({ definition }) =>
                    definition.type === 'image' &&
                    (definition.assetId === asset.id || definition.darkAssetId === asset.id),
                ),
              ),
          ),
          // Matches the server: builder refreshes opt out of the sharing payload.
          ...(request.action === 'getDashboard' && request.includeSharing === false
            ? {}
            : { sharing: state.sharing }),
        });
      case 'listDataSources':
        return ok(route, [
          {
            id: dataSourceId,
            name: state.source.name,
            location,
            fieldCount: state.source.fields.length,
            updatedAt: '2026-08-01T00:00:00.000Z',
          },
        ]);
      case 'describeDatasource':
        return ok(route, state.source);
      case 'updateDatasource':
        if (request.name) state.source.name = request.name;
        if (request.cachePolicy) state.source.cachePolicy = request.cachePolicy;
        return ok(route, state.source);
      case 'getSharedDashboard':
        return ok(route, { dashboard: state.dashboard });
      case 'updateFieldMetadata':
        state.source = {
          ...state.source,
          fields: state.source.fields.map((field) =>
            field.columnName === request.columnName
              ? {
                  ...field,
                  ...request.patch,
                  defaultAggregation: request.patch.defaultAggregation ?? field.defaultAggregation,
                }
              : field,
          ),
        };
        return ok(route, { ok: true });
      // The dialogs compile formulas locally too, so a permissive stub still exercises the rules.
      case 'validateCalculatedField':
      case 'validateMetricExpression':
        return ok(route, { valid: true, type: 'number', identifiers: ['impressions'] });
      case 'upsertCalculatedField': {
        const existing = state.source.calculatedFields.find((field) => field.id === request.id);
        const persisted = {
          id: existing?.id ?? `calc_${Date.now()}`,
          canonicalName:
            existing?.canonicalName ??
            request.canonicalName ??
            request.name.toLowerCase().replaceAll(' ', '_'),
          label: request.name,
          expression: request.expression,
          formulaDialect: request.formulaDialect,
          role: request.role,
          semanticType: request.semanticType,
          defaultAggregation: request.defaultAggregation ?? null,
          description: request.description ?? null,
        };
        state.source = {
          ...state.source,
          calculatedFields: existing
            ? state.source.calculatedFields.map((field) =>
                field.id === existing.id ? persisted : field,
              )
            : [...state.source.calculatedFields, persisted],
        };
        return ok(route, persisted);
      }
      case 'suggestFilterValues':
      case 'getControlOptions':
        return ok(route, { values: ['FB', 'IG', 'TikTok'] });
      case 'getDataAvailability':
        return ok(route, { through: '2026-10-28' });
      case 'queryWidget':
        return ok(route, {
          rows: [
            { dimension_1: 'Spring sale', metric_1: 1234.5 },
            { dimension_1: 'Always on', metric_1: 987.25 },
          ],
          columns: [
            { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
            { key: 'metric_1', label: 'Media cost', kind: 'metric', dataType: 'currency' },
          ],
          hasMore: false,
        });
      case 'addWidget': {
        state.nextWidget += 1;
        const added = widget(
          `w_added_${state.nextWidget}`,
          { x: 0, y: 20, width: request.width ?? 4, height: request.height ?? 3 },
          request.definition!,
        );
        state.dashboard = {
          ...state.dashboard,
          pages: state.dashboard.pages.map((page) =>
            page.id === targetPage.id
              ? {
                  ...page,
                  widgets: [...targetPage.widgets, added],
                  canvasRows: Math.max(
                    targetPage.canvasRows,
                    added.layout.y + added.layout.height + 2,
                  ),
                }
              : page,
          ),
        };
        return ok(route, { widget: added });
      }
      case 'updateWidget': {
        const current = targetPage.widgets.find((item) => item.id === request.widgetId);
        if (current?.revision !== request.baseRevision)
          return route.fulfill({
            status: 409,
            json: {
              ok: false,
              error: { code: 'widget_conflict', message: 'This widget changed.' },
            },
          });
        state.dashboard = {
          ...state.dashboard,
          pages: state.dashboard.pages.map((page) =>
            page.id === targetPage.id
              ? {
                  ...page,
                  widgets: targetPage.widgets.map((item) =>
                    item.id === request.widgetId
                      ? {
                          ...item,
                          definition: request.definition!,
                          revision: crypto.randomUUID(),
                          definitionHash: `hash_${Date.now()}`,
                        }
                      : item,
                  ),
                }
              : page,
          ),
        };
        if (request.libraryMetric) {
          state.source = {
            ...state.source,
            libraryMetrics: [
              ...state.source.libraryMetrics,
              {
                id: `metric_${Date.now()}`,
                canonicalName: request.libraryMetric.name.toLowerCase().replaceAll(' ', '_'),
                description: null,
                ...request.libraryMetric,
              },
            ],
          };
        }
        return ok(route, {
          widget: state.dashboard.pages
            .find((page) => page.id === targetPage.id)
            ?.widgets.find((i) => i.id === request.widgetId),
        });
      }
      case 'updateLayout': {
        const byId = new Map(
          (request.placements ?? []).map((entry) => [entry.widgetId, entry.placement]),
        );
        state.dashboard = {
          ...state.dashboard,
          pages: state.dashboard.pages.map((page) =>
            page.id === targetPage.id
              ? {
                  ...page,
                  canvasRows: request.canvasRows ?? targetPage.canvasRows,
                  widgets: targetPage.widgets.map((item) =>
                    byId.has(item.id) ? { ...item, layout: byId.get(item.id)! } : item,
                  ),
                }
              : page,
          ),
        };
        return ok(route, { ok: true });
      }
      case 'removeWidget':
        state.dashboard = {
          ...state.dashboard,
          pages: state.dashboard.pages.map((page) =>
            page.id === targetPage.id
              ? {
                  ...page,
                  widgets: targetPage.widgets.filter((item) => item.id !== request.widgetId),
                }
              : page,
          ),
        };
        return ok(route, { ok: true });
      case 'duplicateDashboard':
        state.duplicateRequests.push(request);
        return ok(route, { ...state.dashboard, id: 'dash_copy', name: request.name });
      case 'listMetricCatalogues':
        return ok(route, { revision: 0, defaultId: null, catalogues: [] });
      case 'listLibraryMetrics':
        return ok(route, []);
      case 'listAssets':
        return ok(route, { assets: state.assets, uploadLimitBytes: 20_000_000 });
      case 'listR2Objects':
        return ok(route, { objects: [] });
      case 'listDatasourceProviders':
        return ok(route, datasourceProviders);
      case 'syncPresence': {
        const held = new Set(state.presence.locks.map((lock) => lock.widgetId));
        const claims = request.leave ? [] : request.claims;
        state.presence.claims.push(claims);
        const mine = claims.filter((id) => !held.has(id));
        return ok(route, {
          updatedAt: state.dashboard.updatedAt,
          editors: state.presence.editors,
          locks: [
            ...state.presence.locks.map((lock) => ({ ...lock, mine: false, you: false })),
            ...mine.map((widgetId) => ({
              widgetId,
              userId: 'user_demo',
              name: 'You',
              color: '#2563eb',
              mine: true,
              you: true,
            })),
          ],
          refused: claims.filter((id) => held.has(id)),
          joined: false,
        });
      }
      case 'undo':
      case 'redo':
        state.undoRequests.push(request.action);
        return ok(route, state.undoResult);
      case 'listVersions':
        return ok(route, { versions: [] });
      // A blanket success would let a test pass against an action the mock never
      // implemented. Failing loudly points at the missing case instead.
      default:
        return route.fulfill({
          status: 501,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: false,
            error: {
              code: 'mock_action_not_implemented',
              message: `The yresonance API mock does not implement ${request.action}.`,
            },
          }),
        });
    }
  });

  return state;
}

import {
  listMetricCatalogues,
  saveMetricCatalogues,
  applyMetricCatalogue,
} from './metric-catalogues.server';
import { browseDatasource } from './datasource-catalog.server';
import { type ApiRequest } from '#/api/contracts';
import { ApiError } from './errors';
import { recordProductMetric } from '#/observability';
import {
  addPage,
  updatePage,
  removePage,
  pageById,
  bootstrap,
  listDashboards,
  getDashboard,
  getSharedDashboard,
  createDashboard,
  updateDashboard,
  deleteDashboard,
  setDashboardFavorite,
  duplicateDashboard,
  addWidget,
  updateWidget,
  removeWidget,
  moveWidget,
  updateLayout,
  copyWidget,
} from './dashboards.server';
import {
  previewWidget,
  queryWidget,
  explainWidget,
  getControlOptions,
  suggestFilterValues,
  getDataAvailability,
} from './widget-queries.server';
import {
  listDataSources,
  listDatasourceProviders,
  describeDatasource,
  listR2Objects,
  prepareDatasourceUpload,
  removeDatasourceUpload,
  trackDatasourceUpload,
  registerDatasource,
  updateDatasource,
  updateFieldMetadata,
} from './datasources.server';
import {
  listLibraryMetrics,
  upsertCalculatedField,
  validateCalculatedField,
  previewCalculatedFieldValues,
  validateMetricExpression,
  upsertLibraryMetric,
} from './formulas.server';
import { authorizeDashboard } from './dashboard-access.server';
import { shareDashboard } from './sharing.server';
import {
  getVersion,
  listVersions,
  restoreVersion,
  syncPresence,
  undoStep,
} from './collaboration.server';
import { listAssets } from './image-assets.server';
import {
  listDatasourceConnections,
  beginDatasourceConnection,
  disconnectDatasourceConnection,
} from '#/data/google-oauth.server';

export async function executeRequest(request: ApiRequest, signal?: AbortSignal): Promise<unknown> {
  const startedAt = Date.now();
  try {
    const result = await dispatchRequest(request, signal);
    // Heartbeats run every few seconds per open builder; their failures are still logged.
    if (request.action !== 'syncPresence')
      console.info('yresonance.request', {
        action: request.action,
        result: 'success',
        durationMs: Date.now() - startedAt,
        ...safeRequestIdentifiers(request),
      });
    recordLatency(request.action, 'success', Date.now() - startedAt);
    return result;
  } catch (error) {
    console.warn('yresonance.request', {
      action: request.action,
      result: 'error',
      durationMs: Date.now() - startedAt,
      errorCode: error instanceof ApiError ? error.code : 'unexpected_error',
      ...safeRequestIdentifiers(request),
    });
    recordLatency(request.action, 'error', Date.now() - startedAt);
    throw error;
  }
}

async function dispatchRequest(request: ApiRequest, signal?: AbortSignal): Promise<unknown> {
  switch (request.action) {
    case 'browseDatasource':
      return browseDatasource(request);
    case 'listDatasourceConnections':
      return listDatasourceConnections(request.provider, request.dataSourceId);
    case 'beginDatasourceConnection':
      return beginDatasourceConnection(request);
    case 'disconnectDatasourceConnection':
      return disconnectDatasourceConnection(request.connectionId);
    case 'addPage':
      return addPage(request);
    case 'updatePage':
      return updatePage(request);
    case 'removePage':
      return removePage(request);
    case 'trackPageView': {
      const access = await authorizeDashboard(request.dashboardId, 'viewer', request.shareToken);
      const page = pageById(access.document, request.pageId);
      recordProductMetric('dashboard_page_view', {
        index: access.document.workspaceId,
        labels: [access.document.id, page.id, access.role],
      });
      return { pageId: page.id };
    }
    case 'bootstrap':
      return bootstrap();
    case 'listDashboards':
      return listDashboards();
    case 'getDashboard':
      return getDashboard(request.dashboardId, request.shareToken, request.includeSharing);
    case 'getSharedDashboard':
      return getSharedDashboard(request.shareToken);
    case 'createDashboard':
      return createDashboard(request);
    case 'updateDashboard':
      return updateDashboard(request);
    case 'deleteDashboard':
      return deleteDashboard(request.dashboardId);
    case 'setDashboardFavorite':
      return setDashboardFavorite(request);
    case 'duplicateDashboard':
      return duplicateDashboard(request);
    case 'addWidget':
      return addWidget(request);
    case 'updateWidget':
      return updateWidget(request);
    case 'removeWidget':
      return removeWidget(request);
    case 'moveWidget':
      return moveWidget(request);
    case 'updateLayout':
      return updateLayout(request);
    case 'copyWidget':
      return copyWidget(request);
    case 'previewWidget':
      return previewWidget(request);
    case 'exportExcel': {
      const { exportExcel } = await import('./workbook.server');
      return exportExcel(request, signal);
    }
    case 'queryWidget':
      return queryWidget(
        request.dashboardId,
        request.widgetId,
        request.controlState,
        request.shareToken,
        request.page,
        request.refresh,
        request.drillPath,
        request.sort,
      );
    case 'explainWidget':
      return explainWidget(request.dashboardId, request.widgetId, request.shareToken);
    case 'suggestFilterValues':
      return suggestFilterValues(request);
    case 'getControlOptions':
      return getControlOptions(
        request.dashboardId,
        request.controlId,
        request.search,
        request.shareToken,
      );
    case 'getDataAvailability':
      return getDataAvailability(
        request.dashboardId,
        request.pageId,
        request.shareToken,
        request.refresh,
      );
    case 'listDatasourceProviders':
      return listDatasourceProviders();
    case 'syncPresence':
      return syncPresence(request);
    case 'listVersions':
      return listVersions(request.dashboardId);
    case 'getVersion':
      return getVersion(request);
    case 'restoreVersion':
      return restoreVersion(request);
    case 'undo':
    case 'redo':
      return undoStep(request);
    case 'listAssets':
      return listAssets(request.dashboardId);
    case 'listDataSources':
      return listDataSources();
    case 'listMetricCatalogues':
      return listMetricCatalogues();
    case 'saveMetricCatalogues':
      return saveMetricCatalogues(request.settings);
    case 'applyMetricCatalogue':
      return applyMetricCatalogue(request);
    case 'listLibraryMetrics':
      return listLibraryMetrics();
    case 'describeDatasource':
      return describeDatasource(request.dataSourceId, request.dashboardId, request.shareToken);
    case 'listR2Objects':
      return listR2Objects(request.prefix, request.cursor);
    case 'prepareDatasourceUpload':
      return prepareDatasourceUpload(request);
    case 'removeDatasourceUpload':
      return removeDatasourceUpload(request);
    case 'trackDatasourceUpload':
      return trackDatasourceUpload(request);
    case 'updateDatasource':
      return updateDatasource(request);
    case 'registerDatasource':
      return registerDatasource(request);
    case 'updateFieldMetadata':
      return updateFieldMetadata(request);
    case 'upsertCalculatedField':
      return upsertCalculatedField(request);
    case 'validateCalculatedField':
      return validateCalculatedField(request);
    case 'previewCalculatedFieldValues':
      return previewCalculatedFieldValues(request);
    case 'validateMetricExpression':
      return validateMetricExpression(request);
    case 'upsertLibraryMetric':
      return upsertLibraryMetric(request);
    case 'shareDashboard':
      return shareDashboard(request);
  }
}

function recordLatency(
  action: ApiRequest['action'],
  result: 'success' | 'error',
  durationMs: number,
) {
  const event = dashboardSaveActions.has(action)
    ? 'dashboard_save'
    : action === 'previewWidget'
      ? 'dashboard_preview'
      : action === 'queryWidget'
        ? 'widget_query'
        : undefined;
  if (!event) return;
  console.info(`yresonance.${event}`, { action, result, durationMs });
  recordProductMetric(event, { labels: [action, result], numbers: [durationMs] });
}

const dashboardSaveActions = new Set<ApiRequest['action']>([
  'addPage',
  'updatePage',
  'removePage',
  'createDashboard',
  'updateDashboard',
  'duplicateDashboard',
  'addWidget',
  'updateWidget',
  'removeWidget',
  'moveWidget',
  'updateLayout',
  'copyWidget',
  'restoreVersion',
  'undo',
  'redo',
]);

function safeRequestIdentifiers(request: ApiRequest) {
  return {
    ...('dashboardId' in request ? { dashboardId: request.dashboardId } : {}),
    ...('widgetId' in request ? { widgetId: request.widgetId } : {}),
    ...('dataSourceId' in request ? { dataSourceId: request.dataSourceId } : {}),
  };
}

export { validateControlState } from './widget-queries.server';

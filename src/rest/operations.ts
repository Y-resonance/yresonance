import type { ApiRequest } from '#/api/contracts';
import { readActions } from '../api/permissions.ts';

export const operations = [
  'updateDashboard',
  'setDashboardFavorite',
  'addPage',
  'updatePage',
  'removePage',
  'addWidget',
  'updateWidget',
  'removeWidget',
  'moveWidget',
  'updateLayout',
  'copyWidget',
  'previewWidget',
  'exportExcel',
  'queryWidget',
  'explainWidget',
  'suggestFilterValues',
  'getControlOptions',
  'getDataAvailability',
  'listVersions',
  'getVersion',
  'restoreVersion',
  'listAssets',
  'listDataSources',
  'listDatasourceProviders',
  'browseDatasource',
  'listLibraryMetrics',
  'describeDatasource',
  'listR2Objects',
  'prepareDatasourceUpload',
  'removeDatasourceUpload',
  'registerDatasource',
  'listDatasourceConnections',
  'disconnectDatasourceConnection',
  'updateDatasource',
  'updateFieldMetadata',
  'validateCalculatedField',
  'previewCalculatedFieldValues',
  'upsertCalculatedField',
  'validateMetricExpression',
  'upsertLibraryMetric',
  'shareDashboard',
] as const satisfies readonly ApiRequest['action'][];

export const routes = [
  ['GET', '/dashboards', 'listDashboards'],
  ['POST', '/dashboards', 'createDashboard'],
  ['POST', '/dashboards/validate', 'validateDashboard'],
  ['GET', '/dashboards/{id}', 'getDashboard'],
  ['PUT', '/dashboards/{id}', 'replaceDashboard'],
  ['DELETE', '/dashboards/{id}', 'deleteDashboard'],
  ['POST', '/dashboards/{id}/duplicate', 'duplicateDashboard'],
  ['PUT', '/dashboards/{id}/assets', 'uploadAsset'],
  ['GET', '/dashboards/{id}/assets/{assetId}', 'getAsset'],
  ['PUT', '/uploads/{key}', 'uploadData'],
  ...operations.map((action) => ['POST', '/operations/' + action, action] as const),
] as const;
export type Operation = (typeof routes)[number][2];

export function isRead(operation: Operation) {
  switch (operation) {
    case 'getAsset':
      return true;
    case 'replaceDashboard':
    case 'uploadData':
    case 'uploadAsset':
    case 'validateDashboard':
      return false;
    default:
      return readActions.has(operation);
  }
}

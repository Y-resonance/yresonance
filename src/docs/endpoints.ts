import { routes, isRead, type Operation } from '../rest/operations.ts';

const catalog = {
  discover: [
    'General',
    'Get instance settings',
    'Check available authentication methods, scopes and request limits.',
  ],
  listDashboards: [
    'Dashboards',
    'List dashboards',
    'Browse dashboards you can access. Pass nextCursor as cursor to fetch the next page.',
  ],
  getDashboard: [
    'Dashboards',
    'Get a dashboard',
    'Read the visible definition, revision and your access to a dashboard.',
  ],
  createDashboard: [
    'Dashboards',
    'Create a dashboard',
    'Create a report from a version 1 dashboard definition. Reuse the same idempotency key when retrying the same request.',
  ],
  validateDashboard: [
    'Dashboards',
    'Validate a dashboard',
    'Check a dashboard definition without saving it.',
  ],
  updateDashboard: [
    'Dashboards',
    'Update a dashboard',
    'Change dashboard settings without replacing the full definition.',
  ],
  replaceDashboard: [
    'Dashboards',
    'Replace a dashboard',
    'Write a complete definition. Send the quoted revision from the last read to avoid overwriting changes.',
  ],
  duplicateDashboard: [
    'Dashboards',
    'Duplicate a dashboard',
    'Copy a dashboard under a new name, optionally remapping its data sources.',
  ],
  setDashboardFavorite: [
    'Dashboards',
    'Star a dashboard',
    'Set or clear the star for the current user.',
  ],
  shareDashboard: ['Dashboards', 'Share a dashboard', 'Manage sharing links and access grants.'],
  deleteDashboard: ['Dashboards', 'Delete a dashboard', 'Remove the specified dashboard.'],
  addPage: ['Pages', 'Add a page', 'Create a page in the dashboard.'],
  updatePage: ['Pages', 'Update a page', 'Change page settings such as the name or visibility.'],
  removePage: ['Pages', 'Remove a page', 'Remove a page and its widgets.'],
  addWidget: ['Widgets', 'Add a widget', 'Place a new widget on a dashboard page.'],
  updateWidget: ['Widgets', 'Update a widget', 'Edit an existing widget definition.'],
  copyWidget: ['Widgets', 'Copy a widget', 'Create a copy of an existing widget.'],
  moveWidget: ['Widgets', 'Move a widget', 'Change the placement of a widget.'],
  updateLayout: ['Widgets', 'Update layout', 'Apply grid placements to dashboard widgets.'],
  removeWidget: ['Widgets', 'Remove a widget', 'Delete a widget from the dashboard.'],
  queryWidget: [
    'Queries and exports',
    'Query a widget',
    'Run a saved widget query with controls and pagination.',
  ],
  previewWidget: [
    'Queries and exports',
    'Preview a widget',
    'Query a proposed widget before saving it.',
  ],
  explainWidget: [
    'Queries and exports',
    'Explain a widget',
    'Inspect the definitions and available SQL behind a widget.',
  ],
  suggestFilterValues: [
    'Queries and exports',
    'Suggest filter values',
    'Find possible values for a filter.',
  ],
  getControlOptions: [
    'Queries and exports',
    'Get control options',
    'List available values for a dashboard control.',
  ],
  getDataAvailability: [
    'Queries and exports',
    'Get data availability',
    'Check how far the available data extends.',
  ],
  exportExcel: ['Queries and exports', 'Export to Excel', 'Download an Excel workbook.'],
  listVersions: ['Versions', 'List versions', 'Browse the saved versions of a dashboard.'],
  getVersion: ['Versions', 'Get a version', 'Read a previous dashboard definition.'],
  restoreVersion: [
    'Versions',
    'Restore a version',
    'Apply a saved version to the current dashboard.',
  ],
  listAssets: ['Assets', 'List assets', 'Browse uploaded images and check the upload limit.'],
  uploadAsset: ['Assets', 'Upload an asset', 'Send the image bytes as the request body.'],
  getAsset: ['Assets', 'Get an asset', 'Download an image used by a dashboard.'],
  listDataSources: ['Data sources', 'List data sources', 'Find the IDs of available data sources.'],
  describeDatasource: [
    'Data sources',
    'Describe a data source',
    'Inspect fields, calculated fields and library metrics.',
  ],
  listDatasourceProviders: [
    'Data sources',
    'List providers',
    'Discover configured data source providers.',
  ],
  browseDatasource: [
    'Data sources',
    'Browse a data source',
    'Explore entries available through a provider.',
  ],
  listR2Objects: ['Data sources', 'List R2 objects', 'Browse stored objects by key.'],
  registerDatasource: [
    'Data sources',
    'Register a data source',
    'Register a location for use in dashboard queries.',
  ],
  updateDatasource: [
    'Data sources',
    'Update a data source',
    'Change the settings of a registered data source.',
  ],
  updateFieldMetadata: [
    'Data sources',
    'Update field metadata',
    'Edit how the data source describes a field.',
  ],
  listDatasourceConnections: [
    'Data sources',
    'List connections',
    'Check the status of provider connections.',
  ],
  disconnectDatasourceConnection: [
    'Data sources',
    'Disconnect a provider',
    'Disconnect a data source connection.',
  ],
  prepareDatasourceUpload: [
    'Uploads',
    'Prepare an upload',
    'Obtain an upload URL, storage key and cleanup token.',
  ],
  uploadData: [
    'Uploads',
    'Upload data',
    'Send raw file bytes to the URL returned by prepareDatasourceUpload.',
  ],
  removeDatasourceUpload: [
    'Uploads',
    'Remove an upload',
    'Clean up an unused file with its cleanup token.',
  ],
  validateCalculatedField: [
    'Fields and metrics',
    'Validate a field',
    'Check a calculated field expression before saving.',
  ],
  previewCalculatedFieldValues: [
    'Fields and metrics',
    'Preview field values',
    'Sample the results of a calculated field.',
  ],
  upsertCalculatedField: [
    'Fields and metrics',
    'Save a calculated field',
    'Create or update a calculated field.',
  ],
  listLibraryMetrics: ['Fields and metrics', 'List library metrics', 'Browse reusable metrics.'],
  validateMetricExpression: [
    'Fields and metrics',
    'Validate a metric',
    'Check an aggregate expression before saving.',
  ],
  upsertLibraryMetric: [
    'Fields and metrics',
    'Save a library metric',
    'Create or update a reusable metric.',
  ],
} satisfies Record<Operation | 'discover', [string, string, string]>;

export const restSlug = 'integrations/rest';
const allRoutes = [['GET', '/', 'discover'], ...routes] as const;
export const endpoints = (Object.keys(catalog) as (keyof typeof catalog)[]).map((id) => {
  const [method, path] = allRoutes.find((route) => route[2] === id)!;
  const [group, title, description] = catalog[id];
  const access = id === 'discover' ? 'Public' : isRead(id) ? 'Read' : 'Edit';
  return { method, path, id, group, title, description, access, slug: restSlug + '/' + id };
});
export type Endpoint = (typeof endpoints)[number];
export const groups = Array.from(new Set(endpoints.map((item) => item.group)), (group) => ({
  group,
  items: endpoints.filter((item) => item.group === group),
}));

## Quickstart

Start with [Authentication](/docs/integrations/rest/authentication) to create a personal token or set up OAuth. If you run the instance, see [REST deployment](/docs/integrations/rest/deployment).

Set `BASE` to your instance origin and `TOKEN` to a personal token or OAuth access token. Send credentials only to that instance over HTTPS.

```sh
curl -fsS "$BASE/v1"
curl -fsS -H "Authorization: Bearer $TOKEN" "$BASE/v1/dashboards"
```

Discovery returns the canonical resource, issuer, read and edit scopes and authentication options. A 404 means REST is disabled. Read allows discovery, queries and exports. Edit also allows creation, changes, deletion, sharing, restore and datasource and metric management. Your workspace role, grants and provider permissions still apply.

## Reference

Choose an operation to inspect its parameters, permissions and JSON schema. Download the [OpenAPI 3.1 contract](/docs/openapi.json). Send JSON objects to named operations, including `{}` when there are no arguments. Success returns `data` except for binary downloads and upload acknowledgements.

## Build a report

Run this example with Node 22 or later as `node report.mjs`. Set `BASE`, an edit `TOKEN` and a unique `RUN_ID` for this dashboard. It uploads a CSV, registers it, discovers field IDs and builds a report. Requires the DuckDB file provider. For an existing source, start with `listDataSources` and `describeDatasource`. After a timeout retry only the failed step with the same inputs.

```js
const { BASE, TOKEN, RUN_ID } = process.env;
if (!BASE || !TOKEN || !RUN_ID) throw Error('Set BASE, TOKEN and RUN_ID');
const auth = { Authorization: 'Bearer ' + TOKEN };
async function api(path, body, headers = {}, method = body ? 'POST' : 'GET') {
  const res = await fetch(BASE + '/v1/' + path, {
    method,
    headers: { ...auth, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw Error(JSON.stringify(result.error));
  return result.data;
}
const op = (name, body, headers) => api('operations/' + name, body, headers);
const csv = 'day,revenue\n2026-01-01,32\n2026-01-02,19\n';
const upload = await op('prepareDatasourceUpload', {
  fileName: 'sales.csv',
  format: 'csv',
  fileSize: Buffer.byteLength(csv),
});
const url = new URL(upload.uploadUrl, BASE);
if (url.origin !== new URL(BASE).origin) throw Error('Check upload origin');
const put = await fetch(url, { method: 'PUT', headers: auth, body: csv });
if (!put.ok) throw Error('Upload failed');
const source = await op('registerDatasource', {
  name: 'Sales ' + RUN_ID,
  location: { kind: 'object', key: upload.key, format: 'csv' },
  cleanupToken: upload.cleanupToken,
});
const { fields } = await op('describeDatasource', { dataSourceId: source.id });
const field = (name) => fields.find((f) => f.columnName === name).id;
const definition = {
  type: 'scorecard',
  title: 'Revenue',
  dataSourceId: source.id,
  dateRangeFieldId: field('day'),
  metric: {
    source: { kind: 'field', fieldId: field('revenue'), aggregation: 'sum' },
    dataType: 'currency',
  },
};
const report = {
  version: 1,
  name: 'Weekly sales',
  defaultDateRange: { startDate: { fixed: '2026-01-01' }, endDate: { fixed: '2026-01-02' } },
  pages: [
    {
      id: 'main',
      name: 'Overview',
      widgets: [{ id: 'sales', layout: { x: 0, y: 0, width: 4, height: 3 }, definition }],
    },
  ],
};
await api('dashboards/validate', report);
const saved = await api('dashboards', report, { 'Idempotency-Key': RUN_ID });
console.log(saved.id, saved.url, saved.revision);
const path = 'dashboards/' + saved.id;
const current = await api(path);
const widget = current.definition.pages[0].widgets[0];
const edited = await op('updateWidget', {
  dashboardId: saved.id,
  widgetId: widget.id,
  baseRevision: widget.revision,
  definition: { ...widget.definition, title: 'Total revenue' },
});
await api(
  path,
  { ...edited.definition, name: 'Sales' },
  {
    'Idempotency-Key': RUN_ID + '-rename',
    'If-Match': JSON.stringify(edited.revision),
  },
  'PUT',
);
```

Omit pages at creation for an empty Overview. Use addPage, addWidget and updateLayout incrementally. A widget update replaces one complete widget definition. Read the latest widget first and preserve unrelated properties. Page and widget IDs must be unique within the dashboard. Layout uses 12 columns, zero-based x and y, and at least 10 canvas rows. The last widget paints on top.

## Conflicts and limits

Use a fresh Idempotency-Key (1 to 200 characters) for creation, duplication and replacement. Reuse it with the same identity, method, path, body and revision after a timeout. The original receipt is returned while the dashboard remains accessible. A different request with that key returns 409. GET returns an ETag. Send that quoted value in If-Match for PUT, and optionally for DELETE, duplication and targeted edits. PUT without it returns 428. After 409 reload and reconcile. After 423 wait for the other editor and read again. For other writes check state before retrying. Back off on 429 and 503.

JSON is limited to 1 MiB. Validation failures return 400 with `error.code`, `message` and field issues where available. Dashboard lists accept `limit` (1 to 100, default 50) and `cursor` from `nextCursor`. Object and provider listings use their own cursor. Query pages start at zero. Other lists return all accessible entries. Upload CSV or Parquet with Content-Length up to 100 MB. Images default to 20 MB or the operator limit. Query limits depend on the provider.

## Coverage and compatibility

REST covers saved builder edits, queries, drill paths, Excel, sharing, history, assets and provider operations. Discover providers with listDatasourceProviders. Connect Google interactively in the app first. Use listDatasourceConnections and browseDatasource with your own connection. Remote MCP has a smaller tool catalog. Browser sessions own presence, lock claims, undo, redo, navigation, local selections, sign-in, provider consent and UI telemetry. REST respects existing locks.

Treat v1 fields as stable. Accept additional response properties. Breaking changes require a new version and a published migration guide. Deprecated operations stay documented through their announced sunset.

## How yresonance uses WebMCP

Each page registers tools through `document.modelContext.registerTool()`, scoped to what the page
shows and what the signed-in user may do. Tools are unregistered through an `AbortSignal` when the
page changes. The UI keeps working in browsers without WebMCP.

Tools are generic on purpose. `addWidget`, `updateWidget`, `moveWidget`, and `updateLayout` cover
every widget type, so the agent composes them instead of learning one tool per feature. Each tool's
input schema is generated from the same Zod contract the app's own API uses, so the agent and the
GUI go through one validated path. Ids the page already knows, like the open dashboard, are
filled in by the page and removed from the schema the agent sees. The registered action,
dashboard ID, and share context are fixed by the page even when tool arguments contain those keys.

Dashboard tools run alongside the open editor. Reading or editing through a tool keeps the builder
and its history controls visible. Viewer mode keeps read tools available and removes dashboard writes.

For `updateWidget`, pass the widget’s `revision` from `getDashboard` as `baseRevision`. If another
edit landed first, the server returns `widget_conflict`. Read the dashboard again and apply just the
intended edit to the latest definition before retrying.

Editors can read `filterLibrary` from `getDashboard`. Use `updateDashboard.saveFilter` with
`id`, `name`, `dataSourceId`, `connector` and `conditions`. For edits, include the filter’s current
`revision` from `getDashboard`. A stale edit returns a conflict. Each group's `connector` is
`"and"` (the default) or `"or"`. Every additional group in `and` must also match.
Conditions take `fieldId`, `operator`, optional `exclude` and `value` (an array for `between` or
`in`). Use `literalContains` for ordinary text and `typed: true` for day and numeric comparisons.
Search field values with `suggestFilterValues`. Saving alone changes no attachments.

Use `addPage.parentId` to create a subpage. On `updatePage`, set `parentId` to move the page
and its descendants, or pass `null` to move them to the top level. Positions are zero-based
among siblings. A moved page defaults to the end of its new siblings. Removing a page promotes
its children one level. Draft status and filters apply to each page independently.

For page filters, send the page’s current `filterIds` from `getDashboard` as `baseFilterIds`
(use `[]` if absent) and the desired full list as `filterIds` in `updatePage`. On `filter_conflict`,
read the page again and reapply only the intended change to its latest list.

For widget filters, set the definition’s `filterIds` to the desired list. To promote an inline
filter, copy the entire `filter` into `saveFilter`, preserving all connectors, conditions and
`and` groups. Add a new ID, a name and the widget’s datasource ID. Then remove `filter` and append
the ID to `filterIds` in one widget update. Detach all uses before calling
`updateDashboard` with `deleteFilterId`. Pass `widgetId` to preview a widget in its owning page
or `pageId` to preview a new widget on a specific page.

Tools by page, read-only first, then writes. Dashboard settings registers the same tools as the
dashboard editor, so an agent can set the theme from either page:

- Dashboards list: `listDashboards`, `listLibraryMetrics`. Writes: `createDashboard`,
  `updateDashboard`, `duplicateDashboard`, `shareDashboard`, `deleteDashboard`,
  `setDashboardFavorite`.
- Dashboard editor: `listDashboards`, `listLibraryMetrics`, `getDashboard`, `queryWidget`,
  `explainWidget`, `getControlOptions`, `getDataAvailability`, `describeDatasource`,
  `previewWidget`, `listAssets`. Writes:
  `updateDashboard`, `addPage`, `updatePage`, `removePage`, `addWidget`, `updateWidget`,
  `removeWidget`, `moveWidget`, `updateLayout`, `copyWidget`, `duplicateDashboard`,
  `upsertCalculatedField`, `updateFieldMetadata`, `upsertLibraryMetric`,
  `shareDashboard`, `createDashboard`, `restoreVersion`, `undo`, `redo`. Reads also include
  `listVersions` and `getVersion`.
- Unlisted link: `getDashboard`, `queryWidget`, `explainWidget`, `getControlOptions`,
  `getDataAvailability`, `describeDatasource`. No writes.
- Datasources: `listDataSources`, `listR2Objects`. Writes: `registerDatasource`, and
  `updateDatasource` for admins and members who edit at least one dashboard.
- Admins additionally get `updateFieldMetadata` and `upsertLibraryMetric` on the datasource and
  metrics pages.

The dashboard editor, viewer and shared link also expose the browser action `exportDashboard`.
Use `format: "pdf"` or `format: "xlsx"` for all published pages. The workbook includes one sheet
per data, text or populated image widget in page order. Pass a `widgetId` for a single widget
(PDF for any exportable widget, Excel for data widgets).
Widgets support `png` for the clipboard. Data widgets also support `tsv` for the current page
on the clipboard using the browser’s decimal separator. Downloads include all matching pages
within the configured limit. Use `xlsx` for Excel, `csv` for decimal points and comma-separated
columns, or `csvDecimalComma` for decimal commas and semicolon-separated columns.
The browser may require permission or a click. This action returns a status and has
`readOnlyHint: false` because it affects the clipboard or starts a download. It never writes
to the dashboard. The editor's `copyWidget` still duplicates a widget.

Every tool carries `annotations.readOnlyHint`, so the agent host only asks for confirmation on
writes. `shareDashboard` and `removeWidget` say in their description that they change access or
delete data. Write tools return the stored result so the agent can verify what happened, and the
page refreshes after each write.

Security model: clients never send SQL or column names. The only query path is
`queryWidget(widgetId, controlState, drillPath, sort)`, used by the GUI and the WebMCP tool alike. A
drill path only carries values for levels the editor defined. A table `sort` only names a
dimension or metric the table already shows (pivot tables: dimensions only), applies to that one
query. A column the table no longer shows falls back to the saved sort, and a sort on any other
widget type is refused with `invalid_sort`. Editors change the saved sort with
`updateWidget`. Viewers and agents
on a shared link can only run queries the dashboard already defines. Portable formulas use yresonance's AST compiler. Editors can also set `formulaDialect` to
`bigquery`, `duckdb`, or `clickhouse` for a native SELECT-list expression. Native expressions
reference raw or calculated fields as `{{canonical_field_name}}`; names inside SQL strings and
comments are never expanded. The server checks structure and dependencies, resolves trusted field
SQL, and validates through the datasource backend before saving. Statements, subqueries,
qualified identifiers/functions, data-access/system functions and ClickHouse UDFs are excluded.
Omitting `formulaDialect` (or using null) keeps the portable interpretation. The same property
belongs on custom metric `source`, calculated-field requests, and library-metric requests.
`validateCalculatedField` and `validateMetricExpression` return backend validation errors without
saving. Use `upsertLibraryMetric` with `dataSourceId` for a reusable aggregate on one datasource.
Existing workspace metric IDs still resolve on saved dashboards.

### Metric catalogues

Use `listMetricCatalogues` on datasource pages to read the default and named catalogues.
Admins manage the list with `saveMetricCatalogues`, passing the current revision, catalogues
and one defaultId or null. Use `describeDatasource` to copy raw field definitions and local
aggregate metrics. Omit datasource IDs, stored metric IDs and sample values from the copies.

Pass one catalogue's fields and metrics as `definitions` to `registerDatasource` with
`previewOnly: true`. Review the changes, adjust the compatible definitions and repeat without
the preview flag. Omit definitions for None. Admins can use the same flow with
`applyMetricCatalogue` and an existing dataSourceId. Repeat the original input to apply it.
Only missing values are filled unless `overwrite: true` is set.

Page writes return the stored dashboard. `addWidget`, `copyWidget`, and `updateLayout` require a
`pageId`; `moveWidget` accepts one to move across pages. `updateLayout` replaces only that page's
placements. `updatePage` renames, changes draft status, or moves a page to a zero-based position.
`removePage` requires `confirm: true` when it contains widgets and cannot remove the last page.
Placements may overlap; later widgets on a page paint on top. `moveWidget` and each `updateLayout`
entry accept `stacking: 'front' | 'back'` to move a widget to the top or bottom of that order. A
widget moved to another page lands on top.
View tools on shared links and viewer grants can read and query only published pages.

Agents follow the same rules as people editing at the same time. A widget another editor has
selected is locked: `updateWidget`, `removeWidget`, and `removePage` fail with `widget_locked` and
name who holds it, while moving it stays allowed. An agent's own edit marks the widget in its
user's colour for a few seconds. `listVersions` returns the dashboard's versions with author and
time, `getVersion` one version's document, and `restoreVersion` saves it as a new version (refused
while anyone else holds a widget). `undo` and `redo` act on the tab's own changes, from the builder
and from tools alike, and return `result` (`applied`, `dropped` when someone else changed or holds
that widget since, or `empty`) with the remaining depths.

Styling goes through the same generic writes. `updateDashboard` takes a `theme` that replaces the
stored one (`{}` clears it): `brandColor`, `canvasBackground`, `chartPalette` (`brand` derives the
series colours from `brandColor`), `widgetDefaults`, `tableDefaults`, and `header`. Every widget
definition takes an optional `appearance` with the same fields as `widgetDefaults`, and each field it
sets wins over the theme. Tables take a `tableStyle` with the same fields as `tableDefaults`:
`density` (`comfortable`, `compact`), `textSize` (`2xs`, `xs`, `sm`), `columnSizing` (`fit` shrinks names
before scrolling to preserve numbers), `dimensionColumnWidth` in pixels,
`headerSeparatorColor`, and `headerSeparatorWidth` for a line under the headings. A colour alone
draws a 2px line; a weight alone uses the brand colour. Each table dimension or metric accepts `columnWidth`
(48 to 640 px). For dimensions this overrides the shared width, preferred in fit mode and a
maximum in content mode. For metrics it sets a minimum, repeated across pivot groups.
Dragging a divider saves a `resizedWidth` (48 to 640 px) on that dimension or non-pivot metric.
For a pivot metric, set the corresponding entry in its `pivotWidths` map instead. The key combines
the pivot field ID with its typed value, for example `JSON.stringify(["f_platform", "string:FB"])`.
Automatic columns fill spare space. When every column has a saved width, the table scales them
proportionally to fill the widget. Wider tables scroll horizontally.
Removing an override restores automatic sizing with the original width preferences.
Metric `displayFormat` takes `radix` and
`fixedDecimals: true` to keep trailing zeroes. Text and table widgets take `autoHeight: true`, so
viewers see them as tall as their content and widgets below move with them; the builder keeps the
stored height. `theme.header` shows a `logo` (`assetId`, optional `darkAssetId`, `alt`) and a
`tagline` above every page.
Colours are `theme:brand`, `theme:surface`, `theme:muted`, `theme:foreground`, or `#rrggbb`.
Theme references follow the viewer's light or dark mode. A hex background pins the mode whose text
reads on it, so a white hex canvas renders as a light report for dark-mode viewers too; use
`theme:surface` and `theme:muted` for neutral surfaces that should follow the viewer.

Text widgets take Markdown in `content.document` with `schemaVersion: "markdown-v1"`: headings,
bold, italic, bullet and numbered lists, links, and horizontal rules. Links must use https: or
mailto: and open in a new tab; other links render as plain text. Raw HTML and images are not
rendered.

Image widgets reference an uploaded workspace image:
`{ type: "image", assetId, darkAssetId, alt, fit, href, title }`. `darkAssetId` replaces the image
in dark mode, for example a white version of a dark logo. `listAssets` returns the
workspace's images with ids, names, dimensions, sizes, and the upload limit. Agents place an existing
image with `addWidget` or `updateWidget`; uploading stays a GUI action. `href` must be an `https:`
URL and opens in a new tab. `alt` is required with an `assetId`. Without an `assetId` the widget is a
placeholder that editors fill in later and viewers do not see.

`registerDatasource` accepts an optional `cachePolicy`; `updateDatasource` changes it for an
existing datasource. `updateDatasource` also accepts `name` to rename a datasource; names are unique
per workspace and a taken name returns `datasource_name_taken`. Pass only the fields to change.
Members who only view dashboards get `datasource_edit_denied`.
Policies are `default`, `disabled`, or `duration` with `ttlSeconds` from
1 to 86400. `queryWidget` accepts `refresh: true` to bypass and replace a cached result, including
on shared links. Expiry alone does not request data or refresh an open dashboard.

`listDatasourceProviders` returns Managed and Bring your own providers with their connection fields,
source shape, and upload capabilities. `registerDatasource` accepts a `provider` ID and, for Bring
your own providers, a `connection` object containing the named setup fields. A successful response
contains datasource and field metadata, never credentials. Existing `backend` requests remain
supported for managed files and authorized managed-host ClickHouse tables.

OAuth providers additionally expose `listDatasourceConnections`, `beginDatasourceConnection`, and
`disconnectDatasourceConnection`. Listing returns only the current user's personal account/status
metadata within the workspace, never tokens. Other members' grants cannot be used for browsing, registration, reconnection, or
disconnection, even with a known ID. A datasource's current connection ID is returned only to its
owner; `canManageCurrentConnection: false` tells other members they cannot manage that grant.
`currentConnectionOwnerName` supplies the owner’s yresonance display name for an existing datasource
when another member owns its connection; it omits their Google account and connection ID.
Permitted viewers still query shared datasources through their saved grant without an owner session.
Beginning returns an `authorizationUrl` for a human to open and consent; tools do not perform Google
sign-in. Registration references a completed grant with `connection: { authorizationId }`.
Reconnect optionally takes `connectionId` and `dataSourceId` to return to the existing datasource.
For workspace admins, `beginDatasourceConnection` also accepts `replace: true` with `dataSourceId`
and no `connectionId`. It creates a new personal grant and replaces only that datasource's reference
after Google consent. Listing returns `canReplaceConnection` and `connectionUnavailable`, including
when the old reference cannot be decrypted. Replacement keeps field and dashboard IDs, invalidates
cached results, and rejects a callback if the connection changed while consent was open.
Disconnect stops queries for every source using that personal grant, including shared dashboards.

`browseDatasource` reads connected provider metadata without running queries. For BigQuery, pass
`provider: "bigquery"` and `connectionId`. Omit project and dataset to list projects, supply project
to list datasets, or both to list tables/views. Responses contain `entries` and an optional
`cursor` for the next page. Dataset entries include `location` for registration.

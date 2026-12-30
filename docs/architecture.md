## Architecture

The TanStack Start app and API run in a Cloudflare Worker. Query execution runs in a Bun Cloudflare
Container with native DuckDB. The Worker authorizes exact Parquet objects, compiles yresonance formulas
to SQL, and gives DuckDB short-lived internal URLs for those objects. The container has no internet
access or R2 credentials.

Editors register uploaded or existing CSV and Parquet files from tenant-scoped R2 prefixes.
ClickHouse is also available for managed uploads and authorized external tables. See
[ClickHouse setup and freshness](clickhouse.md) for server configuration. Auth is
an adapter: Clerk on hosted, with workspaces mapped to Clerk organizations, or OIDC with a single
workspace on self-hosted installs. See [authentication](authentication.md). Application data lives in Postgres with
Drizzle. Cloudflare reaches PlanetScale Postgres in Frankfurt through Hyperdrive, with query
caching disabled. Local development uses the separately started Compose Postgres service.
`database()` throws outside an AsyncLocalStorage invocation scope. On Cloudflare the `hyperdrive`
adapter sets `pool: false`, so `database()` lazily creates one node-postgres client per scope,
because Worker sockets cannot outlive a request. Worker fetch scopes stay alive for streaming
work; container outbound scopes close their clients in `finally`, because Durable Objects outlive
requests. Those clients never live on a Durable Object instance or at module scope. Any other
database config, as on a self-hosted Node or Bun server, shares one module-level `pg.Pool` per
connection string (at most 10 connections). Pooling is safe because no code holds session state;
the one advisory lock is transaction-scoped.

Read batches become ordinary queries and may observe concurrent metadata changes. Validation,
hashing and compilation reuse exactly the returned context. Multi-statement writes use
transactions. Dashboard saves update the expected version first and hold that row lock until an
optional datasource metric is inserted. A stale save raises the existing conflict without a metric.
New aggregate metrics are unique by datasource and canonical name. Rows with a null datasource
ID support legacy dashboard references. Organization catalogue settings use a revision per
workspace to prevent concurrent saves from replacing each other.
Timestamps and IDs remain text. JSON columns use jsonb and `fields.hidden` uses boolean.
Sample values remove NUL and lone surrogates before storage.

Builder refreshes request `getDashboard` with `includeSharing: false` to avoid Clerk directory
lookups; initial loads and sharing changes retain the default sharing payload.

Nothing domain-specific is hardcoded: metrics such as VTR or CPV are workspace data, not code.

Preview workspaces automatically receive an "Example campaign data" datasource on their first
bootstrap. The build prepares 90 days of synthetic campaign delivery ending on the build date,
including Parquet conversion and inspected field metadata. Bootstrap uploads the prepared file and
registers its fields without starting the query container. `bun run dev`, `build`, `typecheck`, and
`test:integration` automatically regenerate the ignored `.generated/preview-example.json` fixture.
Seeding is enabled only by `APP_ENV=preview`;
local development and production do not seed. Completion is stored per workspace, so redeploying or
renaming the datasource does not create another example. Failed imports retry on the next bootstrap;
concurrent requests wait up to two minutes for another Worker isolate to finish. An interrupted
import's claim expires after one hour.

More detail: [docs/decisions.md](./decisions.md).

Dashboard images are uploaded by editors to `PUT /api/dashboards/:id/assets`, streamed to R2 at
`ws/<workspaceId>/assets/<assetId>/original`, and recorded in `dashboard_assets` with the
dimensions the Images binding (`IMAGES`) reads. The Worker checks the file signature and deletes
rejected files again. `GET /api/dashboards/:id/assets/:assetId?w=` authorizes like the dashboard,
including `share` tokens, and only serves images the visible dashboard shows. The picker uses
`?thumbnail=1`, which requires editor access and requests the smallest variant of any image in the
dashboard's workspace. Widths from
`IMAGE_WIDTHS` below the original's get an AVIF or WebP variant, made once and stored next to the
original as `w<width>.<format>`. Other widths, AVIF sources, and transform errors (such as quota
error 9422) get the original. Responses are `private, immutable` with `Vary: Accept`, except that an
original served after a transform error is cached for 5 minutes so that width recovers. Workers Cache
stays off for these routes. Locally, miniflare's sharp-based mock stands in for the binding
and supports width, height, rotate and format only. The default upload limit is 20 MB, the binding's
input cap; `IMAGE_UPLOAD_MAX_BYTES` can lower it per deployment. Unreferenced assets are not yet
swept.

Datasource providers separate setup from analytics execution. The providers in the `datasources`
config slot supply the two-step creation screen through `listDatasourceProviders`, using
definitions from the shared catalog; their server implementations prepare registrations
through `DatasourceProvider`. All backends implement `AnalyticsDataBackend`, including cache
defaults. Bring your own ClickHouse uses a datasource-scoped HTTPS connection, while Bring your own
DuckDB uses S3-compatible storage. Encrypted connection records are stored separately from datasource
metadata and cascade with datasource/workspace deletion. The Worker proxies exact S3 objects to
DuckDB using encrypted expiring capabilities and query read budgets; customer credentials and
presigned storage URLs never reach the query container.

Excel downloads use the `exportExcel` action on `POST /api/yresonance`. The browser sends the
dashboard revision, optional widget ID, controls, sorts and drill paths. The Worker reads the
authorized document and assets, runs the same paginated widget queries as the viewer, and checks
access and revision again before returning the XLSX binary. Errors use the usual JSON envelope.
Generation runs during the request. The hosted exporter sends authorized sheet inputs (up to 40 MB
including images) to the workspace's query container over its internal `/excel` route. One worker
thread per container can run an export alongside queries. Local Cloudflare development runs the
writer inline. Self-hosted Bun and Node servers use up to two worker threads per process by default.
The writer compresses worksheet XML in chunks and retains the compressed file for the final access
check. A table's query pages are still collected together for pivots and comparisons. Workbooks
are limited to 500,000 cells and 20 MB of embedded images. Image conversion uses the configured
images adapter, so AVIF input requires a deployment that can decode AVIF.

Browser API reads and writes use TanStack Query through `src/api/query.tsx`. Query clients are
created inside Start's router factory, so SSR requests never share a cache in a Worker isolate.
The Router SSR integration owns the provider and hydration. Request-specific HTML and authenticated
API responses are private and uncacheable. Browser keys include the auth
session, user, and workspace; switching identity remounts the UI and cancels/removes the old cache.
Authenticated API reads remain client-side.

TanStack Start prerenders the Docs overview and each guide listed in `src/docs/articles.ts`.
The Vite plugin builds navigation and search indexes from the same Markdown sections. The
Docs layout loads navigation, each article loads its own Markdown, and opening search loads
the search index. The generated HTML contains the article and hydrates normally.

The root loader awaits the session, sidebar cookie and analytics configuration for other
routes. A direct Docs visit loads them in one background request and reuses the result on
navigation. Changing identity leaves the public article mounted.

API POST actions are classified as reads or mutations. Reads deduplicate and consume Query's abort
signal; writes never retry or wait offline for later replay. Mutations invalidate metadata, while
builder callbacks retain the lean dashboard refresh without sharing-directory lookups. Analytics
queries defer TTL checks to the server on mount or input changes, keep explicit dashboard refresh
semantics, and do not refetch on focus or reconnect. File
uploads are mutations with XMLHttpRequest transport for progress and cancellation. Worker-side
service requests continue using native fetch and Cloudflare bindings.

BigQuery runs through the Worker's HTTPS client, without a query container or ingestion. Provider
metadata describes table fields and OAuth setup; the GUI and WebMCP register the same source and
personal authorization reference within that workspace. `datasource_authorizations` stores encrypted
Google grants owned by their recorded creator; `datasource_connections` stores their scoped
references. The backend refreshes tokens as needed, compiles GoogleSQL, submits jobs with known IDs, polls and pages results within bounded limits,
and records duration, scanned/billed bytes, slot time and cache hits without SQL, tokens or rows.

## Request and compilation limits

The JSON API accepts at most 1 MiB and returns at most 20 validation issues. Browser API
requests must use JSON and the same origin. Bulk layout updates contain at most 1,000
placements; dashboard creation accepts at most 100 datasource IDs. Analytics forwarding
accepts at most 2 MiB and shares a 15-second deadline across request reading and forwarding.
The Worker enables `enable_request_signal` so client disconnects reach the forwarding request.

Formulas contain at most 16,000 characters. Portable formulas allow 256 tokens; native expressions
allow 1,024 tokens including whitespace. Compilation stops above
100,000 SQL characters per expression or 1,000,000 characters of intermediate work.
Calculated fields are limited to 256 per compilation, 64 dependency levels, and
1,000,000 retained SQL characters. Source listing stops at 100 pages or 10,000 objects
and rejects repeated cursors.

Each query engine queues at most 32 requests and runs one at a time. Caller cancellation
and deadlines interrupt active work as well as preventing queued work from starting.
Source description and sampling share the query engine's 30-second execution limit.

## Platform configuration

`cloud/yresonance.config.ts` selects the server infrastructure with `defineConfig`: Hyperdrive's
Postgres connection string, R2 storage, Workers KV cache, Cloudflare Images, optional Analytics
Engine, Clerk request identity/directory/middleware, and the existing five datasource providers.
The DuckDB adapter retains the URL-scheme choice between local HTTP and the Cloudflare container.
A background-task adapter keeps analytics delivery alive after the response.

The `auth` entry also selects the UI half of the auth adapter: the build resolves
`virtual:auth-ui` to `src/platform/adapters/<name>-ui.tsx`, read only through
`src/platform/index.ui.ts`.

Only `src/platform/index.server.ts` imports the config, as the module `yresonance:config`. The
Vite plugin in `src/platform/vite.ts` resolves that module and `virtual:auth-ui` from the
building project's config file and adds the app's build plugins; `cloud/vite.config.ts` uses it
together with the Cloudflare plugin. Integration tests alias the config module to
`cloud/yresonance.config.ts`. Application services consume the typed slots. Each adapter lives
in its own file under `src/platform/adapters`, imported only by the
config. Bindings are read when an operation runs, never captured during module initialization.
The static datasource catalog remains safe for client imports. Plain settings and secrets go
through `src/platform/settings.ts`, which reads `process.env` lazily. Workers populate it with
text bindings under our `nodejs_compat` compatibility date, as described in
[Cloudflare's environment-variable documentation](https://developers.cloudflare.com/workers/configuration/environment-variables/).

Storage exposes the operations the application uses, including range reads and create-only
writes. Cache listing exists for environment reset inventory. The database configuration
supplies a connection string and whether to pool, see above. Image errors propagate unchanged so
the original-image and quota fallbacks still apply.

The `cloud/` directory owns the composition and operations of our hosted service: its Cloudflare
resources (`cloud/cloudflare.config.ts`), preview provisioning and cleanup, environment-reset CLI, and legacy D1 cutover tools.
Reusable adapters and the application stay in `src/`; database migrations and local development
utilities stay shared. GitHub workflows remain in `.github/workflows` and call `cloud/scripts`.
This is a deployment boundary within the same MIT-licensed repository, with no enterprise feature
layer. `src/server.ts` is the shared request handler; `cloud/server.ts` is the Worker entry that
adds the query engine Durable Objects.

The repository is also the npm package `@yresonance-dev/core`, see [self-hosting](self-hosting.md).
It ships `src/` as source, so the Vite plugin sets the Vite root to the package directory, which
is under `node_modules` in a self-hoster's project, and sends output, env files and the Vite
cache to that project. Two consequences are handled in the plugin: tsconfig paths do not apply
under `node_modules`, so `#/` is an explicit alias, and the React plugin and compiler skip
`node_modules` by default, so both are pointed at the package's `src/`.
`scripts/build-package.ts` runs on `prepack` and adds what cannot ship as source: declarations
for the exported modules with `#/` rewritten to relative paths, and the plugin compiled to
JavaScript, because Node does not run TypeScript from `node_modules`. `bin/yresonance.js` applies
the migrations in `drizzle/` with Drizzle's migrator, the same one the integration suite uses.

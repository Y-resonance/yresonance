# Self-hosting

yresonance is published as one npm package, `@yresonance-dev/core`. You install it into your own
project, choose your infrastructure in a config file, and build the app there. The hosted service
in `cloud/` is built the same way.

Today the package ships adapters for Cloudflare, plus Clerk and OpenID Connect for sign-in. Other
infrastructure needs an adapter written in your project, see
[Your own adapters](#your-own-adapters).

## Project

Three files next to your `package.json`. [`tests/package/`](../tests/package) is a complete project that CI installs, builds
and runs on every change.

```sh
bun add @yresonance-dev/core vite
```

```ts
// vite.config.ts
import { yresonance } from '@yresonance-dev/core/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [yresonance()] });
```

`yresonance()` reads `yresonance.config.ts` from the directory you run Vite in. Pass
`{ config: 'path/to/file.ts' }` for another location. The build output goes to `dist/` in your
project, and `.env` files are read from your project.

`yresonance({ appName: 'Acme Reports' })` replaces the product name in page titles, page
descriptions, the app header and app copy. It is compiled in, so changing it needs a new build. A
renamed build drops the yresonance.com search metadata from the home page. The landing page, where
the auth setup shows one, and the imprint keep their yresonance copy.

```ts
// yresonance.config.ts
import { defineConfig } from '@yresonance-dev/core/config';
import { oidc } from '@yresonance-dev/core/adapters/oidc';
import { currentDatasources } from '@yresonance-dev/core/adapters/datasources';
import { cache, images, queryEngine, storage } from './adapters';

export default defineConfig({
  database: { connectionString: () => process.env.DATABASE_URL! },
  storage,
  cache,
  images,
  auth: oidc(),
  datasources: currentDatasources(),
  queryEngine,
  background: { waitUntil: (promise) => void promise.catch(console.error) },
});
```

`datasources` takes the providers editors may register. `currentDatasources()` returns all of them.
To offer fewer, list single ones from the same module: `duckdbFile()`, `clickhouse()` (managed),
`duckdbS3()`, `clickhouseExternal()`, `bigquery()` (bring your own). For example,
`datasources: [bigquery()]` never calls the DuckDB query engine, though the `queryEngine` slot is
still required. The creation screen and
`listDatasourceProviders` show only these providers.

`./adapters` stands for your own file. The config is compiled into the server at build time. There is no runtime switch between
adapters; values such as URLs and secrets come from environment variables at runtime.

## Slots

| Slot | Purpose | Shipped adapters |
| --- | --- | --- |
| `database` | Postgres connection string, pooled unless `pool: false` | `hyperdrive` |
| `storage` | Data files and dashboard images | `r2` |
| `cache` | Query results | `workers-kv` |
| `images` | Read dimensions, resize | `cloudflare-images` |
| `auth` | Request identity, user directory, request middleware, sign-in UI | `clerk`, `oidc` |
| `datasources` | Datasource providers offered to editors | `datasources` |
| `queryEngine` | Reach the DuckDB query server | `duckdb` (Cloudflare Containers) |
| `excelExporter` | Optional Excel generation override | Defaults to local worker threads on Bun and Node |
| `background` | Work that outlives the response | `workers-background` |
| `productAnalytics` | Optional usage data points | `analytics-engine` |

Import them as `@yresonance-dev/core/adapters/<name>`. The Cloudflare adapters only work in a
Worker. A database config of your own on Workers needs `pool: false`, because a Worker cannot
reuse one request's connection in another.

## Your own adapters

A slot is a plain object. Its type is exported, so an adapter is a function in your project:

```ts
import type { Cache } from '@yresonance-dev/core/config';

export function redisCache(): Cache {
  return {
    get: async (key, type) => {
      /* ... */
    },
    put: async (key, value, { expirationTtl }) => {
      /* ... */
    },
    delete: async (key) => {
      /* ... */
    },
    list: async ({ cursor, limit }) => {
      /* ... */
    },
  };
}
```

`PlatformConfig` in `@yresonance-dev/core/config` describes every slot.

Auth has a second half that runs in the browser. For `auth: clerk()` and `auth: oidc()` the build
finds it by that name. An auth adapter of your own supplies it as a file with a default export
from `defineAuthUi` in `@yresonance-dev/core/ui`, named in the Vite config:
`yresonance({ authUi: 'auth-ui.ts' })`. Its `middleware()` returns a TanStack Start request
middleware, so your project also needs `@tanstack/react-start` as a dependency. See
[authentication](authentication.md) for both contracts and for the OIDC settings.

## Excel exports

Keep `@yresonance-dev/core` installed at runtime. It ships the compiled Excel worker. The default
exporter starts a fresh worker per workbook, with at most two active per server process. A third
concurrent request receives HTTP 503 and can be retried. Workers share the process memory budget.
For a custom deployment, supply `excelExporter` to consume authorized sheets in order and return
a completed XLSX Blob. Honor the supplied abort signal.

Allow five minutes for Excel downloads in reverse proxies and server timeouts. The browser sends
`X-YRESONANCE-EXPORT: xlsx` on these requests so the Bun example can exempt them from its shorter
idle timeout. Access and dashboard revision are checked again before the response starts.

## Build and run

```sh
bunx --bun vite build
```

The build writes `dist/client` (static files) and `dist/server/server.js`, which exports a
standard `fetch` handler. Serve `/docs` and guide URLs from their corresponding `.html` files
before invoking the handler. For example, `/docs/dashboards/scorecards` maps to
`dist/client/docs/dashboards/scorecards.html`. Existing servers without this mapping still
render Docs on demand. The following Bun entry serves both static files and the app.

```ts
// server.ts
import { join } from 'node:path';
import app from './dist/server/server.js';

const client = join(import.meta.dir, 'dist/client');

Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  // Bun closes connections after 10 idle seconds by default; queries may take longer.
  idleTimeout: 60,
  async fetch(request, server) {
    const url = new URL(request.url);
    // The API allows 60 seconds for the request body and five minutes for Excel generation.
    if (
      request.method === 'POST' &&
      url.pathname === '/api/yresonance' &&
      request.headers.get('X-YRESONANCE-EXPORT') === 'xlsx'
    )
      server.timeout(request, 0);
    // Docs are prerendered as flat HTML files with extensionless public URLs.
    const path = url.pathname;
    if (request.method === 'GET' && (path === '/docs' || path.startsWith('/docs/'))) {
      const page = Bun.file(join(client, path + '.html'));
      if (await page.exists()) return new Response(page);
    }
    const file = Bun.file(join(client, path));
    if (url.pathname !== '/' && (await file.exists())) return new Response(file);
    // Behind a proxy that ends TLS, pass the public scheme on. The OIDC callback URL and
    // Secure cookies are derived from the request URL.
    if (request.headers.get('x-forwarded-proto') === 'https') url.protocol = 'https:';
    return app.fetch(new Request(url, request));
  },
});
```

Settings that reach the browser are compiled in, so they must be set when you build. With Clerk
that is `VITE_CLERK_PUBLISHABLE_KEY`; OIDC has none. Server settings such as `DATABASE_URL`, the
`OIDC_*` values, `INTERNAL_R2_SIGNING_SECRET` and `UPLOAD_SIGNING_SECRET` are read at runtime.

## Container image

```dockerfile
FROM oven/bun:1.4.4 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY yresonance.config.ts vite.config.ts ./
RUN bunx --bun vite build

FROM oven/bun:1.4.4-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json server.ts ./
USER bun
EXPOSE 3000
CMD ["bun", "server.ts"]
```

The server imports its dependencies from `node_modules`, so the runtime stage keeps that folder.

## Database migrations

Postgres is the only application database. Each server process shares one pool of at most 10
connections, which close after 10 idle seconds, so allow 10 connections per replica. Apply
migrations before starting a new version, for example as an init container or a job with the
same image:

```sh
DATABASE_URL=postgres://... bunx --bun yresonance migrate
```

With Node installed, `npx yresonance migrate` does the same.

## Upgrading

Raise the package version, build again, run the migrations, then start the new build.

## REST API

REST is disabled by default. See the [REST guide](../src/docs/rest-deployment.md#enable-rest) for the
deployment config, OAuth allowlist, live OIDC membership callback and Keycloak example.
Apply migrations before enabling it. Public documentation lives at `/docs/integrations/rest`.

## Remote MCP

Remote access is off by default. WebMCP works independently. Add these entries to your deployment config and set the canonical public URL at runtime, for example `MCP_RESOURCE_URL=https://reports.example.org/mcp`. A callback returning a literal URL works too.

```ts
auth: oidc(),
mcp: {
  resourceUrl: () => process.env.MCP_RESOURCE_URL!,
  scopes: { read: 'yresonance:read', write: 'yresonance:write' },
},
```

The optional scope names above are the defaults. Require read for every client and add write for mutations. Use distinct scopes. Forward Authorization and MCP headers through the proxy. The server accepts requests without Origin or with the exact resource origin. Clients discover the issuer via `/.well-known/oauth-protected-resource/mcp`. Stateless Streamable HTTP supports 2026-07-28 and legacy initialization for 2025-11-25, 2025-06-18 and 2025-03-26.

### Keycloak and OIDC

Keep the existing confidential browser client and OIDC environment. Register a separate public client per AI client with standard authorization code flow, S256 PKCE, no service accounts, no password grant and only the exact callback URI the client supplies. Apply login restrictions to **each** client. Browser client policies do not cover them. Never give an AI client the browser secret.

Create optional client scopes named as above. Enable inclusion in token scope and attach an Audience mapper with the exact MCP URL as custom audience in the access token. Leave ID token mapping off. Assign only read to read-only clients. Keep the basic subject and role mappers enabled. Use signed JWT access tokens with Keycloak's Bearer payload type or an RFC 9068 access token header. Set short lifetimes. No experimental registration or resource indicator feature is required. Clients without a way to enter a pre-registered client ID need registration support from the issuer.

The first verified call records the user in the single workspace. Existing admin role mapping applies. Roles change with the next token. If discovery advertises introspection, the browser client must be allowed to introspect these tokens. Activity checks are cached for up to 30 seconds or until token expiry, whichever comes first. Without introspection, removal takes effect at expiry. On local Keycloak 26.4.7 with S256 and optional audience scopes, disabling the user and logging out all sessions each made existing tokens inactive. Re-enabling a disabled user restored activity for an unexpired session, so end sessions for permanent revocation.

### Clerk

Use `auth: clerk()` with the same MCP block. Register the resource URL in Clerk, enable JWT access tokens with audience claims, configure both custom scopes and request `user:org:read`. Enable Client ID Metadata Documents where supported and dynamic registration for clients that require it. Otherwise pre-register the client's redirect URI. The token's default organization binds the connection. The server checks membership and role with Clerk and caches the result per token for up to 30 seconds, bounded by token expiry.

### Client compatibility

Read the [client instructions](../src/docs/mcp.md) in this repository or open `/docs/integrations/mcp` on your deployment. Claude supports a custom client with `https://claude.ai/api/mcp/auth_callback`. For ChatGPT use the callback shown during app setup. For local clients register the exact loopback callback they advertise, fixing the port where possible. Avoid wildcard redirects. Use separate read-only registrations where the client cannot select scopes.

Verified interactive OAuth against local Keycloak 26.4.7 with separate login runs. Both clients also loaded the complete catalog with a bearer token.

- Codex CLI 0.178.0 used `--oauth-client-id agent` on `codex mcp add`, with `mcp_oauth_callback_port = 9999` in config and `http://127.0.0.1:9999/callback` registered. Explicit `--scopes yresonance:read` on login loaded 17 tools. Adding `,yresonance:write` loaded 38.
- Claude Code 2.1.351 used `claude mcp add --transport http --client-id agent --callback-port 9999 yr https://reports.example.org/mcp` and `claude mcp login yr`. Register `http://localhost:9999/callback`. It requested both advertised scopes and loaded 38 tools. Login offered no scope flag.
- Both clients requested `offline_access` during automatic setup. Keycloak rejected the exchange without the offline role. Only enable offline access where permitted. Codex login with explicit scopes worked without it.

 The JSON-RPC response measured 72,473 bytes for read/write and 23,702 bytes for 17 read-only tools. Claude web, ChatGPT, Cursor and live Clerk remain unverified.

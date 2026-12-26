## Personal tokens

Sign in to the intended workspace. Choose the shortest lifetime and least access you need. Store the secret in a backend secret manager. Revoke a lost token immediately. Revocation stops subsequent requests.

## Quickstart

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

## Delegated OAuth

Ask the operator to register your application and exact callback URI. Keep a separate client per integration. No dynamic registration. Read GET /v1 and verify the returned issuer and resource against your trusted instance configuration. Discover authorization, token and revocation endpoints via the issuer's OpenID configuration.

1. Generate a random state and PKCE verifier per attempt. Store them with the instance and redirect URI in the backend session. Redirect to the authorization endpoint with response_type=code, client_id, redirect_uri, state, code_challenge_method=S256 and the base64url SHA-256 challenge. Request the space-separated read or edit scopes from discovery plus offline_access. Include resource equal to the advertised /v1 audience when supported.
2. Require consent for one workspace. Explain that edit includes deletion, sharing, restore and datasource and metric changes. Validate state, then exchange the code once at the token endpoint using form fields grant_type=authorization_code, code, redirect_uri, client_id and code_verifier. Authenticate confidential clients with the provider's registered method. Never ship a client secret to a browser.
3. Keep access and refresh tokens encrypted per customer. Use the access token as Bearer. Before expires_in elapses, POST grant_type=refresh_token and refresh_token with client authentication. Serialize refresh and atomically replace rotated tokens. On invalid_grant or persistent 401 require fresh consent. A 403 requires permissions or scopes.
4. To disconnect, stop jobs, revoke refresh and access tokens at the provider, then erase local credentials. Users can also revoke consent at the provider. Signed JWTs may remain usable until expiry. OIDC introspection and Clerk membership checks cache up to 30 seconds. Removing a client from deployment configuration blocks that client after rollout.

## Deployment

REST defaults off. Hosted operators set GitHub Actions repository variables REST_ENABLED=true, REST_RESOURCE_URL to the canonical HTTPS origin plus /v1 and REST_CLIENT_IDS to a comma-separated allowlist. An empty list permits personal tokens only. Apply database migrations and forward Authorization, If-Match and Idempotency-Key. The same contract runs self-hosted with the following config.

```ts
rest: {
  enabled: true,
  resourceUrl: 'https://reports.example.org/v1',
  clientIds: ['reporting']
}
```

Clerk operators register a separate OAuth app with JWT access tokens and the REST resource audience. Enable user:org:read, offline_access and the read and write scopes. Require selection of one organization. [Clerk OAuth setup](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth).

For Keycloak or OIDC configure authorization code, S256 PKCE, exact redirects, consent and offline access. Apply login restrictions to every integration client. Disable service accounts and password grants for these clients. Use short-lived signed access tokens with sub, exp, scope, azp or client_id, a Bearer payload type or at+jwt header, and the same role mappings as browser login. Set an access-token audience mapper for the REST client only. Never assign both MCP and REST audiences. Enable introspection for the browser client when available. Scope names default to yresonance:read and yresonance:write and inherit mcp.scopes overrides. Describe the full permissions above on the provider consent screen.

Personal tokens on OIDC require a live role lookup. For example, with a Keycloak realm where every enabled user is a member and admin is a realm role, supply a server-side function that obtains a short-lived service account token with permission to read users and effective realm roles. Set adminBase to the trusted Keycloak /admin/realms/REALM URL. Include any additional login restrictions in this check. [Keycloak Admin REST reference](https://www.keycloak.org/docs-api/latest/rest-api/index.html).

```ts
auth: oidc(async (userId) => {
  const headers = { Authorization: 'Bearer ' + (await adminAccessToken()) };
  const url = adminBase + '/users/' + encodeURIComponent(userId);
  const user = await fetch(url, { headers });
  if (user.status === 404) return null;
  if (!user.ok) throw Error('Directory unavailable');
  if (!(await user.json()).enabled) return null;
  const roles = await fetch(url + '/role-mappings/realm/composite', { headers });
  if (!roles.ok) throw Error('Roles unavailable');
  return {
    isAdmin: (await roles.json()).some(
      (role: { name: string }) => role.name === 'yresonance-admin',
    ),
  };
});
```

## Coverage and compatibility

REST covers saved builder edits, queries, drill paths, Excel, sharing, history, assets and provider operations. Discover providers with listDatasourceProviders. Connect Google interactively in the app first. Use listDatasourceConnections and browseDatasource with your own connection. Remote MCP has a smaller tool catalog. Browser sessions own presence, lock claims, undo, redo, navigation, local selections, sign-in, provider consent and UI telemetry. REST respects existing locks.

Treat v1 fields as stable. Accept additional response properties. Breaking changes require a new version and a published migration guide. Deprecated operations stay documented through their announced sunset.

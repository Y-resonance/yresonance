## Enable REST

REST defaults off. Hosted operators set GitHub Actions repository variables REST_ENABLED=true, REST_RESOURCE_URL to the canonical HTTPS origin plus /v1 and REST_CLIENT_IDS to a comma-separated allowlist. An empty list permits personal tokens only. Apply database migrations and forward Authorization, If-Match and Idempotency-Key. The same contract runs self-hosted with the following config.

```ts
rest: {
  enabled: true,
  resourceUrl: 'https://reports.example.org/v1',
  clientIds: ['reporting']
}
```

## Clerk

Register a separate OAuth app with JWT access tokens and the REST resource audience. Enable user:org:read, offline_access and the read and write scopes. Require selection of one organization. [Clerk OAuth setup](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth).

## Keycloak and OIDC

Configure authorization code, S256 PKCE, exact redirects, consent and offline access. Apply login restrictions to every integration client. Disable service accounts and password grants for these clients. Use short-lived signed access tokens with sub, exp, scope, azp or client_id, a Bearer payload type or at+jwt header, and the same role mappings as browser login. Set an access-token audience mapper for the REST client only. Never assign both MCP and REST audiences. Enable introspection for the browser client when available. Scope names default to yresonance:read and yresonance:write and inherit mcp.scopes overrides. Describe the [read and edit permissions](/docs/integrations/rest#quickstart) on the provider consent screen.

## Live membership checks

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

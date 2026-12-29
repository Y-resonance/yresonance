## Enable REST

REST API is disabled by default.

```ts
rest: {
  enabled: true,
  resourceUrl: 'https://reports.example.org/v1',
  clientIds: ['reporting']
}
```

## When using Clerk Auth Provider

Register a separate OAuth app with JWT access tokens and the REST resource audience. Enable user:org:read, offline_access and the read and write scopes. Require selection of one organization. [Clerk OAuth setup](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth).

## When using Keycloak

For a server-side integration, create a separate client in the same realm as your yresonance login client. The example below uses the `reporting` client from the configuration above.

- **Client type** → **OpenID Connect**. Set **Client ID** to `reporting` and add it to `rest.clientIds`.
- **Client authentication** → **On**. Store the secret from **Credentials** on the integration server.
- **Standard flow** → **On**. Set **Implicit flow**, **Direct access grants** and **Service accounts roles** to **Off**.
- **Valid redirect URIs** → the integration's exact callback URL, for example `https://app.example.org/oauth/callback`. Avoid wildcards.
- **Consent required** → **On**. Apply the same sign-in restrictions as the yresonance login client.
- **Advanced** → **Proof Key for Code Exchange Code Challenge Method** → **S256**. Set **Access Token Lifespan** to a short duration, for example **5 minutes**.
- **Client scopes** → create OpenID Connect scopes named `yresonance:read` and `yresonance:write` in the realm. Enable **Include in token scope** and **Display on consent screen** for each. Describe the [permissions](/docs/integrations/rest#quickstart) in **Consent screen text**. Use your configured `mcp.scopes` names if overridden.
- **Client scopes** → **Add client scope** → assign read as **Default** and write as **Optional** for clients allowed to edit. For background jobs, assign `offline_access` as **Optional** and grant the corresponding realm role to eligible users.
- **Client scopes** → **reporting-dedicated** → **Add mapper** → **By configuration** → **Audience**. Set **Included Custom Audience** to `https://reports.example.org/v1` (exactly `rest.resourceUrl`), **Add to access token** to **On** and **Add to ID token** to **Off**. Keep the MCP audience separate.
- **Client scopes** → **Evaluate** → select a test user and inspect the generated access token. Check `aud`, `azp` (`reporting`), `sub`, `exp`, `scope` and `typ` (`Bearer`). Verify that `realm_access.roles` reflects the same admin role as interactive login. Keep token introspection available to the login client.

[Keycloak server administration guide](https://www.keycloak.org/docs/latest/server_admin/index.html)

## Live membership checks

An OIDC login records a snapshot of the user's roles. A script can keep sending a personal token for months without another login. The callback checks membership and admin access on each token request so a disabled account loses access and a demoted admin loses admin permissions without waiting for the next sign-in.

For example, with a Keycloak realm where every enabled user is a member and admin is a realm role, supply a server-side function that obtains a short-lived service account token with permission to read users and effective realm roles. Set adminBase to the trusted Keycloak /admin/realms/REALM URL. Include any additional login restrictions in this check. [Keycloak Admin REST reference](https://www.keycloak.org/docs-api/latest/rest-api/index.html).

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

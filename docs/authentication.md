# Authentication

Auth is one adapter slot with two halves. The `auth` entry in the deployment config, ours is
`cloud/yresonance.config.ts`, selects both at build time:

| Half | File for `auth: <name>()` | Contract | Supplies |
| --- | --- | --- | --- |
| Server | `src/platform/adapters/<name>.ts` | `PlatformConfig['auth']` in `src/platform/config.ts` | Request identity, user directory, request middleware |
| UI | `src/platform/adapters/<name>-ui.tsx` (default export) | `AuthUi` in `src/platform/ui.ts` | State, actions, capabilities |

The config imports server-only modules, so the browser cannot import it. The build reads the
adapter name from it instead and resolves `virtual:auth-ui` to the matching UI file
(`src/platform/auth-ui-alias.ts`, used by the Vite plugin). An auth adapter outside this
repository names its UI half with the plugin's `authUi` option. Application code reads the UI half only through `src/platform/index.ui.ts`,
so the other provider's SDK stays out of the bundle. UI adapter files
are named `*-ui` because TanStack Start refuses `*.client.*` imports during server rendering.

The auth components are ours and the same for every provider: signed-in and signed-out gates,
user menu, sign-in action, get-access button and workspace gate. A provider keeps only its
credential forms and, with several workspaces, its workspace picker.

| | `clerk()` | `oidc()` |
| --- | --- | --- |
| Used by | Hosted yresonance | Self-hosted installs |
| Session | Clerk SDK | Encrypted, HTTP-only cookie owned by yresonance |
| Workspaces | Clerk organizations (`multiple`) | Exactly one (`single`) |
| Admin | Clerk role `org:admin` | Role in the access token |
| Directory | Clerk API | `users` table, filled at login |
| Sign-up | Follows the Clerk instance: public, waitlist or none | None |
| Landing page | Yes | No, signed-out visitors go to the login |

## Self-hosting with Keycloak or another OIDC provider

The `oidc()` adapter speaks standard OpenID Connect. Keycloak is the verified provider, in tests
and in a self-hosted installation on Bun.

### Select the adapter

```ts
// cloud/yresonance.config.ts
import { oidc } from '../src/platform/adapters/oidc';
export default defineConfig({ /* ... */ auth: oidc() });
```

### Register the client

In Keycloak, create an OpenID Connect client in your realm:

- Client authentication on (a confidential client) with the standard flow enabled.
- Valid redirect URI: `https://<your-host>/auth/callback`
- Valid post logout redirect URI: `https://<your-host>/`

yresonance derives both URIs from the address it is reached at, so a reverse proxy must pass the
public scheme and host through. The [Bun server](self-hosting.md#build-and-run) takes the scheme
from `X-Forwarded-Proto`.

### Settings

| Setting | Value |
| --- | --- |
| `OIDC_ISSUER_URL` | Issuer, for Keycloak `https://<keycloak>/realms/<realm>`. Keycloak before version 17 serves realms under `/auth`: `https://<keycloak>/auth/realms/<realm>` |
| `OIDC_CLIENT_ID` | Client id |
| `OIDC_CLIENT_SECRET` | Client secret |
| `OIDC_SESSION_SECRET` | Long random value that encrypts the session cookie. Changing it signs everyone out. |
| `OIDC_ADMIN_ROLE` | Optional role name, default `yresonance-admin` |

### Users and the admin role

Users, passwords and roles are managed in the provider, not in yresonance.

- Everyone who can log in to the client is an editor in the single workspace. Restrict who can
  log in on the provider side.
- Create a realm role named `yresonance-admin` and assign it to make a user a workspace admin.
  The role is read from the access token: Keycloak's `realm_access.roles`, the client's
  `resource_access.<client id>.roles`, or a flat `roles` claim. Keycloak adds realm roles to the
  access token by default. A provider that issues opaque access tokens has no admins.
- The `email` claim is trusted as issued; yresonance does not check `email_verified`. An
  address belongs to whoever signed in with it last.
- A dashboard can only be shared by email with someone who has signed in once. yresonance records
  users at login and needs no admin API credentials for the provider.

### Session behaviour

- Login is the authorization code flow with PKCE. `/auth/login`, `/auth/callback` and
  `/auth/logout` are answered by the adapter's request middleware; a Clerk build has none of them.
- The cookie holds the refresh token, the ID token and a snapshot of the user and admin flag.
  When the access token expires, the next request refreshes it. Role changes and removed users
  therefore take effect at that refresh, not instantly. Backchannel logout is not implemented.
- A rejected refresh signs the user out. An unreachable provider fails only that request.
  Parallel requests each refresh on their own, so a provider that rotates refresh tokens and
  rejects reuse (Keycloak's "Revoke Refresh Token") can sign a user out. Leave that option off.
- Sign-out posts to `/auth/logout` and ends the application session. It then sends the browser
  to the provider's `end_session_endpoint` when the provider advertises one, as Keycloak does,
  and its discovery metadata is available, cached or freshly fetched. Otherwise the provider
  session can stay, and the next visit to a protected page may sign the user in again without a
  prompt.
- Signed-out page visits are redirected to the login and return to the requested page.
  During in-app navigation, private pages wait for sign-in before loading workspace data.
  If a read or write reports an unauthenticated session, the browser checks the session
  again. A confirmed sign-out on a private page starts login with the current URL.
  Failed writes are never replayed automatically.
  Unlisted share links (`/share/...`), the legal pages, health checks and documentation (`/docs` and its articles)
  stay reachable. Docs HTML is public and bypasses session resolution. Its browser request
  for account controls uses the usual authenticated middleware. Custom auth providers can
  use the optional `pending` prop to distinguish a pending session from a signed-out visitor.
  API routes handle authentication themselves. Signed-out search runs locally
  against the bundled documentation and sends no workspace requests.
- A failed sign-in logs one JSON line with `event: "yresonance.auth_login"` and
  `result: "error"`. When the provider's ID token fails a check, such as a wrong issuer or
  audience, it names the `claim`, the `received` value and, when the check has one, the
  `expected` value. Tokens are not logged.
- Moving an existing Clerk installation's data to an OIDC provider is not supported.

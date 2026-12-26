// A stand-in OpenID Connect provider for the full-stack browser suite (playwright.config.ts).
// It signs one admin user in without a prompt, so the app's real oidc() adapter, session
// cookie, API and query execution run without Clerk or any secret. Browser tokens are unsigned: the
// adapter reads the ID token straight from the token endpoint and does not verify signatures.
//
// Run with `bun tests/e2e/support/oidc-provider.ts`; OIDC_PROVIDER_PORT selects the port.

import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export const E2E_OIDC_CLIENT_ID = 'yresonance-e2e';

const encode = (part: object | string) =>
  Buffer.from(typeof part === 'string' ? part : JSON.stringify(part)).toString('base64url');
const jwt = (claims: object) =>
  [encode({ alg: 'RS256', typ: 'JWT' }), encode(claims), 'e2e'].join('.');

export function startOidcProvider(port: number) {
  const keys = generateKeyPair('RS256');
  const issuer = `http://localhost:${port}`;
  // The nonce of each login, handed out again with the code's tokens.
  const codes = new Map<string, string>();

  return Bun.serve({
    port,
    async fetch(request) {
      const url = new URL(request.url);
      switch (url.pathname) {
        case '/.well-known/openid-configuration':
          return Response.json({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            jwks_uri: `${issuer}/jwks`,
          });
        case '/jwks':
          return Response.json({ keys: [await exportJWK((await keys).publicKey)] });
        case '/test-access-token': {
          const token = await new SignJWT({
            typ: 'Bearer',
            azp: 'reports',
            scope: 'yresonance:read yresonance:write',
            realm_access: { roles: ['yresonance-admin'] },
          })
            .setProtectedHeader({ alg: 'RS256' })
            .setIssuer(issuer)
            .setSubject('e2e-user')
            .setAudience('http://localhost:' + (port - 1) + '/v1')
            .setExpirationTime('5m')
            .sign((await keys).privateKey);
          return new Response(token);
        }
        case '/authorize': {
          const redirect = new URL(url.searchParams.get('redirect_uri') ?? '');
          const code = crypto.randomUUID();
          codes.set(code, url.searchParams.get('nonce') ?? '');
          redirect.searchParams.set('code', code);
          redirect.searchParams.set('state', url.searchParams.get('state') ?? '');
          return Response.redirect(redirect.href, 302);
        }
        case '/token': {
          const code = new URLSearchParams(await request.text()).get('code') ?? '';
          const nonce = codes.get(code);
          if (nonce === undefined)
            return Response.json({ error: 'invalid_grant' }, { status: 400 });
          codes.delete(code);
          const now = Math.floor(Date.now() / 1000);
          return Response.json({
            access_token: jwt({ realm_access: { roles: ['yresonance-admin'] } }),
            token_type: 'Bearer',
            // Outlasts any test, so the adapter never needs a refresh token.
            expires_in: 3600,
            id_token: jwt({
              iss: issuer,
              aud: E2E_OIDC_CLIENT_ID,
              sub: 'e2e-user',
              email: 'e2e@example.test',
              name: 'E2E User',
              sid: crypto.randomUUID(),
              nonce,
              iat: now,
              exp: now + 3600,
            }),
          });
        }
        default:
          return new Response('Not found', { status: 404 });
      }
    },
  });
}

if (import.meta.main) startOidcProvider(Number(process.env.OIDC_PROVIDER_PORT ?? 3141));

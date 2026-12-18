import { afterEach, expect, test, vi } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { database } from '#/server/database.server';
import { users } from '#/db/schema';
import { eq } from 'drizzle-orm';
import { handleMcp } from '#/mcp/http.server';
import { platform } from '#/platform/index.server';
import { directoryUsers, verifyAccessToken } from '#/platform/adapters/oidc-flow';
import {
  addWidget,
  createDashboard,
  scorecardDefinition,
  seedDataSource,
  signInToNewWorkspace,
  callService,
} from './fixtures';
import { queryEngine } from './doubles/query-engine';

const resource = 'https://app.test/mcp';
const issuer = 'https://id.example.test/realms/acme';
const original = platform.auth;
afterEach(() => {
  platform.auth = original;
  delete platform.mcp;
});
function post(
  token: string,
  method = 'tools/list',
  params: object = {},
  headers: Record<string, string> = {},
) {
  return handleMcp(
    new Request(resource, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  );
}
async function rpc(token: string, name: string, args: object = {}) {
  const response = await post(token, 'tools/call', { name, arguments: args });
  return (
    (await response!.json()) as { result: { isError?: boolean; content: { text: string }[] } }
  ).result;
}

test('discovery and direct calls enforce scopes and tenant even with an active browser session', async () => {
  expect((await post('read'))?.status).toBe(404);
  const workspace = await signInToNewWorkspace();
  const dashboard = await createDashboard();
  const widget = await addWidget(
    dashboard.id,
    scorecardDefinition(await seedDataSource(workspace)),
  );
  const other = await signInToNewWorkspace();
  const foreign = await createDashboard();
  const link = (await callService({
    action: 'shareDashboard',
    dashboardId: foreign.id,
    operation: { kind: 'createLink' },
  })) as { token: string };
  platform.mcp = { resourceUrl: () => resource, scopes: { read: 'read', write: 'write' } };
  platform.auth = {
    ...original,
    issuer: () => issuer,
    verifyAccessToken: async (token) => ({
      ...workspace,
      orgSlug: null,
      isAdmin: true,
      scopes: token.split('.'),
    }),
  };
  expect((await post('read', 'tools/list', {}, { Origin: 'https://evil.test' }))?.status).toBe(403);
  expect((await post('write'))?.status).toBe(403);
  const challenge = await handleMcp(new Request(resource));
  expect(challenge?.status).toBe(401);
  expect(challenge?.headers.get('www-authenticate')).toContain(
    'https://app.test/.well-known/oauth-protected-resource/mcp',
  );
  const version = '2026-07-28';
  const discovery = await post(
    'read',
    'server/discover',
    {
      _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
    { 'Mcp-Method': 'server/discover', 'MCP-Protocol-Version': version },
  );
  expect(await discovery?.json()).toMatchObject({
    result: {
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
      supportedVersions: expect.arrayContaining([version]),
      instructions: expect.stringContaining(workspace.orgId),
    },
  });
  const unknown = await post(
    'read',
    'unknown',
    {
      _meta: {
        'io.modelcontextprotocol/protocolVersion': version,
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
    { 'Mcp-Method': 'unknown', 'MCP-Protocol-Version': version },
  );
  expect(unknown?.status).toBe(404);
  expect(await unknown?.json()).toMatchObject({ error: { code: -32601 } });
  const incomplete = await post(
    'read',
    'tools/list',
    { _meta: { 'io.modelcontextprotocol/protocolVersion': version } },
    { 'Mcp-Method': 'tools/list', 'MCP-Protocol-Version': version },
  );
  expect(incomplete?.status).toBe(400);
  expect(await incomplete?.json()).toMatchObject({ error: { code: -32602 } });
  const catalog = await (await post('read'))!.text();
  expect(catalog).not.toContain('shareToken');
  expect(catalog).not.toContain('deleteDashboard');
  expect(catalog).toContain('com.yresonance/danger-level');
  const denied = await post('read', 'tools/call', {
    name: 'deleteDashboard',
    arguments: { dashboardId: dashboard.id },
  });
  expect(denied?.status).toBe(403);
  expect(denied?.headers.get('www-authenticate')).toContain(
    'scope="read write", error="insufficient_scope"',
  );
  const invalid = await post('read', 'tools/call', { name: 'queryWidget', arguments: [] });
  expect(await invalid?.json()).toMatchObject({ id: 1, error: { code: -32602 } });
  expect(
    (
      await rpc('read', 'getDashboard', {
        dashboardId: foreign.id,
        shareToken: link.token,
        orgId: other.orgId,
      })
    ).isError,
  ).toBe(true);
  queryEngine.returnRows([{ revenue: 42 }]);
  expect(
    (
      await rpc('read', 'queryWidget', {
        dashboardId: dashboard.id,
        widgetId: widget.id,
        action: 'deleteDashboard',
      })
    ).content[0].text,
  ).toContain('"revenue":42');
  const write = 'read.write';
  expect(
    (
      await rpc(write, 'shareDashboard', {
        dashboardId: dashboard.id,
        operation: { kind: 'createLink' },
      })
    ).content[0].text,
  ).toContain('https://app.test/share/');
  expect((await rpc(write, 'deleteDashboard', { dashboardId: dashboard.id })).isError).toBeFalsy();
  expect((await rpc('read', 'getDashboard', { dashboardId: dashboard.id })).isError).toBe(true);
});

test('accepts only active signed access tokens and preserves omitted profile fields', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const key = await exportJWK(publicKey);
  let active = true;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.endsWith('/keys')) return Response.json({ keys: [key] });
    if (url.pathname.endsWith('/introspect')) return Response.json({ active });
    return Response.json({
      issuer,
      jwks_uri: issuer + '/keys',
      introspection_endpoint: issuer + '/introspect',
    });
  });
  const sub = crypto.randomUUID();
  const token = (extra: object) =>
    new SignJWT({
      iss: issuer,
      aud: resource,
      scope: 'read',
      sub,
      typ: 'Bearer',
      exp: Math.floor(Date.now() / 1000) + 120,
      ...extra,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey);
  const verify = async (extra: object) => verifyAccessToken(await token(extra), resource, 'read');
  await expect(verify({ aud: 'another' })).rejects.toThrow(/aud/);
  await expect(verify({ exp: 1 })).rejects.toThrow(/exp/);
  expect(await verify({ typ: 'ID' })).toBeNull();
  expect(await verify({ name: 'Test', email: sub + '@example.test' })).toMatchObject({
    userId: sub,
  });
  await verify({ preferred_username: 'fallback' });
  expect(await directoryUsers({ userIds: [sub] })).toMatchObject([
    { name: 'Test', email: sub + '@example.test' },
  ]);
  const email = sub + '@example.test';
  const nextOwner = crypto.randomUUID();
  await database().update(users).set({ email: null }).where(eq(users.id, sub));
  await verify({ sub: nextOwner, email });
  await verify({ email });
  expect(await directoryUsers({ emails: [email] })).toMatchObject([{ id: nextOwner }]);
  const current = await token({});
  const check = () => verifyAccessToken(current, resource, 'read');
  expect(await check()).toMatchObject({ userId: sub });
  active = false;
  expect(await check()).toMatchObject({ userId: sub });
  expect(await verify({ jti: 'another' })).toBeNull();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.advanceTimersByTime(30_000);
    expect(await check()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('verification outages do not challenge clients to log in again', async () => {
  platform.mcp = { resourceUrl: () => resource };
  platform.auth = {
    ...original,
    issuer: () => issuer,
    verifyAccessToken: async () => {
      throw new TypeError('Network unavailable');
    },
  };
  const response = await post('token');
  expect(response?.status).toBe(503);
  expect(response?.headers.has('www-authenticate')).toBe(false);
});

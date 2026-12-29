import * as analytics from '#/analytics/server';
import { afterEach, expect, test, vi } from 'vitest';
import { errors, exportJWK, SignJWT } from 'jose';
import { eq } from 'drizzle-orm';
import { personalTokens, dashboardGrants } from '#/db/schema';
import { platform } from '#/platform/index.server';
import { verifyAccessToken } from '#/platform/adapters/oidc-flow';
import { database, withDatabaseScope } from '#/server/database.server';
import { withEditSession } from '#/server/edit-session.server';
import { handleRest } from '#/rest/http.server';
import { manageTokens } from '#/rest/tokens.server';
import { discovery, issuer, issuerKeys } from './doubles/oidc';
import {
  callService,
  createDashboard,
  signInToNewWorkspace,
  seedDataSource,
  scorecardDefinition,
  signInAsColleague,
  signInAsOwner,
} from './fixtures';

const resource = 'https://app.test/v1';
const original = platform.auth;
afterEach(() => {
  platform.auth = original;
  delete platform.rest;
  delete platform.mcp;
});
function configureRest(enabled = true) {
  platform.rest = { enabled, resourceUrl: resource, clientIds: ['reports'] };
  platform.mcp = {
    resourceUrl: () => 'https://app.test/mcp',
    scopes: { read: 'read', write: 'edit' },
  };
  platform.auth = {
    ...original,
    issuer: () => issuer,
    verifyAccessToken,
    personalTokenRole: async () => ({ isAdmin: true }),
  };
}
async function request(
  token: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  method = body ? 'POST' : 'GET',
) {
  const result = await withDatabaseScope(
    platform.database,
    () =>
      handleRest(
        new Request(resource + path, {
          method,
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
            ...headers,
          },
          body: JSON.stringify(body),
        }),
      ),
    true,
  );
  return result!;
}
async function issue(workspaceId: string, edit = true) {
  const token = await manageTokens({
    action: 'create',
    workspaceId,
    edit,
    name: 'reports',
    days: 30,
  });
  if (!token.secret) throw new Error('Expected secret');
  return token.secret;
}
test('disabling REST blocks existing tokens and new issuance', async () => {
  const workspace = await signInToNewWorkspace();
  configureRest();
  const token = await issue(workspace.workspaceId);
  configureRest(false);
  expect((await request(token, '/dashboards')).status).toBe(404);
  await expect(issue(workspace.workspaceId)).rejects.toMatchObject({ status: 404 });
});

test('personal access follows current workspace membership and token lifetime', async () => {
  const workspace = await signInToNewWorkspace();
  expect((await request('none', '/dashboards')).status).toBe(404);
  await expect(issue(workspace.workspaceId)).rejects.toMatchObject({ status: 404 });
  configureRest();
  const read = await issue(workspace.workspaceId, false);
  signInAsColleague(workspace);
  const other = await createDashboard();
  signInAsOwner(workspace);
  const path = '/dashboards/' + other.id;
  expect((await request(read, path)).status).toBe(200);
  expect((await request(read, path, undefined, {}, 'DELETE')).status).toBe(403);
  expect(
    (await request(read, '/operations/updateDashboard', { dashboardId: other.id, name: 'No' }))
      .status,
  ).toBe(403);
  platform.auth.personalTokenRole = async () => ({ isAdmin: false });
  expect((await request(read, path)).status).toBe(403);
  platform.auth.personalTokenRole = async () => null;
  expect((await request(read, path)).status).toBe(401);
  configureRest();
  const list = await manageTokens({ action: 'list' });
  if (!list.items) throw new Error('Expected items');
  expect(list.items[0].lastUsedAt).toBeTruthy();
  expect(JSON.stringify(list)).not.toContain(read);
  await database()
    .update(personalTokens)
    .set({ expiresAt: new Date(0).toISOString() })
    .where(eq(personalTokens.id, list.items[0].id));
  expect((await request(read, path)).status).toBe(401);
  const write = await issue(workspace.workspaceId);
  const items = await manageTokens({ action: 'list' });
  if (!items.items) throw new Error('Expected items');
  await manageTokens({ action: 'revoke', id: items.items.find((item) => item.edit)!.id });
  expect((await request(write, path)).status).toBe(401);
});

test('workspace IDs allow one creation and protect subsequent replacements', async () => {
  configureRest();
  const token = await issue((await signInToNewWorkspace()).workspaceId);
  const id = 'campaign-123-weekly';
  const path = '/dashboards/' + id;
  const report = { version: 1, name: 'Report', pages: [{ id: 'home', name: 'Home', widgets: [] }] };
  const create = () => request(token, path, report, {}, 'PUT');
  const results = await Promise.all([create(), create()]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 428]);
  const current = await request(token, path);
  expect(await current.json()).toMatchObject({ data: { id, definition: { name: 'Report' } } });
  const headers = { 'If-Match': current.headers.get('etag')! };
  const replace = () => request(token, path, { ...report, name: 'Updated' }, headers, 'PUT');
  expect((await replace()).status).toBe(200);
  expect((await replace()).status).toBe(409);
  expect(
    await (
      await request(token, '/operations/setDashboardFavorite', { dashboardId: id, favorite: true })
    ).json(),
  ).toEqual({ data: { dashboardId: id, favorite: true } });
  expect(await (await request(token, '/dashboards')).json()).toMatchObject({
    data: { items: [{ id, name: 'Updated', favorite: true }] },
  });
  expect((await request(token, path + '/duplicate', { name: 'Copy' })).status).toBe(200);
  const other = await issue((await signInToNewWorkspace()).workspaceId);
  expect((await request(other, path)).status).toBe(404);
  expect((await request(other, path, report, {}, 'PUT')).status).toBe(201);
  expect((await request(token, path, undefined, {}, 'DELETE')).status).toBe(200);
  expect((await request(token, path, report, headers, 'PUT')).status).toBe(404);
  expect((await request(other, path)).status).toBe(200);
});

test('full creation, retry, human edits, locks, incremental edits and replacement', async () => {
  configureRest();
  const workspace = await signInToNewWorkspace();
  const token = await issue(workspace.workspaceId);
  const source = await seedDataSource(workspace);
  const definition = scorecardDefinition(source);
  const widget = { id: 'sales', layout: { x: 0, y: 0, width: 4, height: 3 }, definition };
  const report = {
    version: 1,
    name: 'Report',
    pages: [{ id: 'home', name: 'Home', widgets: [widget] }],
  };
  const key = { 'Idempotency-Key': 'new' };
  const create = () => request(token, '/dashboards', report, key);
  const invalid = {
    ...report,
    pages: [
      {
        ...report.pages[0],
        widgets: [{ ...widget, definition: { ...definition, dateRangeFieldId: 'missing' } }],
      },
    ],
  };
  expect((await request(token, '/dashboards', invalid, key)).status).toBe(400);
  expect((await request(token, '/dashboards/validate', report)).status).toBe(200);
  expect(await (await request(token, '/dashboards')).json()).toMatchObject({ data: { items: [] } });
  const [first, second] = await Promise.all([create(), create()]);
  expect(first.status).toBe(200);
  const { data } = (await first.json()) as { data: { id: string; revision: string } };
  expect(await second.json()).toEqual({ data });
  expect((await request(token, '/dashboards', { ...report, name: 'Changed' }, key)).status).toBe(
    409,
  );
  const dashboardId = data.id;
  const path = '/dashboards/' + dashboardId;
  const current = await request(token, path);
  const {
    data: { definition: doc },
  } = (await current.json()) as {
    data: { definition: { pages: { widgets: { revision: string }[] }[] } };
  };
  const edit = {
    dashboardId,
    widgetId: widget.id,
    baseRevision: doc.pages[0].widgets[0].revision,
    definition: { ...definition, title: 'Gross' },
  };
  await callService({ action: 'updateDashboard', dashboardId, name: 'Human' });
  const stale = { 'If-Match': current.headers.get('etag')! };
  expect((await request(token, '/operations/updateWidget', edit, stale)).status).toBe(409);
  const changed = await request(token, '/operations/updateWidget', edit);
  expect(await changed.json()).toMatchObject({
    data: {
      definition: { name: 'Human', pages: [{ widgets: [{ definition: { title: 'Gross' } }] }] },
    },
  });
  const replace = () =>
    request(
      token,
      path,
      report,
      { 'If-Match': changed.headers.get('etag')!, 'Idempotency-Key': 'replace' },
      'PUT',
    );
  const presence = (claims: string[]) =>
    withEditSession('tab-owner-0000000000000001', () =>
      callService({ action: 'syncPresence', dashboardId, claims }),
    );
  await presence(['sales']);
  expect((await replace()).status).toBe(423);
  await presence([]);
  expect((await replace()).status).toBe(200);
  expect((await replace()).status).toBe(200);
  await signInToNewWorkspace();
  const foreign = await createDashboard();
  expect((await request(token, '/dashboards/' + foreign.id)).status).toBe(404);
});

test('OIDC requires the REST audience, approved party and configured scopes', async () => {
  configureRest();
  const { privateKey, publicKey } = await issuerKeys();
  const key = await exportJWK(publicKey);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.endsWith('/keys')) return Response.json({ keys: [key] });
    if (url.pathname.endsWith('/introspect')) return Response.json({ active: true });
    return Response.json(discovery);
  });
  const sub = crypto.randomUUID();
  const sign = (extra: object) =>
    new SignJWT({
      iss: issuer,
      aud: resource,
      scope: 'read edit',
      typ: 'Bearer',
      azp: 'reports',
      sub,
      exp: Math.floor(Date.now() / 1000) + 120,
      ...extra,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey);
  for (const extra of [{ aud: 'https://app.test/mcp' }, { azp: 'other' }, { exp: 1 }])
    expect((await request(await sign(extra), '/dashboards')).status).toBe(401);
  const token = await sign({});
  const saved = await request(
    token,
    '/dashboards',
    { version: 1, name: 'OAuth' },
    { 'Idempotency-Key': 'new' },
  );
  expect(saved.status).toBe(200);
  const {
    data: { id },
  } = (await saved.json()) as { data: { id: string } };
  expect(
    (await request(token, '/operations/addPage', { dashboardId: id, name: 'Costs' })).status,
  ).toBe(200);
  expect(await (await request(token, '/dashboards/' + id)).json()).toMatchObject({
    data: { definition: { pages: [{ name: 'Overview' }, { name: 'Costs' }] } },
  });
});

test('a viewer can conditionally star a report with only hidden pages', async () => {
  configureRest();
  const workspace = await signInToNewWorkspace();
  const dashboard = await createDashboard();
  await callService({
    action: 'updatePage',
    dashboardId: dashboard.id,
    pageId: dashboard.pages[0].id,
    hidden: true,
  });
  const viewer = signInAsColleague(workspace);
  await database().insert(dashboardGrants).values({
    dashboardId: dashboard.id,
    clerkUserId: viewer,
    grantedBy: workspace.userId,
    grantedAt: new Date().toISOString(),
    role: 'viewer',
  });
  platform.auth.personalTokenRole = async () => ({ isAdmin: false });
  const token = await issue(workspace.workspaceId);
  const report = await request(token, '/dashboards/' + dashboard.id);
  expect(await report.json()).toMatchObject({
    data: { role: 'viewer', definition: { pages: [] } },
  });
  const headers = { 'If-Match': report.headers.get('etag')! };
  const favorite = await request(
    token,
    '/operations/setDashboardFavorite',
    { dashboardId: dashboard.id, favorite: true },
    headers,
  );
  expect(await favorite.json()).toMatchObject({ data: { favorite: true } });
  expect(
    (
      await request(
        token,
        '/operations/updateDashboard',
        { dashboardId: dashboard.id, name: 'Denied' },
        headers,
      )
    ).status,
  ).toBe(403);
});

test('a date control keeps its range across full and targeted writes', async () => {
  configureRest();
  const token = await issue((await signInToNewWorkspace()).workspaceId);
  const definition = { type: 'dateControl' };
  const widget = { id: 'dates', layout: { x: 0, y: 0, width: 4, height: 2 }, definition };
  const report = {
    version: 1,
    name: 'Report',
    pages: [{ id: 'home', name: 'Home', widgets: [widget] }],
  };
  const saved = await request(token, '/dashboards', report, { 'Idempotency-Key': 'new' });
  const {
    data: { id },
  } = (await saved.json()) as { data: { id: string } };
  const current = (await (await request(token, '/dashboards/' + id)).json()) as {
    data: {
      controlState: { dateRange: unknown };
      definition: { pages: { widgets: { revision: string }[] }[] };
    };
  };
  const result = await request(token, '/operations/updateWidget', {
    dashboardId: id,
    widgetId: widget.id,
    baseRevision: current.data.definition.pages[0].widgets[0].revision,
    definition,
  });
  expect(await result.json()).toMatchObject({ data: { controlState: current.data.controlState } });
});

test('a signing key timeout is a temporary authentication outage', async () => {
  configureRest();
  platform.auth.verifyAccessToken = async () => {
    throw new errors.JWKSTimeout();
  };
  const response = await request('token', '/dashboards');
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: { code: 'auth_unavailable' } });
});

test('REST reports authentication outages without exposing provider credentials', async ({
  onTestFinished,
}) => {
  configureRest();
  const track = vi.spyOn(analytics, 'trackApiRequest');
  onTestFinished(() => track.mockRestore());
  platform.auth.verifyAccessToken = async () => {
    const failure = new Error('Bearer private-token', { cause: new Error('private-token') });
    failure.stack = failure.toString() + '\n    at verify (/app/auth.js:2:10)';
    throw failure;
  };
  const response = await request('private-token', '/dashboards');
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('private-token');
  const event = track.mock.lastCall?.[0];
  expect(event).toMatchObject({
    status: 503,
    source: 'rest',
    errorCode: 'auth_unavailable',
    error: { stack: expect.stringContaining('/app/auth.js:2:10') },
  });
  const error = event?.error;
  if (!(error instanceof Error)) throw new Error('Expected an exception');
  expect(error.message).not.toContain('private-token');
  expect(error.stack).not.toContain('private-token');
  expect(error.cause).toBeUndefined();
});

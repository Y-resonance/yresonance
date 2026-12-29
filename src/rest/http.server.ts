import { errors } from 'jose';
import { z } from 'zod';
import { trackApiRequest } from '#/analytics/server';
import { apiRequestSchema } from '#/api/contracts';
import { handleBrowserUploadRequest } from '#/data/internal-r2';
import { readRequestBytes, BodyTooLargeError } from '#/http/body';
import type { McpIdentity } from '#/platform/config';
import { platform } from '#/platform/index.server';
import { mcpIdentity, requireSession } from '#/server/auth.server';
import { getVersion } from '#/server/collaboration.server';
import { inTransaction } from '#/server/database.server';
import { ApiError } from '#/server/errors';
import { uploadImageAsset, serveImageAsset, imageUploadLimit } from '#/server/image-assets.server';
import { dashboardSaveActions, executeRequest } from '#/server/service.server';
import { personalIdentity } from './tokens.server';
import { buildDocument } from './definition.server';
import { publicDefinition } from './definition';
import {
  dashboardList,
  resolveDashboardId,
  readDashboard,
  writeDashboard,
  removeDashboard,
  checkRevision,
} from './dashboards.server';
import { routes, isRead, type Operation } from './operations';
import { openApi } from './openapi';

const paths = routes.map(([method, path, operation]) => ({
  method,
  operation,
  pattern: new RegExp('^/v1' + path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)') + '$'),
}));
const limit = 1024 * 1024;
async function json(request: Request): Promise<unknown> {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    throw new ApiError(415, 'unsupported_media_type', 'Use application/json.');
  try {
    return JSON.parse(
      new TextDecoder().decode((await readRequestBytes(request, limit)) ?? undefined),
    );
  } catch (error) {
    if (error instanceof BodyTooLargeError)
      throw new ApiError(413, 'request_too_large', 'Maximum JSON size is 1 MiB.');
    throw new ApiError(400, 'invalid_json', 'Expected a JSON body.');
  }
}

async function dispatch(
  request: Request,
  operation: Operation,
  params: Record<string, string>,
  resource: string,
  clientId: string,
  edit: boolean,
) {
  const { id, assetId, key } = params;
  const url = new URL(request.url);
  const match = request.headers.get('If-Match');
  switch (operation) {
    case 'listDashboards':
      return dashboardList(resource, url.searchParams);
    case 'getDashboard':
      return readDashboard(resource, await resolveDashboardId(id), edit, id);
    case 'deleteDashboard':
      await removeDashboard(await resolveDashboardId(id), match);
      return { id, deleted: true };
    case 'createDashboard':
    case 'duplicateDashboard':
    case 'replaceDashboard':
      return writeDashboard(
        resource,
        operation,
        id ?? '',
        await json(request),
        request.headers,
        clientId,
      );
    case 'validateDashboard':
      await buildDocument(await json(request));
      return { valid: true };
    case 'uploadAsset':
      return uploadImageAsset(request, await resolveDashboardId(id));
    case 'getAsset':
      url.searchParams.delete('share');
      return serveImageAsset(
        new Request(url, { headers: { Accept: request.headers.get('accept') ?? '' } }),
        await resolveDashboardId(id),
        assetId,
      );
    case 'uploadData': {
      const { userId, workspace } = await requireSession();
      const response = await handleBrowserUploadRequest(request, key, platform.storage, {
        userId,
        workspaceId: workspace.id,
        workspacePrefix: workspace.r2Prefix,
      });
      if (!response.ok) throw new ApiError(response.status, 'upload_failed', await response.text());
      return response;
    }
  }
  const args = z.record(z.string(), z.unknown()).parse(await json(request));
  const input = apiRequestSchema.parse({ ...args, action: operation, shareToken: undefined });
  const publicId = 'dashboardId' in input ? input.dashboardId : undefined;
  if ('dashboardId' in input && input.dashboardId)
    input.dashboardId = await resolveDashboardId(input.dashboardId);
  if (input.action === 'copyWidget')
    input.fromDashboardId = await resolveDashboardId(input.fromDashboardId);
  if (input.action === 'getVersion') {
    const { version, dashboard } = await getVersion(input);
    return { version, definition: publicDefinition(dashboard) };
  }
  async function execute() {
    const result = await executeRequest(input, request.signal);
    if (input.action === 'setDashboardFavorite')
      return { dashboardId: publicId, favorite: input.favorite };
    return result;
  }
  if (
    'dashboardId' in input &&
    input.dashboardId &&
    (dashboardSaveActions.has(input.action) || (match && !isRead(operation)))
  ) {
    const dashboardId = input.dashboardId;
    return inTransaction(async () => {
      await checkRevision(
        dashboardId,
        match,
        input.action === 'setDashboardFavorite' ? 'viewer' : 'editor',
      );
      const result = await execute();
      return dashboardSaveActions.has(input.action)
        ? readDashboard(resource, dashboardId, false, publicId)
        : result;
    });
  }
  const result = await execute();
  if (result instanceof Blob)
    return new Response(result, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="dashboard.xlsx"',
      },
    });
  if (input.action === 'prepareDatasourceUpload') {
    const upload = z
      .object({ key: z.string(), cleanupToken: z.string(), uploadUrl: z.string() })
      .parse(result);
    return {
      ...upload,
      uploadUrl: upload.uploadUrl.replace(/^\/api\/datasource-upload\//, '/v1/uploads/'),
    };
  }
  return result;
}

let openApiJson: string | undefined;

// Provider errors can contain credentials in messages, nested causes or custom properties.
function restException(error: unknown, code: string) {
  const safe = new Error(code);
  if (error instanceof Error && error.stack?.startsWith(error.toString())) {
    const frames = error.stack
      .slice(error.toString().length)
      .split('\n')
      .filter((line) => /^\s+at /.test(line));
    safe.stack = [safe.toString(), ...frames].join('\n');
  }
  return safe;
}

export async function handleRest(request: Request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/docs/openapi.json')
    return new Response((openApiJson ??= JSON.stringify(openApi(imageUploadLimit()))), {
      headers: { 'Content-Type': 'application/json' },
    });
  if (pathname !== '/v1' && !pathname.startsWith('/v1/')) return;
  const { rest, auth, mcp } = platform;
  if (!rest?.enabled) return new Response(null, { status: 404 });
  const start = Date.now();
  let actor: McpIdentity | null = null;
  let action = 'discovery';
  let status = 500;
  let errorCode: string | undefined;
  let exception: Error | undefined;
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  try {
    const resource = rest.resourceUrl;
    const read = mcp?.scopes?.read ?? 'yresonance:read';
    const write = mcp?.scopes?.write ?? 'yresonance:write';
    const required = [read, ...(auth.requiredScopes ?? [])];
    if (
      !resource ||
      new URL(resource).pathname !== '/v1' ||
      resource === mcp?.resourceUrl() ||
      !read ||
      !write ||
      required.includes(write)
    )
      throw new ApiError(503, 'configuration_error', 'Check REST configuration.');
    if ((pathname === '/v1' || pathname === '/v1/') && request.method === 'GET') {
      status = 200;
      return Response.json(
        {
          resource,
          issuer: auth.issuer?.(),
          oauth: !!rest.clientIds.length,
          personalTokens: !!auth.personalTokenRole,
          read: required,
          edit: [...required, write],
          openapi: '/docs/openapi.json',
          maxJsonBytes: limit,
        },
        { headers },
      );
    }
    const route = paths.find(
      (item) => item.method === request.method && item.pattern.test(pathname),
    );
    if (!route) throw new ApiError(404, 'unknown_operation', 'Unknown operation.');
    action = route.operation;
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (token) {
      const personal = token.startsWith('yr_pat_');
      try {
        actor = personal
          ? await personalIdentity(token, read, write)
          : rest.clientIds.length && auth.verifyAccessToken
            ? await auth.verifyAccessToken(token, resource, read, rest.clientIds)
            : null;
      } catch (error) {
        if (
          error instanceof errors.JWKSTimeout ||
          !(error instanceof errors.JOSEError || error instanceof z.ZodError)
        ) {
          exception = restException(error, 'auth_unavailable');
          throw new ApiError(503, 'auth_unavailable', 'Authentication unavailable.');
        }
      }
      if (actor && !personal) {
        if (!actor.clientId || !rest.clientIds.includes(actor.clientId)) actor = null;
        else if (!required.every((scope) => actor?.scopes.includes(scope)))
          throw new ApiError(403, 'insufficient_scope', 'Required OAuth scopes are missing.');
      }
    }
    if (!actor?.clientId) throw new ApiError(401, 'invalid_token', 'Provide a valid bearer token.');
    const edit = actor.scopes.includes(write);
    if (!isRead(route.operation) && !edit)
      throw new ApiError(403, 'insufficient_scope', 'Edit access required.');
    const params = route.pattern.exec(pathname)?.groups ?? {};
    const result = await mcpIdentity.run(
      { ...actor, resource },
      dispatch,
      request,
      route.operation,
      params,
      resource,
      actor.clientId,
      edit,
    );
    if (result instanceof Response) {
      status = result.status;
      result.headers.set('Cache-Control', 'private, no-store');
      return result;
    }
    if (
      result &&
      typeof result === 'object' &&
      'revision' in result &&
      typeof result.revision === 'string'
    )
      headers.set('ETag', '"' + result.revision + '"');
    status = route.operation === 'replaceDashboard' && !request.headers.has('If-Match') ? 201 : 200;
    return Response.json({ data: result ?? null }, { headers, status });
  } catch (error) {
    const failure =
      error instanceof ApiError
        ? error
        : error instanceof z.ZodError
          ? new ApiError(
              400,
              'invalid_request',
              'Invalid fields.',
              error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
            )
          : new ApiError(500, 'internal_error', 'The request failed.');
    status = failure.status;
    errorCode = failure.code;
    if (status >= 500) exception ??= restException(error, failure.code);
    if (status === 401) headers.set('WWW-Authenticate', 'Bearer');
    return Response.json(
      { error: { code: errorCode, message: failure.message, issues: failure.issues } },
      { headers, status },
    );
  } finally {
    const event = {
      action,
      status,
      errorCode,
      durationMs: Date.now() - start,
      userId: actor?.userId,
      orgId: actor?.orgId,
      integrationId: actor?.clientId,
    };
    console.info('yresonance.rest', event);
    trackApiRequest({
      ...event,
      source: 'rest',
      error: exception,
      request: new Request(new URL('/v1', request.url)),
    });
  }
}

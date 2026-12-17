import { errors } from 'jose';
import { z } from 'zod';
import { trackApiRequest } from '#/analytics/server';
import type { ApiRequest } from '#/api/contracts';
import { BodyTooLargeError, readRequestBytes } from '#/http/body';
import { platform } from '#/platform/index.server';
import type { McpIdentity } from '#/platform/config';
import { mcpIdentity } from '#/server/auth.server';
import { ApiError } from '#/server/errors';
import { executeRequest } from '#/server/service.server';
import { listTools, toolRequest } from './tools';

const metadataPath = '/.well-known/oauth-protected-resource/mcp';
const modern = '2026-07-28';
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26'];
const supportedVersions = [modern, ...legacy];
const serverInfo = { name: 'yresonance', version: '1' };
const capabilities = { tools: {} };
const object = z.record(z.string(), z.unknown());
const message = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number().int(), z.string()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});
const parameters = z
  .object({
    _meta: object.optional(),
    protocolVersion: z.string().optional(),
    name: z.string().optional(),
    arguments: object.optional(),
  })
  .default({});

function toolHeader(value: string | null) {
  if (!value?.startsWith('=?base64?') || !value.endsWith('?=')) return value;
  try {
    return atob(value.slice(9, -2));
  } catch {
    return null;
  }
}

export async function handleMcp(request: Request) {
  const { pathname } = new URL(request.url);
  if (!['/mcp', metadataPath, '/.well-known/oauth-protected-resource'].includes(pathname)) return;
  const { auth, mcp } = platform;
  if (!mcp || !auth.issuer || !auth.verifyAccessToken) return new Response(null, { status: 404 });
  const resource = mcp.resourceUrl();
  const { origin } = new URL(resource);
  const read = mcp.scopes?.read ?? 'yresonance:read';
  const write = mcp.scopes?.write ?? 'yresonance:write';
  const required = [read, ...(auth.requiredScopes ?? [])];
  if (!read || !write || required.includes(write)) return new Response(null, { status: 503 });
  const started = Date.now();
  let identity: McpIdentity | null = null;
  let input: ApiRequest | undefined;
  let output: unknown;
  let action = 'mcp_connect';
  const track = (status: number, errorCode?: string) =>
    trackApiRequest({
      request: new Request(resource),
      source: 'mcp',
      action,
      status,
      errorCode,
      input,
      output,
      userId: identity?.userId,
      orgId: identity?.orgId,
      durationMs: Date.now() - started,
    });
  function deny(status: number, code: string, scopes = required) {
    track(status, code);
    return new Response(null, {
      status,
      headers: {
        'WWW-Authenticate': `Bearer resource_metadata="${origin}${metadataPath}", scope="${scopes.join(' ')}"${code === 'missing_token' ? '' : `, error="${code}"`}`,
        'Cache-Control': 'no-store',
      },
    });
  }
  if (request.headers.has('origin') && request.headers.get('origin') !== origin)
    return deny(403, 'invalid_origin');
  if (pathname !== '/mcp')
    return Response.json({
      resource,
      authorization_servers: [auth.issuer()],
      scopes_supported: [...required, write],
      bearer_methods_supported: ['header'],
    });
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return deny(401, 'missing_token');
  try {
    identity = await auth.verifyAccessToken(token, resource, read);
  } catch (e) {
    if (
      e instanceof z.ZodError ||
      e instanceof errors.JWTInvalid ||
      e instanceof errors.JWTClaimValidationFailed ||
      e instanceof errors.JWTExpired ||
      e instanceof errors.JWSInvalid ||
      e instanceof errors.JWSSignatureVerificationFailed ||
      e instanceof errors.JWKSNoMatchingKey ||
      e instanceof errors.JOSEAlgNotAllowed ||
      e instanceof errors.JOSENotSupported
    )
      return deny(401, 'invalid_token');
    track(503, 'verification_unavailable');
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!identity) return deny(401, 'invalid_token');
  if (!required.every((scope) => identity?.scopes.includes(scope)))
    return deny(403, 'insufficient_scope');
  const canWrite = identity.scopes.includes(write);
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return new Response(null, { status: 415 });
  const version = request.headers.get('MCP-Protocol-Version');
  let id: string | number | undefined;
  function error(code: number, message: string, status = 400, data?: unknown) {
    track(status >= 400 ? status : 400, 'rpc_error');
    return Response.json({ jsonrpc: '2.0', id, error: { code, message, data } }, { status });
  }
  function success(payload: object, status = 200, errorCode?: string) {
    track(status, errorCode);
    const result =
      version === modern
        ? {
            ...payload,
            resultType: 'complete',
            ...(method === 'server/discover' || method === 'tools/list'
              ? { ttlMs: 0, cacheScope: 'private' }
              : {}),
            _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo },
          }
        : payload;
    return Response.json(
      { jsonrpc: '2.0', id, result },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  let body: unknown;
  try {
    body = JSON.parse(
      new TextDecoder().decode((await readRequestBytes(request, 1024 * 1024)) ?? undefined),
    );
  } catch (e) {
    return error(-32700, 'Invalid JSON', e instanceof BodyTooLargeError ? 413 : 400);
  }
  const parsed = message.safeParse(body);
  if (!parsed.success) return error(-32600, 'Invalid request');
  const { method } = parsed.data;
  id = parsed.data.id;
  const validated = parameters.safeParse(parsed.data.params);
  if (!validated.success) return error(-32602, 'Invalid params');
  const params = validated.data;
  const declared = params._meta?.['io.modelcontextprotocol/protocolVersion'];
  if (version && !supportedVersions.includes(version))
    return error(-32022, 'Unsupported protocol version', 400, {
      supported: supportedVersions,
      requested: version,
    });
  if (version === modern || declared !== undefined || method === 'server/discover') {
    if (
      declared === undefined ||
      !object.safeParse(params._meta?.['io.modelcontextprotocol/clientCapabilities']).success
    )
      return error(-32602, 'Missing request metadata');
    if (
      version !== modern ||
      declared !== version ||
      request.headers.get('Mcp-Method') !== method ||
      (method === 'tools/call' && toolHeader(request.headers.get('Mcp-Name')) !== params.name)
    )
      return error(-32020, 'Header mismatch');
  }
  if (id === undefined)
    return method.startsWith('notifications/')
      ? new Response(null, { status: 202 })
      : error(-32600, 'Missing request id');
  const instructions = `Workspace: ${identity.orgSlug ?? identity.orgId} (${identity.orgId}). Access: ${canWrite ? 'read/write' : 'read only'}. Use listDashboards for dashboard IDs and getDashboard for page and widget IDs.`;
  switch (method) {
    case 'server/discover':
      return success({
        supportedVersions,
        capabilities,
        instructions,
      });
    case 'initialize':
      return success({
        protocolVersion:
          params.protocolVersion && legacy.includes(params.protocolVersion)
            ? params.protocolVersion
            : legacy[0],
        serverInfo,
        capabilities,
        instructions,
      });
    case 'ping':
      return success({});
    case 'tools/list':
      action = 'mcp_list';
      return success({ tools: listTools(canWrite) });
    case 'tools/call': {
      if (!params.name) return error(-32602, 'Missing tool name');
      action = 'mcp_call';
      try {
        input = toolRequest(params.name, params.arguments ?? {}, canWrite);
        output = await mcpIdentity.run(identity, executeRequest, input);
        return success({ content: [{ type: 'text', text: JSON.stringify(output ?? null) }] });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'insufficient_scope')
          return deny(403, e.code, [...required, write]);
        if (e instanceof ApiError && e.code === 'unknown_tool')
          return error(-32602, e.message, 200);
        const failure =
          e instanceof ApiError
            ? e
            : e instanceof z.ZodError
              ? new ApiError(
                  400,
                  'invalid_arguments',
                  'Invalid tool arguments: ' + e.issues.map((i) => i.path.join('.')).join(', '),
                )
              : new ApiError(500, 'tool_failed', 'Tool failed.');
        return success(
          { isError: true, content: [{ type: 'text', text: failure.message }] },
          failure.status,
          failure.code,
        );
      }
    }
    default:
      return error(-32601, 'Method not found', version === modern ? 404 : 200);
  }
}

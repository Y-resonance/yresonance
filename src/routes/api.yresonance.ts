import { platform } from '#/platform/index.server';
import { BodyTooLargeError, readRequestBytes } from '#/http/body';
import { ZodError } from 'zod';
import { createFileRoute } from '@tanstack/react-router';
import type {} from '@tanstack/react-start';
import { apiRequestSchema, type ApiResponse } from '#/api/contracts';
import { ApiError } from '#/server/errors';
import { executeRequest } from '#/server/service.server';
import { withEditSession } from '#/server/edit-session.server';
import { trackApiRequest } from '#/analytics/server';
import type { ApiRequest } from '#/api/contracts';

export const Route = createFileRoute('/api/yresonance')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const startedAt = Date.now();
        let input: ApiRequest | undefined;
        // Auth identity wins over the browser's correlation header.
        let session: Awaited<ReturnType<typeof platform.auth.requestIdentity>> | undefined;
        try {
          const origin = request.headers.get('origin');
          if (
            (origin && origin !== new URL(request.url).origin) ||
            request.headers.get('sec-fetch-site') === 'cross-site'
          )
            throw new ApiError(
              403,
              'cross_origin_request',
              'Cross-origin API requests are not allowed.',
            );
          if (
            request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
            'application/json'
          )
            throw new ApiError(415, 'unsupported_media_type', 'Use application/json.');
          session = await platform.auth.requestIdentity();
          // An export can outlast the server's idle timeout, but its upload cannot.
          const upload = AbortSignal.timeout(60_000);
          let payload: unknown;
          try {
            payload = JSON.parse(
              new TextDecoder().decode(
                (await readRequestBytes(
                  request,
                  1024 * 1024,
                  AbortSignal.any([request.signal, upload]),
                )) ?? new Uint8Array(),
              ),
            );
          } catch (error) {
            if (upload.aborted)
              throw new ApiError(408, 'request_timeout', 'Request body timed out.');
            if (error instanceof BodyTooLargeError)
              throw new ApiError(413, 'request_too_large', error.message);
            if (error instanceof SyntaxError)
              throw new ApiError(400, 'invalid_request', 'The request must contain valid JSON.');
            throw error;
          }
          input = apiRequestSchema.parse(payload);
          const parsed = input;
          const data = await withEditSession(request.headers.get('X-YRESONANCE-SESSION'), () =>
            executeRequest(parsed, request.signal),
          );
          const body: ApiResponse = { ok: true, data };
          trackApiRequest({
            request,
            input,
            output: data,
            status: 200,
            durationMs: Date.now() - startedAt,
            userId: session.userId,
            orgId: session.orgId,
          });
          if (data instanceof Blob)
            return new Response(data, {
              headers: {
                'Cache-Control': 'private, no-store',
                'Content-Disposition': 'attachment; filename="dashboard.xlsx"',
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              },
            });
          return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
        } catch (error) {
          const status =
            error instanceof ApiError ? error.status : error instanceof ZodError ? 400 : 500;
          const body: ApiResponse = {
            ok: false,
            error: {
              code:
                error instanceof ApiError
                  ? error.code
                  : error instanceof ZodError
                    ? 'invalid_request'
                    : 'internal_error',
              message:
                error instanceof ApiError
                  ? error.message
                  : error instanceof ZodError
                    ? 'The request is invalid.'
                    : 'yresonance could not complete the request.',
              issues:
                error instanceof ZodError
                  ? error.issues
                      .slice(0, 20)
                      .map(({ code, path, message }) => ({ code, path, message }))
                  : error instanceof ApiError
                    ? error.issues
                    : undefined,
            },
          };
          if (!(error instanceof ApiError) && !(error instanceof ZodError))
            console.error(
              JSON.stringify({
                event: 'api_request_failed',
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          trackApiRequest({
            request,
            input,
            status,
            durationMs: Date.now() - startedAt,
            error,
            errorCode: body.error.code,
            userId: session?.userId,
            orgId: session?.orgId,
          });
          return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
        }
      },
    },
  },
});

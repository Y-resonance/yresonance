import { createFileRoute } from '@tanstack/react-router';
import { manageTokens, tokenCommand } from '#/rest/tokens.server';
import { ApiError } from '#/server/errors';
import { readRequestBytes, BodyTooLargeError } from '#/http/body';

export const Route = createFileRoute('/api/personal-tokens')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const headers = { 'Cache-Control': 'private, no-store' };
        if (
          request.headers.get('origin') !== new URL(request.url).origin ||
          request.headers.get('content-type') !== 'application/json'
        )
          return new Response(null, { status: 403 });
        try {
          const bytes = await readRequestBytes(request, 4096);
          const command = tokenCommand.safeParse(
            JSON.parse(new TextDecoder().decode(bytes ?? undefined)),
          );
          if (!command.success) return new Response(null, { status: 400 });
          return Response.json(await manageTokens(command.data), { headers });
        } catch (error) {
          return new Response(null, {
            headers,
            status:
              error instanceof ApiError
                ? error.status
                : error instanceof SyntaxError || error instanceof BodyTooLargeError
                  ? 400
                  : 500,
          });
        }
      },
    },
  },
});

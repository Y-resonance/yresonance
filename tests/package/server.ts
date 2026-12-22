// Serves the built app with Bun: static client files first, everything else through the app.
import { join } from 'node:path';
import app from './dist/server/server.js';

const client = join(import.meta.dir, 'dist/client');

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  // Bun closes connections after 10 idle seconds by default; queries may take longer.
  idleTimeout: 60,
  async fetch(request, server) {
    const url = new URL(request.url);
    // The API allows 60 seconds for the request body and five minutes for Excel generation.
    if (
      request.method === 'POST' &&
      url.pathname === '/api/yresonance' &&
      request.headers.get('X-YRESONANCE-EXPORT') === 'xlsx'
    )
      server.timeout(request, 0);
    // Docs are prerendered as flat HTML files with extensionless public URLs.
    const path = url.pathname;
    if (request.method === 'GET' && (path === '/docs' || path.startsWith('/docs/'))) {
      const page = Bun.file(join(client, path + '.html'));
      if (await page.exists()) return new Response(page);
    }
    const file = Bun.file(join(client, path));
    if (url.pathname !== '/' && (await file.exists())) return new Response(file);
    // Behind a proxy that ends TLS, pass the public scheme on. The OIDC callback URL and
    // Secure cookies are derived from the request URL.
    if (request.headers.get('x-forwarded-proto') === 'https') url.protocol = 'https:';
    return app.fetch(new Request(url, request));
  },
});
console.log(`yresonance listening on ${server.url}`);

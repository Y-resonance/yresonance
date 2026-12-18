import { createServerFn } from '@tanstack/react-start';
import { ANALYTICS_PROXY_PATH } from '#/analytics/config';

// Read request-specific state once. A static Docs page requests it after first paint.
export const getShellData = createServerFn({ method: 'GET' }).handler(async () => {
  const { getCookie, setResponseHeader } = await import('@tanstack/react-start/server');
  const { platform } = await import('./index.server');
  const { analyticsConfig } = await import('#/analytics/config.server');
  setResponseHeader('Cache-Control', 'private, no-store');
  const config = analyticsConfig();
  return {
    mcpUrl: platform.mcp?.resourceUrl() ?? null,
    analytics: config ? { ...config, host: ANALYTICS_PROXY_PATH } : null,
    session: (await platform.auth.browserSession?.()) ?? null,
    sidebarOpen: getCookie('sidebar_state') !== 'false',
  };
});

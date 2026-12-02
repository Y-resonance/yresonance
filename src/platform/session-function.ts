import { createServerFn } from '@tanstack/react-start';

// Providers with a browser SDK resolve identity there and answer null here.
export const getBrowserSession = createServerFn({ method: 'GET' }).handler(async () => {
  const { platform } = await import('./index.server');
  return (await platform.auth.browserSession?.()) ?? null;
});

// The sidebar component stores its open state in this cookie. Reading it on the server lets a
// collapsed sidebar render collapsed, without first drawing it expanded.
export const getSidebarOpen = createServerFn({ method: 'GET' }).handler(async () => {
  const { getCookie } = await import('@tanstack/react-start/server');
  return getCookie('sidebar_state') !== 'false';
});

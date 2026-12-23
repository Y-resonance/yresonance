import { ApiClientError } from '#/api/client';
import { shellQuery } from '#/platform/session-function';
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query';
import { createRouter } from '@tanstack/react-router';

import { routeTree } from './routeTree.gen';

export function getRouter() {
  function checkSession(error: unknown) {
    if (
      !(error instanceof ApiClientError) ||
      error.status !== 401 ||
      error.code !== 'unauthenticated'
    )
      return;
    // SDK-backed providers own their session. Concurrent 401s share one cookie
    // recheck. The active page decides whether a signed-out visitor needs login.
    const queryKey = shellQuery.queryKey;
    if (queryClient.getQueryData(queryKey)?.session)
      void queryClient.refetchQueries({ queryKey }, { cancelRefetch: false });
  }
  const queryClient = new QueryClient({
    queryCache: new QueryCache({ onError: checkSession }),
    mutationCache: new MutationCache({ onError: checkSession }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: false,
        networkMode: 'always',
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
      mutations: { retry: false, networkMode: 'always' },
    },
  });
  const router = createRouter({
    context: { queryClient },
    routeTree,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}

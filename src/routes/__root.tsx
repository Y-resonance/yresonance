import { McpUrl } from '#/platform/ui';
import { ActionFeedback } from '#/components/action-feedback';
import {
  HeadContent,
  Link,
  Scripts,
  useLocation,
  createRootRouteWithContext,
} from '@tanstack/react-router';
import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { ApiSessionBoundary } from '#/api/query';
import { useEffect, type ReactNode } from 'react';
import { sessionEvents } from '#/api/client';
import { SidebarPreference } from '#/components/ui/sidebar';
import { TooltipProvider } from '#/components/ui/tooltip';
import { AnalyticsProvider } from '#/analytics/provider';
import { isDocsPath } from '#/docs/path';
import { browserAnalytics } from '#/analytics/browser';
import { AuthProvider } from '#/platform/index.ui';
import { getShellData } from '#/platform/session-function';
import { appName } from '#/lib/app-name';
import { pageTitle } from '#/lib/page-title';

import appCss from '../styles.css?url';

const shellQuery = queryOptions({
  queryKey: ['shell'],
  queryFn: () => getShellData(),
  staleTime: Infinity,
});

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async ({ context, location }) => {
    if (!isDocsPath(location.pathname)) await context.queryClient.ensureQueryData(shellQuery);
  },
  headers: () => ({ 'Cache-Control': 'private, no-store' }),
  onCatch: (error) => browserAnalytics()?.captureException(error),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: pageTitle() },
      {
        name: 'description',
        content: `Create and share client reporting dashboards with ${appName}.`,
      },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: () => (
    <main className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-4 text-muted-foreground">This address does not match a page on {appName}.</p>
      <Link to="/" className="mt-6 inline-block text-primary underline underline-offset-4">
        Back to home
      </Link>
    </main>
  ),
});

function RootDocument({ children }: { children: ReactNode }) {
  const docs = useLocation({ select: (location) => isDocsPath(location.pathname) });
  const { data, isPending, refetch } = useQuery({
    ...shellQuery,
    enabled: typeof window !== 'undefined',
  });
  useEffect(() => {
    // SDK-backed providers own their session. Concurrent failures share one recheck.
    if (!data?.session) return;
    const checkSession = () => void refetch({ cancelRefetch: false });
    sessionEvents.addEventListener('unauthenticated', checkSession);
    return () => sessionEvents.removeEventListener('unauthenticated', checkSession);
  }, [data?.session, refetch]);
  return (
    // The pre-paint theme script owns this element's class before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the stored theme (or the OS preference) before first paint,
            so a dark-mode visitor never sees a light flash. Must stay inline
            and ahead of hydration. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}",
          }}
        />
        <HeadContent />
      </head>
      <body>
        <AuthProvider session={data?.session ?? null} pending={isPending}>
          <AnalyticsProvider config={data?.analytics ?? null}>
            <ApiSessionBoundary publicPage={docs}>
              <SidebarPreference value={data?.sidebarOpen ?? true}>
                <McpUrl value={data?.mcpUrl ?? null}>
                  <TooltipProvider>{children}</TooltipProvider>
                </McpUrl>
              </SidebarPreference>
            </ApiSessionBoundary>
          </AnalyticsProvider>
        </AuthProvider>
        <ActionFeedback />
        <Scripts />
      </body>
    </html>
  );
}

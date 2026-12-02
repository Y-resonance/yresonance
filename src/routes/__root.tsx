import { HeadContent, Link, Scripts, createRootRouteWithContext } from '@tanstack/react-router';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { ApiSessionBoundary } from '#/api/query';
import type { ReactNode } from 'react';
import { TooltipProvider } from '#/components/ui/tooltip';
import { AnalyticsProvider } from '#/analytics/provider';
import { getAnalyticsConfig } from '#/analytics/config-function';
import { browserAnalytics } from '#/analytics/browser';
import { AuthProvider } from '#/platform/index.ui';
import { getBrowserSession, getSidebarOpen } from '#/platform/session-function';
import { appName } from '#/lib/app-name';
import { pageTitle } from '#/lib/page-title';

import appCss from '../styles.css?url';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async ({ context }) => {
    const [analytics, session, sidebarOpen] = await Promise.all([
      context.queryClient.ensureQueryData(
        queryOptions({
          queryKey: ['analytics-config'],
          queryFn: () => getAnalyticsConfig(),
        }),
      ),
      // Sign-in and sign-out reload the document, so one read per page load stays current.
      context.queryClient.ensureQueryData(
        queryOptions({
          queryKey: ['browser-session'],
          queryFn: () => getBrowserSession(),
        }),
      ),
      // Only the first render needs it; later toggles stay in the browser.
      context.queryClient.ensureQueryData(
        queryOptions({
          queryKey: ['sidebar-open'],
          queryFn: () => getSidebarOpen(),
          staleTime: Infinity,
        }),
      ),
    ]);
    return { analytics, session, sidebarOpen };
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
  const { analytics, session } = Route.useLoaderData();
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
        <AuthProvider session={session ?? null}>
          <AnalyticsProvider config={analytics ?? null}>
            <ApiSessionBoundary>
              <TooltipProvider>
                {children}
                <Scripts />
              </TooltipProvider>
            </ApiSessionBoundary>
          </AnalyticsProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

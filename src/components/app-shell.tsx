import { Link, useLoaderData, useLocation } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { browserAnalytics } from '#/analytics/browser';
import { AppSidebar } from '#/components/app-sidebar';
import { GetAccessButton, SignInAction } from '#/components/auth-actions';
import { GitHubStarButton } from '#/components/github-link';
import { GlobalSearch } from '#/components/global-search';
import { ThemeToggle } from '#/components/theme-toggle';
import { UserMenu } from '#/components/user-menu';
import { Button } from '#/components/ui/button';
import { SidebarProvider, SidebarTrigger } from '#/components/ui/sidebar';
import { WorkspaceGate } from '#/components/workspace-gate';
import { appName } from '#/lib/app-name';
import { useAuth } from '#/platform/index.ui';

/**
 * Docs and signed-in visitors get the sidebar; everyone else gets the public header bar. `title` names the
 * open page in the signed-in header, which stays pinned while the page scrolls.
 */
export function AppShell({
  children,
  title,
  requireWorkspace = false,
}: {
  children: ReactNode;
  title?: string;
  requireWorkspace?: boolean;
}) {
  const { isLoaded, isSignedIn } = useAuth();
  const docs = useLocation({
    select: ({ pathname }) => pathname === '/docs' || pathname.startsWith('/docs/'),
  });
  const content = requireWorkspace ? <WorkspaceGate>{children}</WorkspaceGate> : children;
  return docs || (isLoaded && isSignedIn) ? (
    <SidebarShell title={title} docs={docs}>
      {content}
    </SidebarShell>
  ) : (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-2 px-2 sm:gap-5 sm:px-6">
          <Link className="min-w-0 truncate font-semibold tracking-tight" to="/">
            {appName}
          </Link>
          {isLoaded ? (
            <div className="ml-auto flex items-center gap-1 sm:gap-2">
              <Link to="/docs" className="text-sm font-medium hover:underline sm:mr-2">
                Docs
              </Link>
              <GitHubStarButton className="hidden sm:inline-flex" />
              <ThemeToggle />
              <SignInAction>
                <Button
                  className="hidden px-2 min-[360px]:inline-flex sm:px-3"
                  variant="ghost"
                  size="sm"
                >
                  Sign in
                </Button>
              </SignInAction>
              <GetAccessButton size="sm" />
            </div>
          ) : null}
        </div>
      </header>
      {content}
    </div>
  );
}

// Every route renders its own shell, so the open state lives outside React to survive navigation.
// A full page load starts from the cookie the sidebar component writes, read by the root loader.
let storedOpen: boolean | undefined;

function SidebarShell({
  children,
  title,
  docs,
}: {
  docs: boolean;
  children: ReactNode;
  title?: string;
}) {
  const { isLoaded, isSignedIn } = useAuth();
  const { sidebarOpen } = useLoaderData({ from: '__root__' });
  const [open, setOpen] = useState(docs || (storedOpen ?? sidebarOpen));

  return (
    <SidebarProvider
      persistOpen={!docs}
      open={open}
      onOpenChange={(next) => {
        if (!docs) storedOpen = next;
        setOpen(next);
        browserAnalytics()?.capture('sidebar_toggled', { open: next });
      }}
    >
      <AppSidebar docs={docs} />
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        {/* data-app-header sets --app-header-height and the scroll padding in styles.css. */}
        <header
          data-app-header
          className="sticky top-0 z-40 flex h-(--app-header-height) items-center gap-2 border-b bg-background px-2 sm:px-4"
        >
          <SidebarTrigger aria-label="Menu" />
          {title ? (
            // The full name stays readable on hover when a narrow screen truncates it.
            <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight" title={title}>
              {title}
            </h1>
          ) : (
            // The sidebar carries the name on desktop; on mobile it is hidden in the sheet.
            <Link className="min-w-0 truncate font-semibold tracking-tight md:hidden" to="/">
              {appName}
            </Link>
          )}
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <GlobalSearch />
            <GitHubStarButton className="hidden md:inline-flex" />
            <ThemeToggle />
            {isLoaded &&
              (isSignedIn ? (
                <UserMenu />
              ) : (
                <SignInAction>
                  <Button variant="ghost" size="sm">
                    Sign in
                  </Button>
                </SignInAction>
              ))}
          </div>
        </header>
        {children}
      </div>
    </SidebarProvider>
  );
}

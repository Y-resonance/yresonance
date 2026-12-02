import { Link, useLoaderData } from '@tanstack/react-router';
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

/** Signed-in visitors get the sidebar; everyone else gets the public header bar. */
export function AppShell({
  children,
  requireWorkspace = false,
}: {
  children: ReactNode;
  requireWorkspace?: boolean;
}) {
  const { isLoaded, isSignedIn } = useAuth();
  const content = requireWorkspace ? <WorkspaceGate>{children}</WorkspaceGate> : children;
  return isLoaded && isSignedIn ? (
    <SidebarShell>{content}</SidebarShell>
  ) : (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-background">
        <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-3 px-4 sm:gap-5 sm:px-6">
          <Link className="min-w-0 truncate font-semibold tracking-tight" to="/">
            {appName}
          </Link>
          {isLoaded ? (
            <div className="ml-auto flex items-center gap-1 sm:gap-2">
              <GitHubStarButton className="hidden sm:inline-flex" />
              <ThemeToggle />
              <SignInAction>
                <Button className="hidden min-[360px]:inline-flex" variant="ghost" size="sm">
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

function SidebarShell({ children }: { children: ReactNode }) {
  const { sidebarOpen } = useLoaderData({ from: '__root__' });
  const [open, setOpen] = useState(storedOpen ?? sidebarOpen);

  return (
    <SidebarProvider
      open={open}
      onOpenChange={(next) => {
        storedOpen = next;
        setOpen(next);
        browserAnalytics()?.capture('sidebar_toggled', { open: next });
      }}
    >
      <AppSidebar />
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <header className="flex h-[calc(3.5rem+1px)] items-center gap-2 border-b px-2 sm:px-4">
          <SidebarTrigger aria-label="Menu" />
          {/* The sidebar carries the name on desktop; on mobile it is hidden in the sheet. */}
          <Link className="min-w-0 truncate font-semibold tracking-tight md:hidden" to="/">
            {appName}
          </Link>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <GlobalSearch />
            <GitHubStarButton className="hidden md:inline-flex" />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        {children}
      </div>
    </SidebarProvider>
  );
}

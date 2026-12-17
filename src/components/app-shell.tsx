import { Link } from '@tanstack/react-router';
import { useContext, useState, type ReactNode } from 'react';
import { browserAnalytics } from '#/analytics/browser';
import { AppSidebar, WorkspaceNavigation } from '#/components/app-sidebar';
import { GetAccessButton, SignInAction } from '#/components/auth-actions';
import { GitHubStarButton } from '#/components/github-link';
import { GlobalSearch } from '#/components/global-search';
import { ThemeToggle } from '#/components/theme-toggle';
import { UserMenu } from '#/components/user-menu';
import { Button } from '#/components/ui/button';
import { SidebarPreference, SidebarProvider, SidebarTrigger } from '#/components/ui/sidebar';
import { WorkspaceGate } from '#/components/workspace-gate';
import { appName } from '#/lib/app-name';
import { useAuth } from '#/platform/index.ui';

/**
 * Workspace routes show navigation for signed-in visitors and the public header otherwise.
 * Docs composes SidebarShell directly so the article is visible while auth loads.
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
  const content = requireWorkspace ? <WorkspaceGate>{children}</WorkspaceGate> : children;
  return isLoaded && isSignedIn ? (
    <SidebarShell title={title} sidebar={<WorkspaceNavigation />}>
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
// A direct Docs visit receives the workspace preference after hydration. Local toggles take priority.
let storedOpen: boolean | undefined;

export function SidebarShell({
  children,
  title,
  sidebar,
  persistOpen = true,
}: {
  sidebar: ReactNode;
  persistOpen?: boolean;
  children: ReactNode;
  title?: string;
}) {
  const preference = useContext(SidebarPreference);
  const [open, setOpen] = useState(persistOpen ? storedOpen : true);

  return (
    <SidebarProvider
      persistOpen={persistOpen}
      open={open ?? preference}
      onOpenChange={(next) => {
        if (persistOpen) storedOpen = next;
        setOpen(next);
        browserAnalytics()?.capture('sidebar_toggled', { open: next });
      }}
    >
      <AppSidebar>{sidebar}</AppSidebar>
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
            <AccountControls />
          </div>
        </header>
        {children}
      </div>
    </SidebarProvider>
  );
}

function AccountControls() {
  const { isLoaded, isSignedIn } = useAuth();
  return (
    <div className="flex h-8 w-16 justify-end">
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
  );
}

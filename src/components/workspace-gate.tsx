import type { ReactNode } from 'react';
import { useLocation } from '@tanstack/react-router';
import { SignInAction, SignInRedirect } from './auth-actions';
import { Button } from './ui/button';
import { Skeleton } from '#/components/ui/skeleton';
import { WorkspaceSetup, useAuth, useAuthCapabilities } from '#/platform/index.ui';

/** Holds private routes back until a signed-in user has an active workspace. */
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, orgId } = useAuth();
  const { workspaces, landing } = useAuthCapabilities();

  if (!isLoaded) return <WorkspaceGateLoading />;
  if (!isSignedIn) return landing ? <SignInPrompt /> : <WorkspaceLogin />;
  // A single-workspace provider always supplies its workspace, so there is nothing to choose.
  if (orgId || workspaces === 'single' || !WorkspaceSetup) return children;
  return <WorkspaceSetup fallback={<WorkspaceGateLoading />} />;
}

function WorkspaceLogin() {
  const href = useLocation({ select: (location) => location.href });
  return <SignInRedirect redirectUrl={href} />;
}

function SignInPrompt() {
  return (
    <main className="mx-auto flex max-w-xl flex-col items-center gap-5 py-20">
      <h1 className="text-2xl font-semibold tracking-tight">Sign in to continue</h1>
      <SignInAction>
        <Button>Sign in</Button>
      </SignInAction>
    </main>
  );
}

function WorkspaceGateLoading() {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6 sm:py-20">
      <div className="flex flex-col gap-4" aria-label="Loading workspaces">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    </main>
  );
}

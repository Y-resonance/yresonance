import type { ReactNode } from 'react';
import { useAuth } from '#/platform/index.ui';

export function SignedOut({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  return isLoaded && !isSignedIn ? children : null;
}

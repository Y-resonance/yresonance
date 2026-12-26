import type { SqlDialect } from '#/query/dialect';
import { useAuth } from '#/platform/index.ui';
import { useQueryClient } from '@tanstack/react-query';
import { apiQueryOptions, useApiScope, useApiQuery } from '#/api/query';
import type { BuilderDataSource } from '#/components/dashboard-builder';
import type { SharingState } from '#/components/dashboard-sharing';
import type { ImageAsset } from '#/domain/image-assets';
import type { DashboardDocument } from '#/domain/schema';

export interface DashboardPayload {
  dashboard: DashboardDocument;
  role: 'admin' | 'editor' | 'viewer';
  dataSources: Array<BuilderDataSource & { dialect: SqlDialect }>;
  assets?: ImageAsset[];
  sharing?: SharingState;
}

function dashboardRequest(dashboardId: string) {
  return { action: 'getDashboard', dashboardId, includeSharing: true } as const;
}

export function usePrefetchDashboard() {
  const client = useQueryClient();
  const { isSignedIn, orgId } = useAuth();
  const { scope, ready } = useApiScope();
  return (dashboardId: string) => {
    if (ready && isSignedIn && orgId)
      void client.prefetchQuery(
        apiQueryOptions<DashboardPayload>(scope, dashboardRequest(dashboardId)),
      );
  };
}

/** The dashboard and settings pages share this cache entry, so an edit on one shows on the other. */
export function useDashboardPayload(dashboardId: string, options?: { enabled?: boolean }) {
  // The page title and sidebar also read this query outside the workspace gate.
  const { isSignedIn, orgId } = useAuth();
  return useApiQuery<DashboardPayload>(dashboardRequest(dashboardId), {
    enabled: isSignedIn && Boolean(orgId) && options?.enabled !== false,
  });
}

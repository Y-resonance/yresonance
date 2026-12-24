import { useAuth } from '#/platform/index.ui';
import { useApiQuery } from '#/api/query';
import type { BuilderDataSource } from '#/components/dashboard-builder';
import type { SharingState } from '#/components/dashboard-sharing';
import type { ImageAsset } from '#/domain/image-assets';
import type { DashboardDocument } from '#/domain/schema';

export interface DashboardPayload {
  dashboard: DashboardDocument;
  role: 'admin' | 'editor' | 'viewer';
  dataSources: BuilderDataSource[];
  assets?: ImageAsset[];
  sharing?: SharingState;
}

/** The dashboard and settings pages share this cache entry, so an edit on one shows on the other. */
export function useDashboardPayload(dashboardId: string, options?: { enabled?: boolean }) {
  // The page title and sidebar also read this query outside the workspace gate.
  const { isSignedIn, orgId } = useAuth();
  return useApiQuery<DashboardPayload>(
    {
      action: 'getDashboard',
      dashboardId,
      includeSharing: true,
    },
    { enabled: isSignedIn && Boolean(orgId) && options?.enabled !== false },
  );
}

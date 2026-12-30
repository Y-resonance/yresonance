import { publishedPages } from '#/domain/dashboard-pages';
import { dashboardWidgets } from '#/domain/schema';
import { loadDashboard } from './records.server';
import { and, eq, isNull, getTableColumns, sql } from 'drizzle-orm';
import { shareLinks, dashboardGrants, dashboards, workspaces } from '#/db/schema';
import { ApiError } from './errors';
import { requireIdentity, workspaceSession, type SessionContext } from './auth.server';
import type { DashboardDocument } from '#/domain/schema';
import { database } from './database.server';

export async function authorizeDashboard(
  id: string,
  required: 'viewer' | 'editor',
  shareToken?: string,
) {
  if (shareToken) {
    const loaded = await loadDashboard(id);
    const link = await database().query.shareLinks.findFirst({
      where: and(
        eq(shareLinks.token, shareToken),
        eq(shareLinks.dashboardId, id),
        isNull(shareLinks.revokedAt),
      ),
    });
    if (!link)
      throw new ApiError(
        403,
        'invalid_share_link',
        'This share link is invalid or has been revoked.',
      );
    if (required === 'editor')
      throw new ApiError(403, 'read_only_link', 'Share links are read-only.');
    return {
      ...loaded,
      document: viewerDocument(loaded.document),
      role: 'viewer' as const,
      session: null,
    };
  }
  const { loaded, role, session } = await authorizeMember(id, required, async () => {
    const loaded = await loadDashboard(id);
    return { loaded, workspaceId: loaded.document.workspaceId };
  });
  return {
    ...loaded,
    document: role === 'viewer' ? viewerDocument(loaded.document) : loaded.document,
    role,
    session,
  };
}

export async function authorizePresence(id: string, checkClaims: boolean) {
  const { loaded, session } = await authorizeMember(id, 'editor', async () => {
    // Before schema v3, widgets lived at the root until the dashboard was next saved.
    const widgetIds = sql<string[]>`jsonb_path_query_array(
      ${dashboards.document},
      case when ${dashboards.document} ? 'pages'
        then '$.pages[*].widgets[*].id'::jsonpath
        else '$.widgets[*].id'::jsonpath end
    )`;
    const [row] = await database()
      .select({
        workspaceId: dashboards.workspaceId,
        updatedAt: dashboards.updatedAt,
        widgetIds: checkClaims ? widgetIds : sql<string[]>`'[]'::jsonb`,
      })
      .from(dashboards)
      .where(eq(dashboards.id, id));
    if (!row) throw new ApiError(404, 'dashboard_not_found', 'Dashboard not found.');
    return { loaded: row, workspaceId: row.workspaceId };
  });
  return { ...loaded, userId: session.userId };
}

async function authorizeMember<T>(
  id: string,
  required: 'viewer' | 'editor',
  load: () => Promise<{ loaded: T; workspaceId: string }>,
) {
  const identity = await requireIdentity();
  const [{ loaded, workspaceId }, workspaceRows] = await Promise.all([
    load(),
    database()
      .select()
      .from(workspaces)
      .where(eq(workspaces.clerkOrganizationId, identity.orgId))
      .limit(1),
  ]);
  const session = await workspaceSession(identity, workspaceRows[0]);
  if (workspaceId !== session.workspace.id)
    throw new ApiError(404, 'dashboard_not_found', 'Dashboard not found.');
  if (session.isAdmin) return { loaded, role: 'admin' as const, session };
  const grant = await database().query.dashboardGrants.findFirst({
    where: and(
      eq(dashboardGrants.dashboardId, id),
      eq(dashboardGrants.clerkUserId, session.userId),
    ),
  });
  if (!grant || (required === 'editor' && grant.role !== 'editor'))
    throw new ApiError(
      403,
      'dashboard_access_denied',
      `You need ${required} access to this dashboard.`,
    );
  return {
    loaded,
    role: grant.role as 'editor' | 'viewer',
    session,
  };
}

export async function visibleDashboardRows(session: SessionContext) {
  if (session.isAdmin)
    return database()
      .select({ ...getTableColumns(dashboards), role: sql<string>`'admin'` })
      .from(dashboards)
      .where(eq(dashboards.workspaceId, session.workspace.id));
  return database()
    .select({
      role: dashboardGrants.role,
      id: dashboards.id,
      restId: dashboards.restId,
      workspaceId: dashboards.workspaceId,
      name: dashboards.name,
      document: dashboards.document,
      createdBy: dashboards.createdBy,
      createdAt: dashboards.createdAt,
      updatedAt: dashboards.updatedAt,
    })
    .from(dashboards)
    .innerJoin(dashboardGrants, eq(dashboardGrants.dashboardId, dashboards.id))
    .where(
      and(
        eq(dashboards.workspaceId, session.workspace.id),
        eq(dashboardGrants.clerkUserId, session.userId),
      ),
    );
}

// Viewers only look at dashboards. Workspace-wide changes, such as renaming a datasource, take an
// admin or a member who edits at least one dashboard in the workspace.
export async function isWorkspaceEditor(session: SessionContext) {
  if (session.isAdmin) return true;
  const [grant] = await database()
    .select({ dashboardId: dashboardGrants.dashboardId })
    .from(dashboardGrants)
    .innerJoin(dashboards, eq(dashboards.id, dashboardGrants.dashboardId))
    .where(
      and(
        eq(dashboards.workspaceId, session.workspace.id),
        eq(dashboardGrants.clerkUserId, session.userId),
        eq(dashboardGrants.role, 'editor'),
      ),
    )
    .limit(1);
  return Boolean(grant);
}

export function dashboardUsesDataSource(dashboard: DashboardDocument, dataSourceId: string) {
  return dashboardWidgets(dashboard).some(
    (widget) =>
      'dataSourceId' in widget.definition && widget.definition.dataSourceId === dataSourceId,
  );
}

export function viewerDocument(document: DashboardDocument): DashboardDocument {
  return { ...document, pages: publishedPages(document.pages) };
}

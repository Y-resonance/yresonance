import { usePageDrag } from './page-drag';
import { useState, useEffect, useCallback } from 'react';
import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import {
  BookOpenIcon,
  ChevronRightIcon,
  DatabaseIcon,
  LayoutDashboardIcon,
  Settings2Icon,
  PlusIcon,
} from 'lucide-react';
import { useApiQuery } from '#/api/query';
import {
  PageActionItems,
  PageEditorDialog,
  usePageEditor,
  usePageNavigationLocked,
} from '#/components/dashboard-pages';
import { useDashboardPayload, type DashboardPayload } from '#/components/dashboard-payload';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '#/components/ui/sidebar';
import { activeDashboardPage, pagePath, pageRows, publishedPages } from '#/domain/dashboard-pages';
import { appName } from '#/lib/app-name';
import { useAuth } from '#/platform/index.ui';

// Dashboards live at the root, so it is only active there and on dashboard routes.
// Datasources stays active on its detail routes, such as /datasources/:datasourceId.
const navigation = [
  {
    to: '/',
    label: 'Dashboards',
    icon: LayoutDashboardIcon,
    count: 'dashboards',
    isActive: (pathname: string) => pathname === '/' || pathname.startsWith('/dashboards/'),
  },
  {
    to: '/datasources',
    label: 'Datasources',
    icon: DatabaseIcon,
    count: 'dataSources',
    isActive: (pathname: string) =>
      pathname === '/datasources' || pathname.startsWith('/datasources/'),
  },
] as const;

// The shared frame collapses to an icon rail on desktop and a sheet on mobile.
export function AppSidebar({ children }: { children: React.ReactNode }) {
  const closeMobile = useCloseMobile();

  return (
    <Sidebar collapsible="icon">
      {/* Same height as the top bar, so the two read as one row. */}
      <SidebarHeader className="h-[calc(3.5rem+1px)] justify-center">
        <Link
          className="flex min-w-0 items-center gap-2 rounded-md px-1 outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          to="/"
          onClick={closeMobile}
        >
          <img className="size-6 shrink-0" src="/favicon.svg" alt="" />
          <span className="truncate font-semibold tracking-tight group-data-[collapsible=icon]:hidden">
            {appName}
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent>{children}</SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

export function useCloseMobile() {
  const { isMobile, setOpenMobile } = useSidebar();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

export function WorkspaceNavigation() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const closeMobile = useCloseMobile();
  const counts = useNavigationCounts(pathname);
  const dashboardId = /^\/dashboards\/([^/]+)/.exec(pathname)?.[1];
  const dashboard = useDashboardPayload(dashboardId ?? '', { enabled: false });
  return (
    <>
      <SidebarGroup>
        <SidebarMenu>
          {navigation.map((item) => {
            const count = counts?.[item.count].length;
            return (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  isActive={item.isActive(pathname)}
                  tooltip={count === undefined ? item.label : `${item.label} · ${count}`}
                  render={<Link to={item.to} onClick={closeMobile} />}
                >
                  <item.icon />
                  <span>{item.label}</span>
                </SidebarMenuButton>
                {count === undefined ? null : (
                  <SidebarMenuBadge className="text-muted-foreground">{count}</SidebarMenuBadge>
                )}
              </SidebarMenuItem>
            );
          })}
          {(counts?.isAdmin ?? dashboard.data?.role === 'admin') && (
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="Organization Settings"
                isActive={pathname === '/settings' || pathname === '/metrics'}
                render={<Link to="/settings" onClick={closeMobile} />}
              >
                <Settings2Icon />
                <span>Organization Settings</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Docs" render={<Link to="/docs" onClick={closeMobile} />}>
              <BookOpenIcon />
              <span>Docs</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroup>
      <DashboardPagesNav onNavigate={closeMobile} />
    </>
  );
}

/**
 * The dashboards the user can open and the workspace's datasources, from the same bootstrap read
 * the list pages use. Builder saves refetch every active read, so dashboard routes only show what
 * is already cached instead of reloading both lists after each edit. Before a workspace is chosen
 * there is nothing to count.
 */
function useNavigationCounts(pathname: string) {
  const { orgId } = useAuth();
  const { data } = useApiQuery<{ dashboards: unknown[]; dataSources: unknown[]; isAdmin: boolean }>(
    { action: 'bootstrap' },
    { enabled: Boolean(orgId) && !pathname.startsWith('/dashboards/') },
  );
  return data;
}

/**
 * Pages of the dashboard that is open, or nothing on other routes. Editors get the page actions
 * on each row and "Add page" below. Collapsed to the icon rail, each page shows as its position
 * number with the name as tooltip.
 */
function DashboardPagesNav({ onNavigate }: { onNavigate: () => void }) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const dashboardId = /^\/dashboards\/([^/]+)/.exec(pathname)?.[1];
  const { data, refetch } = useDashboardPayload(dashboardId ?? '', {
    enabled: Boolean(dashboardId),
  });
  return dashboardId && data ? (
    <DashboardPagesList payload={data} refresh={refetch} onNavigate={onNavigate} />
  ) : null;
}

function DashboardPagesList({
  payload,
  refresh,
  onNavigate,
}: {
  payload: DashboardPayload;
  refresh: () => Promise<unknown>;
  onNavigate: () => void;
}) {
  const navigate = useNavigate();
  const { isMobile, state } = useSidebar();
  const search = useLocation({
    select: (location): { page?: string; dateRange?: string; preview?: 'viewer' } =>
      location.search,
  });
  const dashboardId = payload.dashboard.id;
  const canEdit = payload.role !== 'viewer' && search.preview !== 'viewer';
  // Viewer mode previews what a viewer gets, and drafts are hidden from viewers.
  const dashboard = canEdit
    ? payload.dashboard
    : { ...payload.dashboard, pages: publishedPages(payload.dashboard.pages) };
  const activeId = activeDashboardPage(dashboard, search.page)?.id;
  const editor = usePageEditor({
    dataSources: payload.dataSources,
    dashboard,
    pageId: activeId,
    refresh,
    onPageChange: (page) =>
      void navigate({
        to: '/dashboards/$dashboardId',
        params: { dashboardId },
        search: { ...search, page },
      }),
  });
  const locked = usePageNavigationLocked() || editor.saving;
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const expand = useCallback(
    (id: string) =>
      setCollapsed((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : ids)),
    [],
  );
  const pages = canEdit ? editor.pages : dashboard.pages;
  const drag = usePageDrag(pages, locked || !canEdit, editor.move, expand);
  const rows = pageRows(pages);
  const parents = new Set(pages.map((page) => page.parentId));
  const nested = pages.some((page) => page.parentId);
  useEffect(() => {
    const ancestors = pagePath(payload.dashboard.pages, activeId).slice(0, -1);
    setCollapsed((current) => current.filter((id) => !ancestors.some((page) => page.id === id)));
  }, [payload.dashboard.pages, activeId]);
  const hidden = new Set<string>();
  if (dashboard.pages.length < 2 && !canEdit) return null;

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{dashboard.name}</SidebarGroupLabel>
      <SidebarMenu
        aria-label="Dashboard pages"
        className={drag.dragging ? 'relative select-none cursor-grabbing' : 'relative'}
      >
        {drag.line && (
          <li
            aria-hidden
            className="pointer-events-none absolute right-0 z-10 h-0.5 -translate-y-1/2 bg-blue-500"
            style={drag.line}
          />
        )}
        {rows.map(({ page, depth }, index) => {
          const expanded = (!isMobile && state === 'collapsed') || !collapsed.includes(page.id);
          const invisible = page.parentId && hidden.has(page.parentId);
          if (!expanded || invisible) hidden.add(page.id);
          if (invisible) return null;
          const hasChildren = parents.has(page.id);
          return (
            <SidebarMenuItem
              key={page.id}
              data-page-row={page.id}
              className={`flex items-center rounded-md group-data-[collapsible=icon]:ml-0! ${drag.hover === page.id ? 'bg-blue-500/15 ring-2 ring-inset ring-blue-500' : ''} ${drag.dragging === page.id ? 'opacity-45' : ''}`}
              style={{ marginLeft: Math.min(depth, 6) * 16 }}
            >
              {canEdit && pages.length > 1 && drag.handle(page)}
              {hasChildren && (
                <button
                  type="button"
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden"
                  aria-expanded={expanded}
                  aria-label={`${expanded ? 'Collapse' : 'Expand'} ${page.name}`}
                  onClick={() =>
                    setCollapsed((current) =>
                      expanded ? [...current, page.id] : current.filter((id) => id !== page.id),
                    )
                  }
                >
                  <ChevronRightIcon className={expanded ? 'size-4 rotate-90' : 'size-4'} />
                </button>
              )}
              <SidebarMenuButton
                className={nested && !hasChildren ? 'min-w-0 pl-9' : 'min-w-0'}
                isActive={page.id === activeId}
                tooltip={page.name}
                render={
                  <Link
                    disabled={locked}
                    to="/dashboards/$dashboardId"
                    params={{ dashboardId }}
                    search={{ ...search, page: page.id }}
                    onClick={onNavigate}
                  />
                }
              >
                <span
                  aria-hidden="true"
                  className={`${nested ? 'hidden group-data-[collapsible=icon]:flex' : 'flex'} size-4 shrink-0 items-center justify-center text-xs text-muted-foreground tabular-nums`}
                >
                  {index + 1}
                </span>
                <span className="flex-1 truncate">{page.name}</span>
                {page.hidden ? <span className="text-xs text-muted-foreground">Draft</span> : null}
              </SidebarMenuButton>
              {canEdit ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<SidebarMenuAction showOnHover />}
                    aria-label={`Page actions for ${page.name}`}
                    disabled={locked}
                  >
                    <Settings2Icon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side={isMobile ? 'bottom' : 'right'}
                    align={isMobile ? 'end' : 'start'}
                    className="min-w-44"
                  >
                    <PageActionItems editor={editor} page={page} />
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </SidebarMenuItem>
          );
        })}
        {canEdit ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              className="text-muted-foreground"
              tooltip="Add page"
              disabled={locked}
              onClick={() => editor.startAdd()}
            >
              <PlusIcon />
              <span>Add page</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ) : null}
      </SidebarMenu>
      {editor.error && !editor.dialog ? (
        <p className="px-2 pt-2 text-xs text-destructive" role="alert">
          {editor.error}
        </p>
      ) : null}
      <PageEditorDialog editor={editor} />
    </SidebarGroup>
  );
}

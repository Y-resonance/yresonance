import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import {
  ArrowLeftIcon,
  BookOpenIcon,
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
import { articles } from '#/docs/articles';
import { activeDashboardPage } from '#/domain/dashboard-pages';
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

/**
 * Navigation of the signed-in app. Collapses to an icon rail on desktop (top bar button,
 * Ctrl/Cmd+B or the rail edge) and opens as a sheet on mobile. Search, theme and account stay
 * in the top bar. While a dashboard is open its pages are listed below the main navigation.
 * Each workspace section shows how many items it lists, in the tooltip when collapsed.
 */
export function AppSidebar({ docs }: { docs: boolean }) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isSignedIn } = useAuth();
  const { isMobile, setOpenMobile } = useSidebar();
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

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
      <SidebarContent>
        {docs ? (
          <SidebarGroup className="motion-safe:animate-in motion-safe:slide-in-from-right-full">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip={isSignedIn ? 'Back to workspace' : 'Home'}
                  render={<Link to="/" onClick={closeMobile} />}
                >
                  <ArrowLeftIcon />
                  <span>{isSignedIn ? 'Back to workspace' : 'Home'}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Overview"
                  isActive={pathname === '/docs'}
                  render={<Link to="/docs" activeOptions={{ exact: true }} onClick={closeMobile} />}
                >
                  <BookOpenIcon />
                  <span>Overview</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
            <SidebarGroupLabel>Dashboards</SidebarGroupLabel>
            <SidebarMenu aria-label="Articles">
              {articles.map(({ slug, title, sections }, index) => {
                const active = pathname === '/docs/' + slug;
                return (
                  <SidebarMenuItem key={slug}>
                    <SidebarMenuButton
                      tooltip={title}
                      isActive={active}
                      render={<Link to="/docs/$" params={{ _splat: slug }} onClick={closeMobile} />}
                    >
                      <span className="hidden group-data-[collapsible=icon]:inline">
                        {index + 1}
                      </span>
                      <span className="group-data-[collapsible=icon]:sr-only">{title}</span>
                    </SidebarMenuButton>
                    {active && (
                      <ul className="ml-3 border-l pl-3 group-data-[collapsible=icon]:hidden">
                        {sections.map(({ id, heading }) => (
                          <li key={id}>
                            <Link
                              className="block py-1.5 text-sm text-muted-foreground hover:text-foreground"
                              to="/docs/$"
                              params={{ _splat: slug }}
                              hash={id}
                              activeOptions={{ includeHash: true }}
                              onClick={closeMobile}
                            >
                              {heading}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ) : (
          <WorkspaceNavigation pathname={pathname} closeMobile={closeMobile} />
        )}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

function WorkspaceNavigation({
  pathname,
  closeMobile,
}: {
  pathname: string;
  closeMobile: () => void;
}) {
  const counts = useNavigationCounts(pathname);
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
  const { data } = useApiQuery<{ dashboards: unknown[]; dataSources: unknown[] }>(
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
  const { isMobile } = useSidebar();
  const search = useLocation({
    select: (location): { page?: string; dateRange?: string; preview?: 'viewer' } =>
      location.search,
  });
  const dashboardId = payload.dashboard.id;
  const canEdit = payload.role !== 'viewer' && search.preview !== 'viewer';
  // Viewer mode previews what a viewer gets, and drafts are hidden from viewers.
  const dashboard = canEdit
    ? payload.dashboard
    : { ...payload.dashboard, pages: payload.dashboard.pages.filter((page) => !page.hidden) };
  const activeId = activeDashboardPage(dashboard, search.page)?.id;
  const editor = usePageEditor({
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
  if (dashboard.pages.length < 2 && !canEdit) return null;

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{dashboard.name}</SidebarGroupLabel>
      <SidebarMenu aria-label="Dashboard pages">
        {dashboard.pages.map((page, index) => (
          <SidebarMenuItem key={page.id}>
            <SidebarMenuButton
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
                className="flex size-4 shrink-0 items-center justify-center text-xs text-muted-foreground tabular-nums"
              >
                {index + 1}
              </span>
              <span className="flex-1">{page.name}</span>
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
                  <PageActionItems editor={editor} page={page} direction="vertical" />
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </SidebarMenuItem>
        ))}
        {canEdit ? (
          <SidebarMenuItem>
            <SidebarMenuButton
              className="text-muted-foreground"
              tooltip="Add page"
              disabled={locked}
              onClick={editor.startAdd}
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

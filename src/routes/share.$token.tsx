import { DashboardSession, ExportButton } from '#/components/export/actions';
import { DashboardRefreshButton } from '#/components/dashboard-query-refresh';
import { useTrackPageView } from '#/hooks/use-track-page-view';
import { Tabs, TabsList, TabsTrigger } from '#/components/ui/tabs';
import { DataAvailability } from '#/components/data-availability';
import { activeDashboardPage, pagePath } from '#/domain/dashboard-pages';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { useApiQuery } from '#/api/query';
import { DashboardView, dashboardDateControlRange } from '#/components/dashboard-view';
import { ErrorState, LoadingState } from '#/components/request-state';
import {
  dateRangeSearchValue,
  parseDateRangeSearch,
  sameDateRange,
} from '#/domain/date-range-search';
import type { DashboardDocument } from '#/domain/schema';
import { parseSortSearch, sortSearchValue } from '#/domain/table-sort';
import type { ImageAsset } from '#/domain/image-assets';
import { pageTitle, usePageTitle } from '#/lib/page-title';
import { useWebMcpTools } from '#/webmcp/use-webmcp-tools';
import { appName } from '#/lib/app-name';

export const Route = createFileRoute('/share/$token')({
  validateSearch: z.object({
    page: z.string().optional().catch(undefined),
    dateRange: z.string().optional().catch(undefined),
    // Viewer table sorts, see parseSortSearch. Nothing is stored on the server.
    sort: z.string().optional().catch(undefined),
  }),
  component: SharedDashboard,
  head: () => ({
    meta: [
      { title: pageTitle('Shared dashboard') },
      {
        name: 'description',
        content: `View a shared ${appName} report and explore its charts, tables and filters.`,
      },
    ],
  }),
});

function SharedDashboard() {
  const { token } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data, error: queryError } = useApiQuery<{
    dashboard: DashboardDocument;
    assets?: ImageAsset[];
  }>({
    action: 'getSharedDashboard',
    shareToken: token,
  });
  const dashboard = data?.dashboard;
  const activePage = dashboard && activeDashboardPage(dashboard, search.page);
  const openPage = (page: string) => void navigate({ search: (current) => ({ ...current, page }) });
  const path = pagePath(dashboard?.pages ?? [], activePage?.id);
  useTrackPageView(dashboard?.id, activePage?.id, token);
  const error = data ? undefined : queryError?.message;
  usePageTitle(dashboard?.name ?? 'Shared dashboard');
  useWebMcpTools({ dashboardId: dashboard?.id, shareToken: token });
  // The main width matches the signed-in dashboard, so an editor previewing viewer mode sees
  // what a share-link recipient gets.
  return (
    <DashboardSession
      key={token}
      dashboard={dashboard}
      shareToken={token}
      sorts={parseSortSearch(search.sort)}
    >
      <main className="mx-auto min-h-screen w-full max-w-[100rem] px-4 py-6 sm:px-6">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">{appName}</p>
            <h1 className="text-3xl font-semibold tracking-tight">
              {dashboard?.name ?? 'Shared dashboard'}
            </h1>
          </div>
          {dashboard ? (
            <div className="flex max-w-full flex-wrap items-center gap-3">
              <DataAvailability
                dashboardId={dashboard.id}
                pageId={activePage?.id}
                shareToken={token}
              />
              <DashboardRefreshButton />
              <ExportButton />
            </div>
          ) : null}
        </header>
        {error ? (
          <ErrorState error={error} />
        ) : !dashboard ? (
          <LoadingState />
        ) : (
          <div className="flex flex-col gap-4">
            {dashboard.pages.length > 1 &&
              [undefined, ...path].map((parent, level) => {
                const siblings = dashboard.pages.filter((page) => page.parentId === parent?.id);
                if (!siblings.length) return null;
                return (
                  <Tabs
                    key={parent?.id ?? ''}
                    value={path[level]?.id ?? null}
                    onValueChange={(page) => openPage(String(page))}
                    className="min-w-0 max-w-full overflow-x-auto"
                  >
                    <TabsList
                      variant="line"
                      aria-label={parent ? `Subpages of ${parent.name}` : 'Dashboard pages'}
                    >
                      {siblings.map((item) => (
                        <TabsTrigger
                          key={item.id}
                          value={item.id}
                          // An ancestor is already selected in its row, so clicking it fires no value change.
                          onClick={
                            item.id === path[level]?.id && item.id !== activePage?.id
                              ? () => openPage(item.id)
                              : undefined
                          }
                        >
                          {item.name}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                );
              })}
            {!activePage && <p className="text-sm text-muted-foreground">No published pages.</p>}
            <DashboardView
              pageId={activePage?.id}
              dashboard={dashboard}
              assets={data?.assets}
              shareToken={token}
              sorts={parseSortSearch(search.sort)}
              onSortsChange={(sorts) =>
                void navigate({
                  search: (current) => ({ ...current, sort: sortSearchValue(sorts) }),
                  replace: true,
                })
              }
              dateRange={parseDateRangeSearch(search.dateRange)}
              onDateRangeChange={(range) => {
                const defaultRange = dashboardDateControlRange(dashboard);
                void navigate({
                  search: (current) => ({
                    ...current,
                    dateRange:
                      defaultRange && sameDateRange(defaultRange, range)
                        ? undefined
                        : dateRangeSearchValue(range),
                  }),
                });
              }}
            />
          </div>
        )}
      </main>
    </DashboardSession>
  );
}

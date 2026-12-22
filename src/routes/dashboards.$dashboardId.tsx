import { DashboardActionTooltip } from '#/components/dashboard-action-tooltip';
import { useFailedText } from '#/components/dashboard-builder/text-drafts';
import { actionFailed } from '#/components/action-feedback';
import { DashboardSession, ExportButton } from '#/components/export/actions';
import { DashboardRefreshButton } from '#/components/dashboard-query-refresh';
import { setPageNavigationLocked, useTrackPageView } from '#/components/dashboard-pages';
import { dashboardWidgets } from '#/domain/schema';
import { activeDashboardPage } from '#/domain/dashboard-pages';
import { createSerialQueue } from '#/domain/serial-queue';
import { createFileRoute, Link } from '@tanstack/react-router';
import { SettingsIcon } from 'lucide-react';
import { useCallback, useEffect, useState, useRef } from 'react';
import { z } from 'zod';
import { useApi } from '#/api/query';
import { AppShell } from '#/components/app-shell';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { DashboardBuilder, type DashboardSaveStatus } from '#/components/dashboard-builder';
import { type DashboardPayload, useDashboardPayload } from '#/components/dashboard-payload';
import { DashboardSharing } from '#/components/dashboard-sharing';
import {
  DashboardView,
  dashboardDateControlRange,
  initialControlState,
} from '#/components/dashboard-view';
import { DataAvailability } from '#/components/data-availability';
import { DuplicateDashboard } from '#/components/duplicate-dashboard';
import { ErrorState, LoadingState } from '#/components/request-state';
import { SaveStatusIndicator } from '#/components/save-status-indicator';
import { PresentEditors, useDashboardPresence } from '#/components/dashboard-presence';
import { buttonVariants } from '#/components/ui/button';
import { Label } from '#/components/ui/label';
import { Switch } from '#/components/ui/switch';
import {
  dateRangeSearchValue,
  parseDateRangeSearch,
  sameDateRange,
} from '#/domain/date-range-search';
import {
  activateAgentModeFromToolUse,
  initialAgentModeState,
  selectAgentMode,
} from '#/domain/agent-mode';
import type { ControlState, DashboardWidget, WidgetSort } from '#/domain/schema';
import { parseSortSearch, sortSearchValue } from '#/domain/table-sort';
import { stableStringify } from '#/domain/hash';
import { pageTitle, usePageTitle } from '#/lib/page-title';
import { useWebMcpTools } from '#/webmcp/use-webmcp-tools';
import { appName } from '#/lib/app-name';

export const Route = createFileRoute('/dashboards/$dashboardId')({
  validateSearch: z.object({
    page: z.string().optional().catch(undefined),
    dateRange: z.string().optional().catch(undefined),
    // Viewer table sorts, see parseSortSearch.
    sort: z.string().optional().catch(undefined),
    // Editors can preview the dashboard the way a viewer sees it. It lives in the URL so a
    // reload keeps the preview and the state is shareable while checking a viewer report.
    preview: z.literal('viewer').optional().catch(undefined),
  }),
  component: DashboardPage,
  head: () => ({
    meta: [
      { title: pageTitle('Dashboard') },
      {
        name: 'description',
        content: `View and edit dashboard charts, formulas, filters and sharing settings in ${appName}.`,
      },
    ],
  }),
});

function DashboardPage() {
  const { dashboardId } = Route.useParams();
  const { data } = useDashboardPayload(dashboardId);
  return (
    <AppShell requireWorkspace title={data?.dashboard.name}>
      <DashboardContent key={dashboardId} />
    </AppShell>
  );
}

function DashboardContent() {
  const callApi = useApi();
  const { dashboardId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const dashboardQuery = useDashboardPayload(dashboardId);
  const payload = dashboardQuery.data;
  const [builderControlState, setBuilderControlState] = useState<ControlState>({});
  const controlDashboardIdRef = useRef<string>(undefined);
  const [error, setError] = useState<string>();
  const failedText = useFailedText(dashboardId, payload?.dashboard);
  const [actionStatus, setSaveStatus] = useState<DashboardSaveStatus>('saved');
  const saveStatus = failedText && actionStatus === 'saved' ? 'error' : actionStatus;
  const [agentMode, setAgentMode] = useState(initialAgentModeState);
  const [queryInputsRevision, setQueryInputsRevision] = useState(0);
  // Reads join an identical one already running, but that one can predate the save asking for this
  // refresh. Loading one at a time keeps refreshes from joining each other.
  const loadQueue = useRef(createSerialQueue());
  const loadDashboard = useCallback(
    // isCurrent lets the builder drop a response that a newer edit has already outdated.
    async (includeSharing = true, isCurrent?: () => boolean, background = false) => {
      try {
        const loaded = await loadQueue.current(() =>
          callApi<DashboardPayload>({
            action: 'getDashboard',
            dashboardId,
            includeSharing,
          }),
        );
        if (isCurrent?.() === false) return;
        if (controlDashboardIdRef.current !== loaded.dashboard.id) {
          controlDashboardIdRef.current = loaded.dashboard.id;
          setBuilderControlState(initialControlState(loaded.dashboard));
        }
        dashboardQuery.setData((current) => ({
          ...loaded,
          sharing:
            loaded.sharing ??
            (current?.dashboard.id === loaded.dashboard.id ? current.sharing : undefined),
        }));
        setError(undefined);
      } catch (caught) {
        if (!background && isCurrent?.() !== false)
          setError(caught instanceof Error ? caught.message : String(caught));
        throw caught;
      }
    },
    [dashboardId, callApi, dashboardQuery.setData],
  );
  // The change a refresh follows was already saved, so its failure must not read as a failed save.
  // It shows in this page's alert instead.
  const refresh = useCallback(
    (isCurrent?: () => boolean) => loadDashboard(false, isCurrent).catch(() => undefined),
    [loadDashboard],
  );
  const refreshSharing = useCallback(() => loadDashboard(true), [loadDashboard]);
  useEffect(() => {
    if (payload && controlDashboardIdRef.current !== payload.dashboard.id) {
      controlDashboardIdRef.current = payload.dashboard.id;
      setBuilderControlState(initialControlState(payload.dashboard));
    }
  }, [payload]);
  // Agent tools can change inputs that widget definitions do not carry (timezone, default date
  // range, fields, metrics), so their mutations re-run the widget queries.
  const refreshAfterTool = useCallback(async () => {
    await refreshSharing();
    setQueryInputsRevision((value) => value + 1);
  }, [refreshSharing]);
  const canEdit = payload?.role === 'admin' || payload?.role === 'editor';
  const previewingAsViewer = canEdit && search.preview === 'viewer';
  // Viewer preview removes editor permissions and WebMCP write tools. Agent mode only swaps out
  // the editing controls, so the agent can keep changing the dashboard while the user watches.
  const editing = canEdit && !previewingAsViewer;
  const activateAgentMode = useCallback(() => setAgentMode(activateAgentModeFromToolUse), []);
  usePageTitle(payload?.dashboard.name ?? 'Dashboard');
  const { available: webMcpAvailable } = useWebMcpTools({
    dashboardId,
    canCreate: Boolean(payload),
    canEdit: editing,
    isAdmin: payload?.role === 'admin' && editing,
    onToolUse: activateAgentMode,
    onMutation: refreshAfterTool,
  });
  // Only editors with the builder (or agent mode) open take part. A heartbeat that sees a newer
  // save than the one shown reloads, unless this tab is saving itself: its own refresh follows.
  const shownUpdatedAt = useRef<string>(undefined);
  shownUpdatedAt.current = payload?.dashboard.updatedAt;
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;
  const reloadingFor = useRef<string>(undefined);
  const presence = useDashboardPresence({
    dashboardId,
    enabled: editing,
    onSaved: (updatedAt) => {
      const shown = shownUpdatedAt.current;
      if (!shown || updatedAt <= shown || saveStatusRef.current === 'saving') return;
      if (reloadingFor.current === updatedAt) return;
      reloadingFor.current = updatedAt;
      // A local edit started meanwhile owns what is shown; its own refresh follows.
      const isCurrent = () =>
        saveStatusRef.current !== 'saving' && shownUpdatedAt.current === shown;
      void loadDashboard(false, isCurrent, true)
        .catch(() => undefined)
        .finally(() => {
          if (reloadingFor.current === updatedAt) reloadingFor.current = undefined;
        });
    },
  });
  const displayedDashboard =
    payload &&
    (previewingAsViewer
      ? { ...payload.dashboard, pages: payload.dashboard.pages.filter((page) => !page.hidden) }
      : payload.dashboard);
  const activePage = displayedDashboard && activeDashboardPage(displayedDashboard, search.page);
  const loadError = error ?? (payload ? undefined : dashboardQuery.error?.message);
  // The sidebar lists the pages and offers their actions, so this route only reports to it.
  useTrackPageView(payload?.dashboard.id, activePage?.id);
  const building = editing && !agentMode.enabled;
  const sorts = building ? undefined : parseSortSearch(search.sort);
  const changeSorts = (next: Record<string, WidgetSort>) =>
    void navigate({
      search: (current) => ({ ...current, sort: sortSearchValue(next) }),
      replace: true,
    });
  // Editors outside the builder save the default sort too. The server refuses it while another
  // session holds the widget, and records a version and an undo step as for any widget edit.
  const saveSort = async (widget: DashboardWidget, sort: WidgetSort | undefined) => {
    setSaveStatus('saving');
    try {
      // Viewer mode has no presence to reload the shown copy after a colleague's save, and
      // updateWidget replaces the whole definition, so only the sort comes from this page.
      const { dashboard } = await callApi<DashboardPayload>({
        action: 'getDashboard',
        dashboardId,
        includeSharing: false,
      });
      const current = dashboardWidgets(dashboard).find((item) => item.id === widget.id);
      if (current?.definition.type !== 'table') throw new Error('This table no longer exists.');
      // Metrics are sorted by position, so the clicked one must still sit where it was shown.
      if (
        sort?.target.kind === 'metric' &&
        widget.definition.type === 'table' &&
        stableStringify(current.definition.metrics[sort.target.index]?.source) !==
          stableStringify(widget.definition.metrics[sort.target.index]?.source)
      )
        throw new Error('This table changed since it was shown. Reload it to sort.');
      await callApi({
        action: 'updateWidget',
        dashboardId,
        widgetId: widget.id,
        definition: { ...current.definition, sort: sort ? [sort] : undefined },
      });
      setSaveStatus('saved');
    } catch (caught) {
      actionFailed("Couldn't save table sort.", caught);
      setSaveStatus('error');
      throw caught;
    }
    // The table now shows the saved sort rather than one from the URL. Read from the current URL,
    // which may have changed during the save.
    void navigate({
      search: (current) => {
        const { [widget.id]: _saved, ...others } = parseSortSearch(current.sort);
        return { ...current, sort: sortSearchValue(others) };
      },
      replace: true,
    });
    await refresh();
  };
  useEffect(() => {
    setPageNavigationLocked(saveStatus === 'saving');
    return () => setPageNavigationLocked(false);
  }, [saveStatus]);
  return (
    <DashboardSession
      key={dashboardId}
      dashboard={displayedDashboard}
      sorts={sorts}
      disabled={saveStatus !== 'saved'}
      inputsRevision={queryInputsRevision}
    >
      <main className="mx-auto w-full max-w-[100rem] px-4 pt-3 pb-6 sm:px-6">
        {/* A failed refresh must not take down a loaded dashboard, so it shows an alert instead. */}
        {!payload ? (
          loadError ? (
            <ErrorState error={loadError} />
          ) : (
            <LoadingState />
          )
        ) : (
          <div className="flex flex-col gap-3">
            {/* The dashboard name sits in the app header. The editor controls stay put in both
              modes so the switch never moves under the cursor, even though a real viewer sees
              neither of them. */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="flex items-center gap-1 max-sm:w-full">
                <DataAvailability
                  dashboardId={dashboardId}
                  pageId={activePage?.id}
                  version={payload.dashboard.updatedAt}
                />
                <DashboardRefreshButton />
                {canEdit && (
                  <div className="ml-1 flex shrink-0 items-center sm:ml-2">
                    <PresentEditors editors={presence.editors} />
                    <SaveStatusIndicator status={saveStatus} />
                  </div>
                )}
              </div>
              {!canEdit && <ExportButton />}
              {canEdit ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 max-sm:w-full sm:gap-x-5">
                  {editing && webMcpAvailable ? (
                    <Label className="text-muted-foreground" htmlFor="agent-mode">
                      Agent mode
                      <Switch
                        id="agent-mode"
                        checked={agentMode.enabled}
                        onCheckedChange={(checked) => setAgentMode(selectAgentMode(checked))}
                      />
                    </Label>
                  ) : null}
                  <Label className="text-muted-foreground" htmlFor="viewer-mode">
                    <span>
                      Viewer<span className="max-sm:sr-only"> mode</span>
                    </span>
                    <Switch
                      id="viewer-mode"
                      checked={previewingAsViewer}
                      onCheckedChange={(checked) =>
                        void navigate({
                          search: (current) => ({
                            ...current,
                            preview: checked ? ('viewer' as const) : undefined,
                          }),
                        })
                      }
                    />
                  </Label>
                  <div className="ml-auto flex items-center text-muted-foreground sm:gap-1">
                    <DuplicateDashboard
                      dashboard={{
                        id: dashboardId,
                        name: payload.dashboard.name,
                        dataSourceIds: [
                          ...new Set(
                            dashboardWidgets(payload.dashboard).flatMap((widget) =>
                              'dataSourceId' in widget.definition
                                ? [widget.definition.dataSourceId]
                                : [],
                            ),
                          ),
                        ],
                      }}
                      dataSources={payload.dataSources}
                      disabled={saveStatus !== 'saved'}
                    />
                    <ExportButton compact />
                    <DashboardActionTooltip label="Settings">
                      <Link
                        className={buttonVariants({ variant: 'ghost', size: 'icon' })}
                        aria-label="Settings"
                        to="/dashboards/$dashboardId/settings"
                        params={{ dashboardId }}
                        search={{ page: search.page }}
                      >
                        <SettingsIcon />
                      </Link>
                    </DashboardActionTooltip>
                    <div className="ml-1 text-foreground">
                      <DashboardSharing
                        dashboardId={dashboardId}
                        sharing={payload.sharing ?? { links: [], grants: [] }}
                        refresh={refreshSharing}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            {activePage ? null : (
              <p className="text-sm text-muted-foreground">No published pages.</p>
            )}
            {loadError ? (
              <Alert variant="destructive">
                <AlertDescription>{loadError}</AlertDescription>
              </Alert>
            ) : null}
            {activePage ? (
              building ? (
                <DashboardBuilder
                  key={activePage.id}
                  controlState={builderControlState}
                  setControlState={setBuilderControlState}
                  dashboard={payload.dashboard}
                  pageId={activePage.id}
                  dataSources={payload.dataSources}
                  assets={payload.assets}
                  refresh={refresh}
                  onSaveStatusChange={setSaveStatus}
                  locks={presence.locks}
                  claim={presence.claim}
                />
              ) : (
                <DashboardView
                  dashboard={displayedDashboard!}
                  pageId={activePage.id}
                  assets={payload.assets}
                  sorts={sorts}
                  onSortsChange={canEdit ? undefined : changeSorts}
                  onSaveSort={canEdit ? saveSort : undefined}
                  dateRange={parseDateRangeSearch(search.dateRange)}
                  onDateRangeChange={(range) => {
                    const defaultRange = dashboardDateControlRange(payload.dashboard);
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
              )
            ) : null}
          </div>
        )}
      </main>
    </DashboardSession>
  );
}

import { DashboardActionTooltip } from '#/components/dashboard-action-tooltip';
import { actionFailed } from '#/components/action-feedback';
import { DashboardQueryRefresh } from '../dashboard-query-refresh';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { z } from 'zod';
import {
  ChevronDown,
  Ellipsis,
  Download,
  FileSpreadsheet,
  Image,
  Clipboard,
  File,
} from 'lucide-react';
import { callApi } from '#/api/client';
import { browserAnalytics } from '#/analytics/browser';
import {
  dashboardWidgets,
  type DashboardDocument,
  type DashboardWidget,
  type ControlState,
  type WidgetSort,
  type DrillPath,
} from '#/domain/schema';
import { validViewerSort } from '#/domain/table-sort';
import { widgetLabel } from '#/domain/widget-label';
import { Button } from '../ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from '../ui/dropdown-menu';
import {
  collectPages,
  delimited,
  exportable,
  hasData,
  sheet,
  type WidgetQueryResult,
} from '#/domain/export-data';

const input = z.object({
  widgetId: z.string().optional(),
  format: z.enum(['png', 'tsv', 'csv', 'csvDecimalComma', 'xlsx', 'pdf']),
});
type Action = z.infer<typeof input>;
interface Snapshot {
  drillPath?: DrillPath;
  result?: WidgetQueryResult;
}
export interface Report {
  source: 'gui' | 'webmcp';
  dashboard: DashboardDocument;
  shareToken?: string;
  controls: ControlState;
  sorts?: Record<string, WidgetSort>;
  snapshots: Map<string, Snapshot>;
}
const Context = createContext<{
  run: (action: Action) => Promise<string>;
  state: Pick<Report, 'controls' | 'snapshots'>;
  busy: boolean;
} | null>(null);

export function useExportControls(controls: ControlState) {
  const context = useContext(Context);
  useLayoutEffect(() => {
    if (context) context.state.controls = controls;
  });
}

export function useExportSnapshot(id: string, snapshot: Snapshot | undefined) {
  const context = useContext(Context);
  useLayoutEffect(() => {
    if (!context || !snapshot) return;
    context.state.snapshots.set(id, snapshot);
    return () => {
      context.state.snapshots.delete(id);
    };
  });
}

export function DashboardSession({
  inputsRevision,
  dashboard,
  shareToken,
  sorts,
  children,
  disabled,
}: {
  inputsRevision?: number;
  dashboard?: DashboardDocument;
  shareToken?: string;
  sorts?: Report['sorts'];
  children: ReactNode;
  disabled?: boolean;
}) {
  const [state] = useState<Pick<Report, 'controls' | 'snapshots'>>(() => ({
    controls: {},
    snapshots: new Map(),
  }));
  const [status, setStatus] = useState<{ busy: boolean; message: string; error?: boolean }>();
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  async function run({ widgetId, format }: Action, source: Report['source'] = 'gui') {
    if (!dashboard || running.current || disabled)
      throw new Error('Wait for the dashboard to finish loading or saving.');
    const widget =
      widgetId === undefined
        ? undefined
        : dashboardWidgets(dashboard).find((w) => w.id === widgetId && exportable(w));
    if (
      (widgetId !== undefined && !widget) ||
      (!widget && format !== 'pdf' && format !== 'xlsx') ||
      (widget && !hasData(widget) && format !== 'png' && format !== 'pdf')
    )
      throw new Error('Unavailable export.');
    running.current = true;
    clearTimeout(timer.current);
    setStatus({ busy: true, message: 'Preparing export…' });
    const start = performance.now();
    const clipboard = format === 'png' || format === 'tsv';
    let outcome = 'failed';
    try {
      const report = {
        source,
        dashboard,
        shareToken,
        sorts,
        controls: state.controls,
        snapshots: new Map(state.snapshots),
      };
      if (clipboard) {
        if (!navigator.clipboard?.write || !window.ClipboardItem)
          throw new Error(
            'Clipboard unavailable. Use a secure browser window and allow clipboard access.',
          );
        const mime = format === 'png' ? 'image/png' : 'text/plain';
        // Safari requires write() in the original click, before any asynchronous work.
        const blob = makeFile(report, format, widget);
        await Promise.all([blob, navigator.clipboard.write([new ClipboardItem({ [mime]: blob })])]);
      } else {
        const file = await makeFile(report, format, widget);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(file);
        const extension = format === 'csvDecimalComma' ? 'csv' : format;
        link.download = (widget ? widgetLabel(widget) : dashboard.name) + '.' + extension;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
      outcome = 'success';
      const message = clipboard ? 'Copied to clipboard.' : 'Download started.';
      setStatus({ busy: false, message });
      return message;
    } catch (error) {
      const message =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Clipboard access denied. Allow clipboard access and try again.'
          : error instanceof DOMException && error.name === 'TimeoutError'
            ? 'Export timed out. Try again.'
            : error instanceof Error
              ? error.message
              : 'Export failed. Try again.';
      if (source === 'gui') actionFailed("Couldn't export dashboard data.", error);
      setStatus({ busy: false, error: true, message });
      throw new Error(message);
    } finally {
      running.current = false;
      timer.current = setTimeout(() => setStatus(undefined), 7000);
      browserAnalytics()?.capture('dashboard_export', {
        source,
        action: clipboard ? 'copy' : 'download',
        format,
        scope: widget ? 'widget' : 'dashboard',
        widget_type: widget?.definition.type,
        shared: Boolean(shareToken),
        outcome,
        duration_ms: Math.round(performance.now() - start),
      });
    }
  }
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  useLayoutEffect(() => {
    if (!dashboard || !document.modelContext?.registerTool) return;
    const controller = new AbortController();
    void document.modelContext
      .registerTool(
        {
          name: 'exportDashboard',
          description:
            'Download all published pages as pdf or xlsx, or supply widgetId to download pdf, xlsx, csv (decimal point, comma-separated) or csvDecimalComma (decimal comma, semicolon-separated), or copy png or tsv (browser decimal separator) to the clipboard. Individual text and image widgets support pdf and png only. Uses current view and browser permissions. Returns the action status.',
          annotations: { readOnlyHint: false },
          inputSchema: z.toJSONSchema(input),
          execute: async (args) => ({ message: await latest.current(input.parse(args), 'webmcp') }),
        },
        { signal: controller.signal },
      )
      .catch(() => {
        if (!controller.signal.aborted) console.warn('WebMCP export registration failed');
      });
    return () => controller.abort();
  }, [dashboard?.id]);
  return (
    <Context value={{ run, state, busy: Boolean(status?.busy || disabled) }}>
      <DashboardQueryRefresh inputsRevision={inputsRevision}>{children}</DashboardQueryRefresh>
      {status && (
        <div
          role={status.error ? 'alert' : 'status'}
          className="pointer-events-none fixed bottom-4 left-1/2 z-40 max-w-[90vw] -translate-x-1/2 rounded-md bg-foreground px-4 py-2 text-sm text-background shadow-lg"
        >
          {status.message}
        </div>
      )}
    </Context>
  );
}

export function ExportButton({ compact = false }: { compact?: boolean }) {
  const context = useContext(Context);
  const disabled = !context || context.busy;
  const variant = compact ? 'ghost' : 'outline';
  const pdf = (
    <Button
      variant={variant}
      size={compact ? 'icon' : 'default'}
      className="rounded-r-none"
      disabled={disabled}
      onClick={() => void context?.run({ format: 'pdf' }).catch(() => {})}
    >
      <Download />
      <span className={compact ? 'sr-only' : undefined}>Export PDF</span>
    </Button>
  );
  return (
    <div role="group" aria-label="Export dashboard" className="inline-flex shrink-0">
      {compact ? <DashboardActionTooltip label="Export PDF">{pdf}</DashboardActionTooltip> : pdf}
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          render={
            <Button
              variant={variant}
              size="icon"
              className={compact ? 'w-6 rounded-l-none border-l-border' : '-ml-px rounded-l-none'}
              aria-label="More export options"
            />
          }
        >
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-max">
          <DropdownMenuItem
            disabled={disabled}
            onClick={() => void context?.run({ format: 'xlsx' }).catch(() => {})}
          >
            <FileSpreadsheet />
            Export to Excel
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function WidgetMenu({
  widget,
  builder = false,
}: {
  widget: DashboardWidget;
  builder?: boolean;
}) {
  const context = useContext(Context);
  if (!context || !exportable(widget)) return null;
  const select = (format: Action['format']) => () =>
    void context.run({ format, widgetId: widget.id }).catch(() => {});
  return (
    <div
      onClick={(event) => event.stopPropagation()}
      className={'absolute top-2 z-30 ' + (builder ? 'right-28 md:right-11' : 'right-2')}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          className="widget-menu-trigger"
          disabled={context.busy}
          render={
            <Button size="icon-sm" variant="ghost" aria-label={widgetLabel(widget) + ' actions'} />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={select('png')}>
            <Image />
            Copy as image
          </DropdownMenuItem>
          {hasData(widget) && (
            <DropdownMenuItem onClick={select('tsv')}>
              <Clipboard />
              Copy data
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Download />
              Export
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {hasData(widget) && (
                <>
                  <DropdownMenuItem onClick={select('xlsx')}>Excel</DropdownMenuItem>
                  <DropdownMenuItem onClick={select('csv')}>CSV (123,456.789)</DropdownMenuItem>
                  <DropdownMenuItem onClick={select('csvDecimalComma')}>
                    CSV (123.456,789)
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem onClick={select('pdf')}>
                <File />
                PDF
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export async function readWidget(report: Report, widget: DashboardWidget, page?: number) {
  const { dashboard, shareToken, controls, sorts, snapshots } = report;
  const snapshot = snapshots.get(widget.id);
  if (page === undefined && snapshot) {
    if (!snapshot.result)
      throw new Error('Widget data unavailable. Wait for loading to finish or retry the query.');
    return snapshot.result;
  }
  return callApi<WidgetQueryResult>(
    {
      action: 'queryWidget',
      dashboardId: dashboard.id,
      shareToken,
      widgetId: widget.id,
      controlState: controls,
      page: page ?? 0,
      sort: validViewerSort(widget.definition, sorts?.[widget.id]),
      drillPath: snapshot?.drillPath,
    },
    { source: report.source, signal: AbortSignal.timeout(45000) },
  );
}

async function makeFile(report: Report, format: Action['format'], widget?: DashboardWidget) {
  if (format === 'xlsx') {
    return callApi<Blob>(
      {
        action: 'exportExcel',
        dashboardId: report.dashboard.id,
        updatedAt: report.dashboard.updatedAt,
        shareToken: report.shareToken,
        widgetId: widget?.id,
        controlState: report.controls,
        sorts: report.sorts,
        drillPaths: Object.fromEntries(
          [...report.snapshots].flatMap(([id, snapshot]) =>
            snapshot.drillPath?.length ? [[id, snapshot.drillPath]] : [],
          ),
        ),
      },
      // One request covers every widget and table page in the workbook.
      { source: report.source, signal: AbortSignal.timeout(5 * 60_000) },
    );
  }
  await verifyAccess(report, widget);
  const blob = await renderFile(report, format, widget);
  // Recheck long-running exports in case a link or definition changed between pages.
  if (format !== 'tsv') await verifyAccess(report, widget);
  return blob;
}

async function verifyAccess(report: Report, widget?: DashboardWidget) {
  const { dashboard, shareToken } = report;
  const current = await callApi<{ dashboard: DashboardDocument }>(
    shareToken
      ? { action: 'getSharedDashboard', shareToken }
      : { action: 'getDashboard', dashboardId: dashboard.id, includeSharing: false },
    { source: report.source, signal: AbortSignal.timeout(45000) },
  );
  if (
    current.dashboard.id !== dashboard.id ||
    current.dashboard.updatedAt !== dashboard.updatedAt ||
    (widget && !dashboardWidgets(current.dashboard).some((w) => w.id === widget.id))
  )
    throw new Error('Dashboard changed. Reload and try again.');
}

async function renderFile(report: Report, format: Action['format'], widget?: DashboardWidget) {
  if (format === 'pdf' || format === 'png') {
    const { visual } = await import('./visual');
    return visual(report, format, widget);
  }
  if (!widget) throw new Error('Choose a widget.');
  const result =
    format === 'tsv'
      ? await readWidget(report, widget)
      : await collectPages(widget.definition, (page) => readWidget(report, widget, page));
  const table = sheet(widget.definition, result);
  if (format === 'tsv') return new Blob([delimited(table, '\t')], { type: 'text/plain' });
  return new Blob(['\uFEFF', delimited(table, format === 'csvDecimalComma' ? ';' : ',')], {
    type: 'text/csv;charset=utf-8',
  });
}

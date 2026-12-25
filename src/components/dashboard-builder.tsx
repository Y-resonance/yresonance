import { DashboardActionTooltip } from '#/components/dashboard-action-tooltip';
import {
  clearDraftFailure,
  reportDraftFailure,
  discardDraft,
} from './dashboard-builder/text-drafts';
import { actionFailed } from '#/components/action-feedback';
import { useExportControls } from './export/actions';
import {
  DashboardAssetsProvider,
  DashboardHeaderBar,
  dashboardDateControlRange,
  hasDashboardHeader,
} from '#/components/dashboard-view';
import type { ImageAsset } from '#/domain/image-assets';
import { dashboardCanvas, type DashboardCanvas } from '#/domain/dashboard-pages';
import { dashboardControlWidgets, dashboardWidgets } from '#/domain/schema';
import {
  type DashboardDocument,
  type ControlState,
  type DashboardWidget,
  type DateRange,
  type WidgetDefinition,
  type WidgetSort,
} from '#/domain/schema';
import { useState, useRef, useEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import { IDLE_RELEASE_MS } from '#/domain/collaboration';
import { lockHolderLabel, type WidgetLock } from '#/components/dashboard-presence';
import { createSerialQueue } from '#/domain/serial-queue';
import { withoutCardPresentation } from '#/domain/cache';
import { stableStringify } from '#/domain/hash';
import { type Layout, type LayoutItem } from 'react-grid-layout';
import { sameDateRange } from '#/domain/date-range-search';
import { useApi } from '#/api/query';
import {
  rollbackFailedLayoutState,
  insertRow,
  removeEmptyRow,
  isRowEmpty,
  appendPlacement,
  clampGroupOffset,
  type WidgetStacking,
} from '#/domain/layout';
import { type LibraryMetricDraft } from '#/components/metric-formula-dialog';
import { clearControlValue } from '#/domain/widget-editing';
import { withoutWidgetControlState, reconcileDashboardControls } from '#/domain/control-state';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '#/components/ui/sheet';
import { Button } from '#/components/ui/button';
import { Undo2Icon, Redo2Icon, Settings2Icon, Grid2X2PlusIcon } from 'lucide-react';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Popover, PopoverTrigger, PopoverContent } from '#/components/ui/popover';
import { widgetLabel } from '#/domain/widget-label';
import { browserAnalytics } from '#/analytics/browser';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from '#/components/ui/dialog';
import { type BuilderDataSource, type BuilderType, message } from './dashboard-builder/shared';
import { catalog, WidgetCatalog } from './dashboard-builder/catalog';
import { defaultDefinition } from './dashboard-builder/datasource';
import {
  layoutFor,
  BuilderCanvas,
  type PendingCanvasWidget,
} from './dashboard-builder/canvas-layout';
import { WidgetSettings } from './dashboard-builder/widget-inspector';
import { LayerSettings } from './dashboard-builder/layer-settings';

export type DashboardSaveStatus = 'saved' | 'saving' | 'error';

const arrowSteps: Record<string, { dx: number; dy: number }> = {
  ArrowLeft: { dx: -1, dy: 0 },
  ArrowRight: { dx: 1, dy: 0 },
  ArrowUp: { dx: 0, dy: -1 },
  ArrowDown: { dx: 0, dy: 1 },
};

/** The editor canvas, catalog and inspector. `assets` sizes image widgets (see getDashboard). */
export function DashboardBuilder({
  assets,
  ...props
}: Parameters<typeof Builder>[0] & { assets?: ImageAsset[] }) {
  return (
    <DashboardAssetsProvider assets={assets}>
      <Builder {...props} />
    </DashboardAssetsProvider>
  );
}

function Builder({
  dashboard: initialDashboard,
  pageId,
  controlState,
  setControlState,
  dataSources,
  refresh,
  onSaveStatusChange,
  locks = [],
  claim,
}: {
  dashboard: DashboardDocument;
  pageId: string;
  controlState: ControlState;
  setControlState: Dispatch<SetStateAction<ControlState>>;
  dataSources: BuilderDataSource[];
  refresh: (isCurrent?: () => boolean) => Promise<void>;
  onSaveStatusChange: (status: DashboardSaveStatus) => void;
  // Widgets held by any session, and how this tab holds its selection (see useDashboardPresence).
  locks?: WidgetLock[];
  claim?: (widgetIds: string[]) => Promise<string[]>;
}) {
  useExportControls(controlState);
  const callApi = useApi();
  const [dashboard, setDashboard] = useState(() => dashboardCanvas(initialDashboard, pageId));
  // Shift, Cmd or Ctrl clicks select several widgets; the inspector edits one widget at a time.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | { widgetId: string; message: string }>();
  // Short, non-failing messages: a held widget, a skipped undo step.
  const [notice, setNotice] = useState<string>();
  const [pendingOperations, setPendingOperations] = useState(0);
  const [pendingRestyles, setPendingRestyles] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingAddition, setPendingAddition] = useState<PendingCanvasWidget>();
  const [pendingWidgets, setPendingWidgets] = useState<Record<string, number>>({});
  const [removeTargets, setRemoveTargets] = useState<DashboardWidget[]>([]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [desktop, setDesktop] = useState<boolean>();
  const dashboardRef = useRef(dashboard);
  const mutationQueueRef = useRef(createSerialQueue());
  const mutationRevisionRef = useRef(0);
  // Widgets with a save running. Separate from pendingWidgets, which only marks an uncached preview.
  const savingWidgetsRef = useRef<Record<string, { pending: number; revision: string }>>({});
  const appliedDefaultDateRangeRef = useRef<DateRange | undefined>(
    dashboardDateControlRange(initialDashboard),
  );
  const draggedType = useRef<BuilderType | undefined>(undefined);
  // Widgets other sessions hold. This tab cannot select them; the canvas marks them in their colour.
  const heldByOthers = useMemo(
    () => new Map(locks.filter((lock) => !lock.mine).map((lock) => [lock.widgetId, lock])),
    [locks],
  );
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const claimRef = useRef(claim);
  claimRef.current = claim;
  const saving = pendingOperations > 0;
  // Style controls save on every press or blur, so locking the inspector for those saves would drop
  // the next press and take focus from the next field. Their saves are queued and never change a
  // query, so only other saves lock it.
  const inspectorLocked = pendingOperations > pendingRestyles;
  useEffect(() => {
    setControlState((current) => reconcileDashboardControls(dashboard, current));
  }, [dashboard.pages]);

  useEffect(() => {
    const canvas = dashboardCanvas(initialDashboard, pageId);
    // A load can predate a save still running, and the inspector saves whole definitions. So a
    // widget being saved keeps what the builder has, or a later save would write older settings.
    const widgets = canvas.widgets.map((widget) => {
      const local = savingWidgetsRef.current[widget.id]
        ? dashboardRef.current.widgets.find((item) => item.id === widget.id)
        : undefined;
      return local
        ? {
            ...widget,
            definition: local.definition,
            definitionHash: local.definitionHash,
            revision: local.revision,
          }
        : widget;
    });
    const next = {
      ...canvas,
      widgets,
      pages: canvas.pages.map((page) => (page.id === pageId ? { ...page, widgets } : page)),
    };
    dashboardRef.current = next;
    setDashboard(next);
  }, [initialDashboard, pageId]);
  useEffect(() => {
    setSelectedIds([]);
    setMobileOpen(false);
  }, [pageId]);
  useEffect(() => {
    if (
      typeof error === 'object' &&
      !dashboardWidgets(initialDashboard).some((widget) => widget.id === error.widgetId)
    )
      setError(undefined);
  }, [error, initialDashboard]);
  useEffect(() => {
    onSaveStatusChange(saving ? 'saving' : error ? 'error' : 'saved');
  }, [error, onSaveStatusChange, saving]);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 48rem)');
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    // Base UI dialogs, popovers and selects handle Escape on `document` and mark the event
    // as defaulted, so the window listener below only sees presses nothing else claimed.
    const deselect = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setSelectedIds([]);
    };
    window.addEventListener('keydown', deselect);
    return () => window.removeEventListener('keydown', deselect);
  }, []);
  // The selection is what this tab holds. A widget someone else claimed first is let go again.
  const selectionKey = selectedIds.join(',');
  useEffect(() => {
    let current = true;
    void claimRef.current?.(selectedIds).then((refused) => {
      if (!current || !refused.length) return;
      setSelectedIds((ids) => ids.filter((id) => !refused.includes(id)));
      // The mobile sheet would fall back to the catalog and cover the notice.
      setMobileOpen(false);
      setNotice('Someone else started editing that widget first.');
    });
    return () => {
      current = false;
    };
  }, [selectionKey]);
  useEffect(() => () => void claimRef.current?.([]), []);
  // A lock this tab lost, for example after its heartbeats stalled, ends its selection too.
  useEffect(() => {
    const lost = selectedIdsRef.current.filter((id) => heldByOthers.has(id));
    if (!lost.length) return;
    setSelectedIds((ids) => ids.filter((id) => !lost.includes(id)));
    setMobileOpen(false);
    setNotice(
      `${lockHolderLabel(heldByOthers.get(lost[0])!)} started editing a widget you had selected.`,
    );
  }, [heldByOthers]);
  // A selection nobody touches for a while is released, so colleagues and agents are not blocked.
  const hasSelection = selectedIds.length > 0;
  useEffect(() => {
    if (!hasSelection) return;
    let lastInput = Date.now();
    const touch = () => {
      lastInput = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const name of events) window.addEventListener(name, touch, { passive: true });
    const timer = window.setInterval(() => {
      if (Date.now() - lastInput < IDLE_RELEASE_MS) return;
      setSelectedIds([]);
      setNotice('Your selection was released after two minutes without input.');
    }, 10_000);
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, touch);
    };
  }, [hasSelection]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 6_000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const dateControl = dashboardControlWidgets(dashboard).find(
      (widget) => widget.definition.type === 'dateControl',
    );
    if (!dateControl || dateControl.definition.type !== 'dateControl') {
      appliedDefaultDateRangeRef.current = undefined;
      return;
    }
    const defaultDateRange = dateControl.definition.defaultDateRange ?? dashboard.defaultDateRange;
    const previousDefault = appliedDefaultDateRangeRef.current;
    if (previousDefault && sameDateRange(previousDefault, defaultDateRange)) return;
    appliedDefaultDateRangeRef.current = defaultDateRange;
    setControlState((current) => ({ ...current, dateRange: defaultDateRange }));
  }, [dashboard.defaultDateRange, dashboard.pages]);

  function updateDashboard(updater: (current: DashboardCanvas) => DashboardCanvas) {
    const edited = updater(dashboardRef.current);
    const next = {
      ...edited,
      pages: edited.pages.map((page) =>
        page.id === pageId
          ? { ...page, widgets: edited.widgets, canvasRows: edited.canvasRows }
          : page,
      ),
    };
    dashboardRef.current = next;
    setDashboard(next);
    return next;
  }

  function enqueueMutation<T>(operation: () => Promise<T>) {
    return mutationQueueRef.current(operation);
  }

  // A newer edit runs its own refresh, even when it fails, and a read started before it can't know
  // about that edit.
  function refreshUnlessOutdated(revision: number) {
    return refresh(() => revision === mutationRevisionRef.current);
  }

  function startSaving(restyle = false) {
    setPendingOperations((current) => current + 1);
    if (restyle) setPendingRestyles((current) => current + 1);
  }

  function finishSaving(restyle = false) {
    setPendingOperations((current) => Math.max(0, current - 1));
    if (restyle) setPendingRestyles((current) => Math.max(0, current - 1));
  }

  /** Selection changes from the canvas and inspector. Widgets others hold are left out. */
  function selectWidgets(action: SetStateAction<string[]>) {
    const next = typeof action === 'function' ? action(selectedIdsRef.current) : action;
    const held = next.map((id) => heldByOthers.get(id)).find((lock) => lock !== undefined);
    if (held) {
      const widget = dashboardRef.current.widgets.find((item) => item.id === held.widgetId);
      setNotice(
        `${widget ? widgetLabel(widget) : 'This widget'} is being edited by ${lockHolderLabel(held)}.`,
      );
    }
    const allowed = next.filter((id) => !heldByOthers.has(id));
    selectedIdsRef.current = allowed;
    setSelectedIds(allowed);
  }

  // Ids can outlive their widget when another editor removes it, so the selection reads through.
  const selection = dashboard.widgets.filter((widget) => selectedIds.includes(widget.id));
  const selected = selection.length === 1 ? selection[0] : undefined;

  // Arrow keys and Delete act on the selection only while nothing else has focus, or a widget's
  // drag handle does, so typing in the inspector or a widget's own inputs is left alone.
  const selectionKeysRef = useRef<(event: KeyboardEvent) => void>(undefined);
  selectionKeysRef.current = (event) => {
    const target = event.target;
    const onCanvas =
      target === document.body ||
      (target instanceof Element && target.closest('.widget-drag-handle'));
    // Cmd+Z only acts on the canvas and history controls, so text fields and the Markdown editor keep their own undo.
    if (
      !event.defaultPrevented &&
      (onCanvas ||
        (target instanceof Element &&
          target.closest('[data-history-controls], [data-column-handle]'))) &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === 'z'
    ) {
      event.preventDefault();
      void undoStep(event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.defaultPrevented || !onCanvas || !selection.length || desktop === false) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setRemoveTargets(selection);
      return;
    }
    const step = arrowSteps[event.key];
    if (!step) return;
    event.preventDefault();
    nudgeSelection(step.dx, step.dy);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => selectionKeysRef.current?.(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  async function saveLayout(next: Layout, requestedCanvasRows = dashboardRef.current.canvasRows) {
    const revision = ++mutationRevisionRef.current;
    const byId = new Map(next.map((item) => [item.i, item]));
    const canvasRows = Math.max(10, requestedCanvasRows, ...next.map((item) => item.y + item.h));
    const previousLayouts = new Map(
      dashboardRef.current.widgets.map((widget) => [widget.id, widget.layout]),
    );
    const previousCanvasRows = dashboardRef.current.canvasRows;
    const optimistic = updateDashboard((current) => ({
      ...current,
      canvasRows,
      widgets: current.widgets.map((widget) => {
        const item = byId.get(widget.id);
        return item
          ? {
              ...widget,
              layout: { x: item.x, y: item.y, width: item.w, height: item.h },
            }
          : widget;
      }),
    }));
    const optimisticLayouts = new Map(
      optimistic.widgets.map((widget) => [widget.id, widget.layout]),
    );
    startSaving();
    setError(undefined);
    try {
      await enqueueMutation(() => {
        const current = dashboardRef.current;
        return callApi({
          action: 'updateLayout',
          pageId,
          dashboardId: current.id,
          canvasRows: current.canvasRows,
          placements: current.widgets.map((widget) => ({
            widgetId: widget.id,
            placement: widget.layout,
          })),
        });
      });
      if (revision === mutationRevisionRef.current) {
        setError(undefined);
        await refreshUnlessOutdated(revision);
      }
    } catch (caught) {
      if (revision === mutationRevisionRef.current) {
        actionFailed("Couldn't save the layout. Previous layout restored.", caught);
        updateDashboard((current) => ({
          ...current,
          ...rollbackFailedLayoutState(
            current,
            { placements: previousLayouts, canvasRows: previousCanvasRows },
            { placements: optimisticLayouts, canvasRows },
          ),
        }));
        setError(message(caught));
      }
      void refreshUnlessOutdated(revision);
    } finally {
      finishSaving();
    }
  }

  async function addWidget(type: BuilderType, dropped?: LayoutItem) {
    const entry = catalog.find((item) => item.type === type)!;
    const pendingId = `pending_${crypto.randomUUID()}`;
    setPendingAddition({
      id: pendingId,
      title: entry.label,
      layout: dropped
        ? { x: dropped.x, y: dropped.y, width: dropped.w, height: dropped.h }
        : appendPlacement(
            dashboardRef.current.widgets,
            entry.size.width,
            entry.size.height,
            dashboardRef.current.columns,
          ),
    });
    let revision: number | undefined;
    startSaving();
    setError(undefined);
    try {
      const definition = await defaultDefinition(callApi, type, dataSources[0]);
      revision = ++mutationRevisionRef.current;
      const result = await enqueueMutation(() =>
        callApi<{ widget: DashboardWidget }>({
          action: 'addWidget',
          pageId,
          dashboardId: dashboardRef.current.id,
          definition,
          width: dropped?.w ?? entry.size.width,
          height: dropped?.h ?? entry.size.height,
        }),
      );
      const widget = result.widget;
      setPendingAddition((current) => (current?.id === pendingId ? undefined : current));
      const next = updateDashboard((current) => ({
        ...current,
        canvasRows: Math.max(current.canvasRows, widget.layout.y + widget.layout.height + 2),
        widgets: current.widgets.some((item) => item.id === widget.id)
          ? current.widgets
          : [...current.widgets, widget],
      }));
      setSelectedIds([widget.id]);
      setMobileOpen(true);
      if (dropped)
        await saveLayout(
          next.widgets.map((item) => ({
            i: item.id,
            x: item.id === widget.id ? dropped.x : item.layout.x,
            y: item.id === widget.id ? dropped.y : item.layout.y,
            w: item.id === widget.id ? dropped.w : item.layout.width,
            h: item.id === widget.id ? dropped.h : item.layout.height,
          })),
        );
      else if (revision === mutationRevisionRef.current) {
        setError(undefined);
        await refreshUnlessOutdated(revision);
      }
    } catch (caught) {
      actionFailed("Couldn't add widget.", caught);
      if (revision === undefined || revision === mutationRevisionRef.current)
        setError(message(caught));
      if (revision !== undefined) void refreshUnlessOutdated(revision);
    } finally {
      setPendingAddition((current) => (current?.id === pendingId ? undefined : current));
      finishSaving();
    }
  }

  async function updateWidget(
    widget: DashboardWidget,
    definition: WidgetDefinition,
    libraryMetric?: LibraryMetricDraft,
    trigger?: 'autosave' | 'blur',
  ) {
    const revision = ++mutationRevisionRef.current;
    let saveFailed = false;
    const previous = widget;
    const controlFieldChanged =
      widget.definition.type === 'control' &&
      definition.type === 'control' &&
      (widget.definition.dataSourceId !== definition.dataSourceId ||
        widget.definition.fieldId !== definition.fieldId);
    const previousControlValues = controlState.values?.[widget.id];
    if (controlFieldChanged) setControlState((current) => clearControlValue(current, widget.id));
    updateDashboard((current) => ({
      ...current,
      widgets: current.widgets.map((item) =>
        item.id === widget.id ? { ...item, definition } : item,
      ),
    }));
    // A pending widget previews its unsaved definition with an uncached query. Restyling alone
    // keeps the saved result, because it never changes what the query returns.
    const queryChanged =
      stableStringify(withoutCardPresentation(widget.definition)) !==
      stableStringify(withoutCardPresentation(definition));
    if (queryChanged)
      setPendingWidgets((current) => ({
        ...current,
        [widget.id]: (current[widget.id] ?? 0) + 1,
      }));
    // A queued edit builds on our preceding save, never on a background refresh.
    const saves = (savingWidgetsRef.current[widget.id] ??= {
      pending: 0,
      revision: widget.revision!,
    });
    saves.pending++;
    startSaving(!queryChanged);
    setError(undefined);
    try {
      const result = await enqueueMutation(() =>
        callApi<{ widget: DashboardWidget }>(
          {
            action: 'updateWidget',
            baseRevision: saves.revision,
            dashboardId: dashboardRef.current.id,
            widgetId: widget.id,
            definition,
            libraryMetric,
          },
          { trigger: trigger === 'blur' ? undefined : trigger },
        ),
      );
      saves.revision = result.widget.revision!;
      updateDashboard((current) => ({
        ...current,
        widgets: current.widgets.map((item) =>
          item.id === widget.id
            ? {
                ...item,
                revision: saves.revision,
                definition:
                  item.definition === definition ? result.widget.definition : item.definition,
                definitionHash: result.widget.definitionHash,
              }
            : item,
        ),
      }));
      // Saves are ordered, but a refresh can finish after the next save fails.
      if (trigger) clearDraftFailure(widget.id);
      if (revision === mutationRevisionRef.current) {
        setError(undefined);
        await refreshUnlessOutdated(revision);
      }
      return true;
    } catch (caught) {
      if (trigger) reportDraftFailure(initialDashboard.id, widget.id, caught);
      else actionFailed("Couldn't save widget.", caught);

      if (
        controlFieldChanged &&
        dashboardRef.current.widgets.find((item) => item.id === widget.id)?.definition ===
          definition
      )
        setControlState((current) => {
          if ((current.values?.[widget.id]?.length ?? 0) > 0) return current;
          const values = { ...current.values };
          if (previousControlValues) values[widget.id] = previousControlValues;
          else delete values[widget.id];
          return { ...current, values: Object.keys(values).length ? values : undefined };
        });
      updateDashboard((current) => ({
        ...current,
        widgets: current.widgets.map((item) =>
          item.id === widget.id && item.definition === definition
            ? {
                ...item,
                definition: previous.definition,
                definitionHash: previous.definitionHash,
              }
            : item,
        ),
      }));
      if (revision === mutationRevisionRef.current)
        setError(trigger ? { widgetId: widget.id, message: message(caught) } : message(caught));
      // The save may have failed because someone else changed the dashboard, and later saves send
      // whole definitions, so they need what the server has now.
      saveFailed = true;
      return false;
    } finally {
      if (--saves.pending === 0) delete savingWidgetsRef.current[widget.id];
      if (queryChanged)
        setPendingWidgets((current) => {
          const next = (current[widget.id] ?? 1) - 1;
          if (next > 0) return { ...current, [widget.id]: next };
          const { [widget.id]: _removed, ...rest } = current;
          return rest;
        });
      finishSaving(!queryChanged);
      if (saveFailed) void refreshUnlessOutdated(revision);
    }
  }

  async function removeWidget(widget: DashboardWidget) {
    const revision = ++mutationRevisionRef.current;
    startSaving();
    setError(undefined);
    try {
      await enqueueMutation(() =>
        callApi({
          action: 'removeWidget',
          dashboardId: dashboardRef.current.id,
          widgetId: widget.id,
        }),
      );
      updateDashboard((current) => {
        const next = {
          ...current,
          widgets: current.widgets.filter((item) => item.id !== widget.id),
        };
        setControlState((controlState) =>
          withoutWidgetControlState(
            controlState,
            widget,
            dashboardWidgets(next).some((item) => item.definition.type === 'dateControl'),
          ),
        );
        return next;
      });
      setSelectedIds((current) => current.filter((id) => id !== widget.id));
      if (revision === mutationRevisionRef.current) {
        setError(undefined);
        await refreshUnlessOutdated(revision);
      }
      discardDraft(widget.id);
      return true;
    } catch (caught) {
      actionFailed("Couldn't remove widget.", caught);
      if (revision === mutationRevisionRef.current) setError(message(caught));
      void refreshUnlessOutdated(revision);
      return false;
    } finally {
      finishSaving();
    }
  }

  /** Undoes or redoes this tab's latest step on the server, after every queued save. */
  async function undoStep(direction: 'undo' | 'redo') {
    const revision = ++mutationRevisionRef.current;
    startSaving();
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await enqueueMutation(() =>
        callApi<{ result: 'applied' | 'dropped' | 'empty'; message?: string }>({
          action: direction,
          dashboardId: dashboardRef.current.id,
        }),
      );
      if (result.result === 'empty')
        setNotice(direction === 'undo' ? 'Nothing to undo.' : 'Nothing to redo.');
      else if (result.message) setNotice(result.message);
      await refreshUnlessOutdated(revision);
    } catch (caught) {
      actionFailed(
        direction === 'undo' ? "Couldn't undo change." : "Couldn't redo change.",
        caught,
      );
      if (revision === mutationRevisionRef.current) setError(message(caught));
      // Queued saves this undo superseded skip their own rollback, so show the stored document.
      void refreshUnlessOutdated(revision);
    } finally {
      finishSaving();
    }
  }

  async function restackWidget(widget: DashboardWidget, stacking: WidgetStacking) {
    const revision = mutationRevisionRef.current;
    startSaving();
    setError(undefined);
    try {
      await enqueueMutation(() =>
        callApi({
          action: 'moveWidget',
          dashboardId: dashboardRef.current.id,
          widgetId: widget.id,
          // Read at send time so a queued drag or resize of this widget is not undone.
          placement:
            dashboardRef.current.widgets.find((item) => item.id === widget.id)?.layout ??
            widget.layout,
          stacking,
        }),
      );
      await refreshUnlessOutdated(revision);
    } catch (caught) {
      actionFailed("Couldn't change widget layer.", caught);
      setError(message(caught));
    } finally {
      finishSaving();
    }
  }

  /** Moves every selected widget one cell, stopping the group at the grid edge. */
  function nudgeSelection(dx: number, dy: number) {
    const { widgets, columns } = dashboardRef.current;
    const moving = widgets.filter((widget) => selectedIds.includes(widget.id));
    if (!moving.length) return;
    const offset = clampGroupOffset(
      moving.map((widget) => widget.layout),
      dx,
      dy,
      columns,
    );
    if (!offset.dx && !offset.dy) return;
    browserAnalytics()?.capture('widget_selection_action', {
      action: 'nudge',
      widget_count: moving.length,
    });
    void saveLayout(
      layoutFor(
        widgets.map((widget) =>
          moving.includes(widget)
            ? {
                ...widget,
                layout: {
                  ...widget.layout,
                  x: widget.layout.x + offset.dx,
                  y: widget.layout.y + offset.dy,
                },
              }
            : widget,
        ),
      ),
    );
  }

  async function removeWidgets(widgets: DashboardWidget[]) {
    if (widgets.length > 1)
      browserAnalytics()?.capture('widget_selection_action', {
        action: 'remove',
        widget_count: widgets.length,
      });
    // Drop each removed widget from the dialog right away, so a retry after a failure only
    // removes what is still there.
    for (const widget of widgets) {
      if (!(await removeWidget(widget))) return false;
      setRemoveTargets((current) => current.filter((target) => target.id !== widget.id));
    }
    return true;
  }

  function saveRowInsertion(cut: number) {
    const next = insertRow(dashboardRef.current.widgets, dashboardRef.current.canvasRows, cut);
    if (!next) return;
    void saveLayout(layoutFor(next.widgets), next.canvasRows);
  }

  // A table header click in the builder saves the default sort, like any other widget edit.
  async function saveSort(widget: DashboardWidget, sort: WidgetSort | undefined) {
    if (widget.definition.type !== 'table') return;
    const saved = await updateWidget(widget, {
      ...widget.definition,
      sort: sort ? [sort] : undefined,
    });
    if (!saved) throw new Error('The sort was not saved.');
  }

  function saveRowRemoval(row: number) {
    const next = removeEmptyRow(dashboardRef.current.widgets, dashboardRef.current.canvasRows, row);
    if (!next) return;
    void saveLayout(layoutFor(next.widgets), next.canvasRows);
  }

  const inspectorPanel = (
    // Text autosaves while the editor is in use, which would otherwise keep graying out its toolbar.
    <fieldset
      disabled={inspectorLocked && selected?.definition.type !== 'text'}
      className="min-w-0 border-0 p-0"
    >
      {selected ? (
        <>
          <WidgetSettings
            dashboard={dashboard}
            pageId={pageId}
            refresh={refresh}
            key={selected.id}
            dashboardId={dashboard.id}
            dashboardDefaultDateRange={dashboard.defaultDateRange}
            theme={dashboard.theme}
            timezone={dashboard.timezone}
            widget={selected}
            dataSources={dataSources}
            onClose={() => setSelectedIds([])}
            onChange={(definition, libraryMetric, trigger) =>
              updateWidget(selected, definition, libraryMetric, trigger)
            }
            onRemoveEmptyRowAbove={
              dashboard.canvasRows > 10 &&
              selected.layout.y > 0 &&
              isRowEmpty(dashboard.widgets, selected.layout.y - 1)
                ? () => saveRowRemoval(selected.layout.y - 1)
                : undefined
            }
            onRemoveEmptyRowBelow={
              dashboard.canvasRows > 10 &&
              selected.layout.y + selected.layout.height < dashboard.canvasRows &&
              isRowEmpty(dashboard.widgets, selected.layout.y + selected.layout.height)
                ? () => saveRowRemoval(selected.layout.y + selected.layout.height)
                : undefined
            }
          />
          <LayerSettings
            widgets={dashboard.widgets}
            selected={selected}
            onSelect={(widgetId) => selectWidgets([widgetId])}
            onRestack={(stacking) => void restackWidget(selected, stacking)}
          />
        </>
      ) : selection.length > 1 ? (
        <div className="flex flex-col items-start gap-3">
          <h2 className="text-sm font-medium">{selection.length} widgets selected</h2>
          <p className="text-sm text-muted-foreground">
            Drag or use the arrow keys to move them together.
          </p>
          <Button variant="outline" size="sm" onClick={() => setRemoveTargets(selection)}>
            Remove {selection.length} widgets
          </Button>
        </div>
      ) : (
        <p className="pt-10 text-sm text-muted-foreground">
          Select a widget to edit it. <span className="block">Shift-click to select several.</span>
        </p>
      )}
    </fieldset>
  );
  const catalogPanel = (
    <WidgetCatalog
      disabled={saving}
      hasDateControl={dashboardWidgets(dashboard).some(
        (widget) => widget.definition.type === 'dateControl',
      )}
      onAdd={async (type) => {
        setCatalogOpen(false);
        await addWidget(type);
      }}
      onDragStart={(type) => {
        draggedType.current = type;
      }}
    />
  );

  const historyControls = (
    <div
      data-history-controls
      role="group"
      aria-label="Edit history"
      className="flex items-center text-muted-foreground max-md:-ml-2 md:ml-1"
    >
      <DashboardActionTooltip label="Undo (Ctrl/⌘ Z)">
        <Button variant="ghost" size="icon" aria-label="Undo" onClick={() => void undoStep('undo')}>
          <Undo2Icon />
        </Button>
      </DashboardActionTooltip>
      <DashboardActionTooltip label="Redo (Ctrl/⌘ Shift Z)">
        <Button variant="ghost" size="icon" aria-label="Redo" onClick={() => void undoStep('redo')}>
          <Redo2Icon />
        </Button>
      </DashboardActionTooltip>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {desktop === false ? (
        <div className="sticky top-(--app-header-height,0px) z-40 -mx-4 -my-2 flex items-center justify-between bg-background px-4 py-2 sm:-mx-6 sm:px-6">
          {historyControls}
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger render={<Button />}>
              {selected ? (
                <Settings2Icon data-icon="inline-start" />
              ) : (
                <Grid2X2PlusIcon data-icon="inline-start" />
              )}
              {selected ? 'Widget settings' : 'Add widget'}
            </SheetTrigger>
            <SheetContent side="right" className="w-[min(92vw,24rem)] overflow-y-auto">
              <SheetHeader>
                <SheetTitle>{selected ? 'Widget settings' : 'Add widget'}</SheetTitle>
                <SheetDescription>
                  Every builder action is available without drag and resize.
                </SheetDescription>
              </SheetHeader>
              <div className="px-4 pb-6">{selected ? inspectorPanel : catalogPanel}</div>
            </SheetContent>
          </Sheet>
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{typeof error === 'string' ? error : error.message}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      ) : null}
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          {desktop !== false ? (
            <>
              {/* Pinned so a widget can be added from the bottom of a long canvas. z-40 sits above
                the canvas row controls (z-30) and below the catalog popover (z-50). Edge scrolling
                upwards starts below it (data-builder-toolbar). */}
              <div
                data-builder-toolbar
                className="sticky top-(--app-header-height,0px) z-40 -mt-2 flex items-center gap-2 bg-background py-2"
              >
                <Popover open={catalogOpen} onOpenChange={setCatalogOpen}>
                  <PopoverTrigger render={<Button />}>
                    <Grid2X2PlusIcon data-icon="inline-start" />
                    Add widget
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-[21rem]">
                    {catalogPanel}
                  </PopoverContent>
                </Popover>
                {historyControls}
              </div>
            </>
          ) : null}
          {/* Shown as viewers see it; it is edited in the dashboard settings. */}
          {hasDashboardHeader(dashboard.theme?.header) ? (
            <DashboardHeaderBar dashboard={dashboard} />
          ) : null}
          <BuilderCanvas
            dashboard={dashboard}
            desktop={desktop}
            saving={saving}
            selectedIds={selectedIds}
            setSelectedIds={selectWidgets}
            heldByOthers={heldByOthers}
            setMobileOpen={setMobileOpen}
            setRemoveTargets={setRemoveTargets}
            pendingWidgets={pendingWidgets}
            pendingAddition={pendingAddition}
            controlState={controlState}
            setControlState={setControlState}
            draggedType={draggedType}
            setCatalogOpen={setCatalogOpen}
            addWidget={addWidget}
            saveLayout={saveLayout}
            saveRowInsertion={saveRowInsertion}
            saveRowRemoval={saveRowRemoval}
            saveSort={saveSort}
            saveTable={updateWidget}
          />
        </div>
        {desktop ? (
          <aside className="sticky top-[calc(var(--app-header-height,0px)+1rem)] max-h-[calc(100vh-var(--app-header-height,0px)-2rem)] -ml-1 overflow-y-auto px-1">
            {inspectorPanel}
          </aside>
        ) : null}
      </div>
      <Dialog
        open={removeTargets.length > 0}
        onOpenChange={(open) => {
          if (!open && !removing) setRemoveTargets([]);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Remove{' '}
              {removeTargets.length === 1
                ? widgetLabel(removeTargets[0])
                : `${removeTargets.length} widgets`}
              ?
            </DialogTitle>
            <DialogDescription>
              {removeTargets.length === 1 ? 'The widget and its settings are' : 'They are'} deleted
              from this dashboard. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />} disabled={removing}>
              {removeTargets.length === 1 ? 'Keep widget' : 'Keep widgets'}
            </DialogClose>
            <Button
              variant="destructive"
              disabled={removing}
              onClick={async () => {
                setRemoving(true);
                try {
                  if (await removeWidgets(removeTargets)) setRemoveTargets([]);
                } finally {
                  setRemoving(false);
                }
              }}
            >
              {removing
                ? 'Removing...'
                : removeTargets.length === 1
                  ? 'Remove widget'
                  : `Remove ${removeTargets.length} widgets`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export type { BuilderDataSource } from './dashboard-builder/shared';

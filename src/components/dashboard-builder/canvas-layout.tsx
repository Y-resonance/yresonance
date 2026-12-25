import { Card, CardHeader, CardTitle, CardContent } from '#/components/ui/card';
import { Skeleton } from '#/components/ui/skeleton';
import type { DashboardCanvas } from '#/domain/dashboard-pages';
import { DASHBOARD_GRID } from '#/domain/layout';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import GridLayout, { useContainerWidth, type Compactor, type LayoutItem } from 'react-grid-layout';
import { bottom, noOverlapCompactor } from 'react-grid-layout/core';
import { GridBackground } from 'react-grid-layout/extras';
import { DashboardWidgetView } from '#/components/dashboard-view';
import type { ControlState, DashboardTheme, WidgetSort } from '#/domain/schema';
import { clampGroupOffset, isRowEmpty, pushDownBelow, rowInsertionCuts } from '#/domain/layout';
import { browserAnalytics } from '#/analytics/browser';
import { widgetLabel } from '#/domain/widget-label';
import { dashboardCanvasScheme, dashboardCanvasStyle, widgetBoxStyle } from '#/domain/appearance';
import { cn } from '#/lib/utils';
import { GripVerticalIcon, Trash2Icon } from 'lucide-react';
import { catalog } from './catalog';
import { followGestureWithScroll } from './edge-scroll';
import type { BuilderType } from './shared';
import { type DashboardWidget } from '#/domain/schema';
import { type Layout } from 'react-grid-layout';
import { Button } from '#/components/ui/button';
import { PlusIcon, MinusIcon } from 'lucide-react';
import { lockHolderLabel, type WidgetLock } from '#/components/dashboard-presence';

// The grid's placeholder for a catalog widget dragged over the canvas.
const DROPPING_ID = '__dropping__';

export interface PendingCanvasWidget {
  id: string;
  title: string;
  layout: DashboardWidget['layout'];
}

/**
 * Outline and name of whoever holds a widget, in their colour. The desktop grid cell clips
 * overflow, so there the name sits inside the top-right corner, where the hidden remove button
 * was; the mobile frame does not clip and keeps its buttons top-right, so the name sits on the
 * top-left edge.
 */
function HeldWidgetMark({ lock, inside }: { lock: WidgetLock; inside: boolean }) {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] border-2"
      style={{ borderColor: lock.color }}
    >
      <span
        className={cn(
          'absolute top-0 max-w-[calc(100%-2rem)] truncate px-1.5 text-xs leading-5 font-medium text-white',
          inside ? 'right-0 rounded-bl-md' : 'left-2 -translate-y-1/2 rounded',
        )}
        style={{ backgroundColor: lock.color }}
      >
        {lockHolderLabel(lock)}
      </span>
    </div>
  );
}

function PendingWidget({ widget }: { widget: PendingCanvasWidget }) {
  return (
    <Card className="h-full" role="status" aria-label={`Adding ${widget.title}`}>
      <CardHeader>
        <CardTitle>{widget.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <Skeleton className="h-8 w-2/3" />
      </CardContent>
    </Card>
  );
}

/**
 * The builder frame around a widget. A styled widget paints its own box, so its frame only follows
 * the radius, carries the shadow (the frame clips the card's own) as a class that composes with the
 * selection ring, and sits on the canvas colour so a translucent background looks as viewers see it.
 */
function widgetFrame(theme: DashboardTheme | undefined, widget: DashboardWidget) {
  const box = widgetBoxStyle(theme, widget.definition.appearance);
  if (!box) return { className: 'bg-card shadow-sm ring-1 ring-foreground/10' };
  return {
    className: box.boxShadow === 'none' ? undefined : 'shadow-md',
    style: {
      borderRadius: box.borderRadius,
      backgroundColor: dashboardCanvasStyle(theme).backgroundColor ?? 'var(--background)',
    },
  };
}

/** Shift, Cmd or Ctrl adds a widget to the selection, or takes it out again. */
export function toggledSelection(selectedIds: string[], widgetId: string, event: MouseEvent) {
  if (!(event.shiftKey || event.metaKey || event.ctrlKey)) return [widgetId];
  return selectedIds.includes(widgetId)
    ? selectedIds.filter((id) => id !== widgetId)
    : [...selectedIds, widgetId];
}

export function layoutFor(widgets: DashboardWidget[]): Layout {
  return widgets.map((widget) => ({
    i: widget.id,
    x: widget.layout.x,
    y: widget.layout.y,
    w: widget.layout.width,
    h: widget.layout.height,
  }));
}

/** Resizing pushes covered widgets down (see `pushDownBelow`); grid items name sizes w and h. */
function pushDownGridItems(next: Layout, before: LayoutItem) {
  const pushed = pushDownBelow(
    next.map((item) => ({
      id: item.i,
      layout: { x: item.x, y: item.y, width: item.w, height: item.h },
    })),
    before.i,
    { x: before.x, y: before.y, width: before.w, height: before.h },
  );
  return next.map((item, index) => ({ ...item, y: pushed[index].layout.y }));
}

export function RowInsertionControl({
  cut,
  disabled,
  onInsert,
}: {
  cut: number;
  disabled: boolean;
  onInsert: () => void;
}) {
  const label = cut === 0 ? 'Insert first row' : `Insert row after row ${cut}`;
  // The hover strip only fills the gap between rows, so the resize edges of the widgets above and
  // below stay reachable.
  return (
    <div
      className="group/row absolute right-2 left-2 z-20 flex h-2 -translate-y-1/2 items-center"
      style={{
        top:
          cut === 0
            ? DASHBOARD_GRID.margin[1]
            : cut * (DASHBOARD_GRID.rowHeight + DASHBOARD_GRID.margin[1]) +
              DASHBOARD_GRID.margin[1] / 2,
      }}
    >
      <span className="h-px flex-1 bg-primary opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100" />
      <Button
        className="opacity-0 transition-none group-hover/row:opacity-100 focus-visible:opacity-100"
        size="icon-xs"
        disabled={disabled}
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          onInsert();
        }}
      >
        <PlusIcon />
      </Button>
      <span className="h-px flex-1 bg-primary opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100" />
    </div>
  );
}

export function RowRemovalControl({
  row,
  disabled,
  onRemove,
}: {
  row: number;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <Button
      className="absolute right-3 z-30 -translate-y-1/2 opacity-0 transition-none hover:opacity-100 focus-visible:opacity-100"
      style={{
        top:
          row * (DASHBOARD_GRID.rowHeight + DASHBOARD_GRID.margin[1]) +
          DASHBOARD_GRID.margin[1] +
          DASHBOARD_GRID.rowHeight / 2,
      }}
      variant="outline"
      size="icon-xs"
      disabled={disabled}
      aria-label={`Remove empty row ${row + 1}`}
      onClick={(event) => {
        event.stopPropagation();
        onRemove();
      }}
    >
      <MinusIcon />
    </Button>
  );
}

export function BuilderCanvas({
  dashboard,
  desktop,
  saving,
  selectedIds,
  setSelectedIds,
  setMobileOpen,
  setRemoveTargets,
  pendingWidgets,
  pendingAddition,
  controlState,
  setControlState,
  draggedType,
  setCatalogOpen,
  addWidget,
  saveLayout,
  saveRowInsertion,
  saveRowRemoval,
  saveSort,
  saveTable,
  heldByOthers = new Map(),
}: {
  dashboard: DashboardCanvas;
  desktop: boolean | undefined;
  saving: boolean;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setMobileOpen: Dispatch<SetStateAction<boolean>>;
  setRemoveTargets: Dispatch<SetStateAction<DashboardWidget[]>>;
  pendingWidgets: Record<string, number>;
  pendingAddition?: PendingCanvasWidget;
  controlState: ControlState;
  setControlState: Dispatch<SetStateAction<ControlState>>;
  draggedType: RefObject<BuilderType | undefined>;
  setCatalogOpen: Dispatch<SetStateAction<boolean>>;
  addWidget: (type: BuilderType, dropped?: LayoutItem) => Promise<void>;
  saveLayout: (next: Layout, requestedCanvasRows?: number) => Promise<void>;
  saveRowInsertion: (cut: number) => void;
  saveRowRemoval: (row: number) => void;
  saveTable: (widget: DashboardWidget, definition: DashboardWidget['definition']) => void;
  saveSort: (widget: DashboardWidget, sort: WidgetSort | undefined) => Promise<void>;
  // Widgets other sessions hold: marked and not removable or selectable here, but still movable.
  heldByOthers?: ReadonlyMap<string, WidgetLock>;
}) {
  const [chartRevision, setChartRevision] = useState(0);
  // Set while the grid is moving or resizing a widget: the click that ends such a gesture
  // lands on the canvas background and must not be read as a deselect.
  const gridGestureRef = useRef(false);
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true });
  // Set while one widget of a multi-selection is dragged. The grid only moves the dragged widget,
  // and it ignores layout props mid-drag, so the compactor it runs on every drag step moves the
  // rest of the selection by the same offset. The saved layout then holds the whole group.
  const groupDragRef = useRef<{ id: string; origins: Map<string, DashboardWidget['layout']> }>(
    undefined,
  );
  // Rows the moved or resized widget reaches mid-gesture, so the grid draws them before release,
  // and the most it reached. The page keeps that peak height until release: if it shrank as the
  // widget is pulled back, the browser would clamp the scroll, which moves the widget under the
  // pointer and shrinks it further. Set while a gesture runs.
  const [gestureRows, setGestureRows] = useState<{ rows: number; peak: number }>();
  // Only during a gesture: a catalog widget dragged over the canvas moves too.
  function trackGestureRows(current: Layout) {
    const rows = bottom(current);
    setGestureRows((gesture) =>
      !gesture || gesture.rows === rows ? gesture : { rows, peak: Math.max(gesture.peak, rows) },
    );
  }
  const stopEdgeScrollRef = useRef<() => void>(undefined);
  // The grid never reports the release when it goes away mid-gesture: on unmount, or when a
  // narrowing window switches the canvas to the stacked layout.
  useEffect(
    () => () => {
      stopEdgeScrollRef.current?.();
      stopEdgeScrollRef.current = undefined;
      setGestureRows(undefined);
      groupDragRef.current = undefined;
    },
    [desktop],
  );
  // Moves and vertical resizes scroll the page at the screen edges; side handles do not.
  function startGesture(current: Layout, event: Event, edgeScroll?: { shiftByScroll: boolean }) {
    gridGestureRef.current = true;
    setGestureRows({ rows: bottom(current), peak: bottom(current) });
    stopEdgeScrollRef.current?.();
    stopEdgeScrollRef.current = edgeScroll
      ? followGestureWithScroll({
          top: () =>
            document.querySelector('[data-builder-toolbar]')?.getBoundingClientRect().bottom ?? 0,
          ...edgeScroll,
          start: event,
        })
      : undefined;
  }
  function endGesture(next: Layout, item: LayoutItem | null, gesture: 'resize' | 'move') {
    stopEdgeScrollRef.current?.();
    stopEdgeScrollRef.current = undefined;
    setGestureRows(undefined);
    const rowsAdded = bottom(next) - dashboard.canvasRows;
    const widget = dashboard.widgets.find((entry) => entry.id === item?.i);
    if (widget && rowsAdded > 0)
      browserAnalytics()?.capture('canvas_grown', {
        rows_added: rowsAdded,
        widget_type: widget.definition.type,
        gesture,
      });
  }
  function selectFromClick(widgetId: string, event: ReactMouseEvent) {
    // Keeps the canvas background click from deselecting again, and the frame from handling a
    // click on its drag handle a second time.
    event.stopPropagation();
    // The click that ends a drag or resize keeps a selection the widget already belongs to, and
    // moving a widget someone else holds does not try to select it.
    if (gridGestureRef.current && (selectedIds.includes(widgetId) || heldByOthers.has(widgetId)))
      return;
    setSelectedIds((current) => toggledSelection(current, widgetId, event.nativeEvent));
  }
  const compactor = useMemo<Compactor>(
    () => ({
      ...noOverlapCompactor,
      compact(layout, cols) {
        const drag = groupDragRef.current;
        const dragged = layout.find((item) => item.i === drag?.id);
        const origin = drag?.origins.get(drag.id);
        if (!drag || !dragged || !origin) return noOverlapCompactor.compact(layout, cols);
        const offset = clampGroupOffset(
          [...drag.origins.values()],
          dragged.x - origin.x,
          dragged.y - origin.y,
          cols,
        );
        return layout.map((item) => {
          const start = drag.origins.get(item.i);
          return start ? { ...item, x: start.x + offset.dx, y: start.y + offset.dy } : item;
        });
      },
    }),
    [],
  );
  const layout = useMemo<Layout>(
    () => [
      ...dashboard.widgets.map((widget) => {
        const { definition } = widget;
        const { type } = definition;
        const control = type === 'control' || type === 'dateControl';
        // Text can shrink to a single cell for short labels, untitled images to a single row for
        // logos and banners (a title would leave no room for the image); controls need room for
        // their inputs.
        const min =
          type === 'text'
            ? { w: 1, h: 1 }
            : definition.type === 'image' && !definition.title
              ? { w: 2, h: 1 }
              : control
                ? { w: 4, h: 1 }
                : { w: 2, h: 2 };
        return {
          i: widget.id,
          x: widget.layout.x,
          y: widget.layout.y,
          w: widget.layout.width,
          h: widget.layout.height,
          minW: min.w,
          minH: min.h,
        };
      }),
      ...(pendingAddition
        ? [
            {
              i: pendingAddition.id,
              x: pendingAddition.layout.x,
              y: pendingAddition.layout.y,
              w: pendingAddition.layout.width,
              h: pendingAddition.layout.height,
              static: true,
            },
          ]
        : []),
    ],
    [dashboard.widgets, pendingAddition],
  );
  const gridRows = Math.max(
    dashboard.canvasRows,
    gestureRows?.rows ?? 0,
    pendingAddition ? pendingAddition.layout.y + pendingAddition.layout.height + 2 : 0,
  );
  // Matches the height GridBackground draws for that many rows.
  const rowsHeight = (rows: number) =>
    rows * (DASHBOARD_GRID.rowHeight + DASHBOARD_GRID.margin[1]) + DASHBOARD_GRID.margin[1];
  const canvasHeight = rowsHeight(gridRows);
  const insertionCuts = rowInsertionCuts(dashboard.widgets, dashboard.canvasRows);
  const frames = new Map(
    dashboard.widgets.map((widget) => [widget.id, widgetFrame(dashboard.theme, widget)]),
  );
  return (
    <>
      {desktop !== false ? (
        <div
          ref={containerRef}
          data-scheme={dashboardCanvasScheme(dashboard.theme)}
          className="relative"
          style={{
            ...dashboardCanvasStyle(dashboard.theme),
            minHeight: rowsHeight(Math.max(gridRows, gestureRows?.peak ?? 0)),
            // Page room below the canvas, so edge scrolling can always pull a widget further down.
            marginBottom: gestureRows === undefined ? undefined : 2 * DASHBOARD_GRID.rowHeight,
          }}
          onPointerDownCapture={() => {
            gridGestureRef.current = false;
          }}
          onClick={() => {
            if (gridGestureRef.current) {
              gridGestureRef.current = false;
              return;
            }
            setSelectedIds([]);
          }}
        >
          {mounted ? (
            <>
              <GridBackground
                width={width}
                cols={DASHBOARD_GRID.cols}
                rowHeight={DASHBOARD_GRID.rowHeight}
                margin={DASHBOARD_GRID.margin}
                rows={gridRows}
                color="color-mix(in srgb, var(--color-muted) 96%, var(--color-foreground) 4%)"
                // Numeric prop, so --radius-xl (0.625rem * 1.4) is inlined here to keep the
                // empty cells on the same radius as the widget cards that land on them.
                borderRadius={14}
              />
              {insertionCuts.map((cut) => (
                <RowInsertionControl
                  key={cut}
                  cut={cut}
                  disabled={saving}
                  onInsert={() => saveRowInsertion(cut)}
                />
              ))}
              {gridRows > 10
                ? Array.from({ length: gridRows }, (_, row) => row)
                    .filter((row) => isRowEmpty(dashboard.widgets, row))
                    .map((row) => (
                      <RowRemovalControl
                        key={row}
                        row={row}
                        disabled={saving}
                        onRemove={() => saveRowRemoval(row)}
                      />
                    ))
                : null}
              <GridLayout
                // The grid only accepts drops on its own element, which otherwise ends at the
                // lowest widget, so it has to span the spare rows (all of an empty canvas).
                style={{ minHeight: canvasHeight }}
                width={width}
                layout={layout}
                // Widgets stay where they are dropped and may overlap; children render in stored
                // order, so later widgets paint on top. Resizing pushes covered widgets down
                // once the gesture ends.
                compactor={compactor}
                gridConfig={DASHBOARD_GRID}
                dragConfig={{ enabled: !saving, handle: '.widget-drag-handle', threshold: 8 }}
                resizeConfig={{
                  enabled: !saving,
                  handles: ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'],
                }}
                dropConfig={{ enabled: !saving, defaultItem: { w: 4, h: 3 } }}
                droppingItem={{ i: DROPPING_ID, x: 0, y: 0, w: 4, h: 3 }}
                onDrop={(next, item) => {
                  const type = draggedType.current;
                  draggedType.current = undefined;
                  setCatalogOpen(false);
                  if (type && item) void addWidget(type, item);
                  else if (next.length === dashboard.widgets.length) void saveLayout(next);
                }}
                onDropDragOver={() => {
                  const entry = catalog.find((item) => item.type === draggedType.current);
                  return entry ? { w: entry.size.width, h: entry.size.height } : false;
                }}
                onDragStart={(current, item, _item, _placeholder, event) => {
                  if (item?.i === DROPPING_ID) return;
                  startGesture(current, event, { shiftByScroll: false });
                  if (!item || selectedIds.length < 2 || !selectedIds.includes(item.i)) return;
                  groupDragRef.current = {
                    id: item.i,
                    origins: new Map(
                      current
                        .filter((entry) => selectedIds.includes(entry.i))
                        .map((entry) => [
                          entry.i,
                          { x: entry.x, y: entry.y, width: entry.w, height: entry.h },
                        ]),
                    ),
                  };
                }}
                onResizeStart={(current, _old, _item, _placeholder, event, handle) => {
                  const edge = handle?.className.match(/react-resizable-handle-([ns])/)?.[1];
                  // A north handle moves with the page, so its moves are shifted by the scroll.
                  startGesture(current, event, edge ? { shiftByScroll: edge === 'n' } : undefined);
                }}
                onDrag={trackGestureRows}
                onResize={trackGestureRows}
                onDragStop={(next, _old, item) => {
                  endGesture(next, item, 'move');
                  const group = groupDragRef.current;
                  groupDragRef.current = undefined;
                  if (group)
                    browserAnalytics()?.capture('widget_selection_action', {
                      action: 'drag',
                      widget_count: group.origins.size,
                    });
                  void saveLayout(next);
                }}
                onResizeStop={(next, before, item) => {
                  setChartRevision((value) => value + 1);
                  const pushed = before ? pushDownGridItems(next, before) : next;
                  endGesture(pushed, item, 'resize');
                  void saveLayout(pushed);
                }}
              >
                {dashboard.widgets.map((widget) => (
                  <div
                    key={widget.id}
                    data-widget-id={widget.id}
                    className={cn(
                      'group overflow-hidden rounded-xl focus-within:ring-2 focus-within:ring-ring',
                      frames.get(widget.id)?.className,
                      selectedIds.includes(widget.id) && 'ring-2 ring-primary',
                    )}
                    style={frames.get(widget.id)?.style}
                    onClick={(event) => selectFromClick(widget.id, event)}
                  >
                    {heldByOthers.has(widget.id) ? (
                      <HeldWidgetMark lock={heldByOthers.get(widget.id)!} inside />
                    ) : null}
                    {/* Pointer users drag it; Enter selects the widget for the settings form. */}
                    <Button
                      className="widget-drag-handle absolute top-2 left-1/2 z-10 -translate-x-1/2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit ${widgetLabel(widget)}`}
                      onClick={(event) => selectFromClick(widget.id, event)}
                    >
                      <GripVerticalIcon />
                    </Button>
                    {heldByOthers.has(widget.id) ? null : (
                      <Button
                        className="absolute top-2 right-2 z-10 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${widgetLabel(widget)}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setRemoveTargets([widget]);
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                    <div
                      key={`${widget.id}-${chartRevision}`}
                      className="h-full [&>[data-slot=card]]:h-full"
                    >
                      <DashboardWidgetView
                        dashboard={dashboard}
                        widget={widget}
                        preview={Boolean(pendingWidgets[widget.id])}
                        controlState={controlState}
                        setControlState={setControlState}
                        onSaveSort={(sort) => saveSort(widget, sort)}
                        onResizeColumn={
                          heldByOthers.has(widget.id)
                            ? undefined
                            : (next) => saveTable(widget, next)
                        }
                      />
                    </div>
                  </div>
                ))}
                {pendingAddition ? (
                  <div key={pendingAddition.id} data-pending-widget-id={pendingAddition.id}>
                    <PendingWidget widget={pendingAddition} />
                  </div>
                ) : null}
              </GridLayout>
            </>
          ) : null}
        </div>
      ) : null}
      {desktop === false ? (
        <div
          className="flex flex-col gap-4"
          data-scheme={dashboardCanvasScheme(dashboard.theme)}
          style={dashboardCanvasStyle(dashboard.theme)}
        >
          {pendingAddition ? (
            <div data-pending-widget-id={pendingAddition.id}>
              <PendingWidget widget={pendingAddition} />
            </div>
          ) : null}
          {[...dashboard.widgets]
            .sort((left, right) => left.layout.y - right.layout.y || left.layout.x - right.layout.x)
            .map((widget) => (
              <div
                key={widget.id}
                data-widget-id={widget.id}
                className={cn(
                  'relative rounded-xl focus-within:ring-2 focus-within:ring-ring',
                  // This frame does not clip, so a styled card shows its own border and shadow.
                  !frames.get(widget.id)?.style && 'ring-1 ring-foreground/10',
                )}
                style={frames.get(widget.id)?.style}
              >
                {heldByOthers.has(widget.id) ? (
                  <HeldWidgetMark lock={heldByOthers.get(widget.id)!} inside={false} />
                ) : null}
                <div className="absolute top-2 right-2 z-30 flex gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Edit ${widgetLabel(widget)}`}
                    onClick={() => {
                      setSelectedIds([widget.id]);
                      // A held widget is refused with a notice; an open sheet would hide it.
                      if (!heldByOthers.has(widget.id)) setMobileOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label={`Remove ${widgetLabel(widget)}`}
                    disabled={heldByOthers.has(widget.id)}
                    onClick={() => setRemoveTargets([widget])}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
                <DashboardWidgetView
                  dashboard={dashboard}
                  widget={widget}
                  preview={Boolean(pendingWidgets[widget.id])}
                  controlState={controlState}
                  setControlState={setControlState}
                  onSaveSort={(sort) => saveSort(widget, sort)}
                  onResizeColumn={
                    heldByOthers.has(widget.id) ? undefined : (next) => saveTable(widget, next)
                  }
                />
              </div>
            ))}
        </div>
      ) : null}
    </>
  );
}

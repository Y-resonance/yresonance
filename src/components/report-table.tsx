import { pivotWidthKey } from '#/domain/widget-results';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Table } from './ui/table';
import type { WidgetDefinition } from '#/domain/schema';
import { browserAnalytics } from '#/analytics/browser';
import { cn } from '#/lib/utils';

type Definition = Extract<WidgetDefinition, { type: 'table' }>;
export type SaveTable = (next: Definition) => void;

function headings(table: HTMLTableElement) {
  return Array.from(table.querySelectorAll<HTMLTableCellElement>('thead th[data-leaf]'));
}

function measure(table: HTMLTableElement) {
  return headings(table).map((cell) => cell.getBoundingClientRect().width);
}

function layout(table: HTMLTableElement, widths?: number[]) {
  table.toggleAttribute('data-sized', !!widths);
  table.style.width = widths ? widths.reduce((a, b) => a + b, 0) + 'px' : '';
  table.style.tableLayout = widths ? 'fixed' : '';
  table.querySelectorAll('col').forEach((col, i) => {
    col.style.width = widths ? widths[i] + 'px' : '';
  });
}

// Fill spare space with automatic columns first. If every width is saved,
// preserve their proportions. Never compress a table that needs to scroll.
function fill(table: HTMLTableElement, natural: number[], saved: (number | undefined)[]) {
  const widths = natural.map((width, i) => saved[i] ?? width);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const extra = table.parentElement!.clientWidth - total;
  if (extra > 0 && total > 0) {
    const automatic = widths.reduce((sum, w, i) => (saved[i] === undefined ? sum + w : sum), 0);
    widths.forEach((width, i) => {
      if (!automatic || saved[i] === undefined)
        widths[i] = width + (extra * width) / (automatic || total);
    });
  }
  layout(table, widths);
  return widths;
}

function sync(table: HTMLTableElement, widths: (number | undefined)[]) {
  const container = table.parentElement!;
  if (table.querySelector('[data-dragging]')) return;
  const scroll = container.scrollLeft;
  if (table.hasAttribute('data-sized')) layout(table);
  if (widths.some((width) => width !== undefined)) {
    fill(table, measure(table), widths);
  }
  container.scrollLeft = scroll;
  for (const cell of headings(table)) {
    const handle = cell.querySelector('[data-column-handle]');
    if (!handle) continue;
    const width = cell.offsetWidth;
    handle.setAttribute('aria-valuenow', String(width));
    handle.setAttribute('aria-valuemin', String(Math.min(width, 48)));
    handle.setAttribute('aria-valuemax', String(Math.max(width, 640)));
  }
}

export function ReportTable({
  widths,
  children,
  className,
}: {
  widths: (number | undefined)[];
  children: ReactNode;
  className: string;
}) {
  const ref = useRef<HTMLTableElement>(null);
  // Reapply saved widths to the browser’s natural layout when the viewport or data changes.
  useLayoutEffect(() => {
    const table = ref.current!;
    const container = table.parentElement!;
    const sized = widths.some((width) => width !== undefined);
    if (!sized && !table.querySelector('[data-column-handle]')) {
      if (table.hasAttribute('data-sized')) layout(table);
      return;
    }
    sync(table, widths);
    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      if (lastWidth === container.clientWidth) return;
      lastWidth = container.clientWidth;
      sync(table, widths);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [widths]);
  return (
    <Table
      ref={ref}
      className={cn(
        className,
        'data-fitting:[&_th]:min-w-0! data-fitting:[&_th]:w-auto! data-fitting:[&_th]:whitespace-nowrap! data-fitting:[&_[data-name]]:w-auto! data-fitting:[&_[data-name]]:max-w-none! [&_th[data-leaf]]:relative data-sized:[&_th]:whitespace-normal data-sized:[&_th]:[overflow-wrap:anywhere] data-sized:[&_td]:overflow-hidden data-sized:[&_td]:text-ellipsis data-sized:[&_[data-name]]:max-w-full!',
      )}
    >
      <colgroup>
        {widths.map((_, i) => (
          <col key={i} />
        ))}
      </colgroup>
      {children}
    </Table>
  );
}

const clamp = (value: number) => Math.max(48, Math.min(640, Math.round(value)));

// Automatic columns can already be outside the range accepted by saved widths.
function resize(start: number, delta: number) {
  const width = clamp(start + delta);
  return (width - start) * delta > 0 ? width : start;
}

export function ColumnHandle({
  definition,
  index,
  label,
  pivotValue,
  savedWidths,
  save,
}: {
  definition: Definition;
  index: number;
  label: string;
  pivotValue?: string;
  savedWidths: (number | undefined)[];
  save: SaveTable;
}) {
  const drag = useRef<{
    x: number;
    natural: number[];
    width: number;
    table: HTMLTableElement;
    scroll: number;
    pointerId: number;
  } | null>(null);
  function commit(width: number, method: 'drag' | 'keyboard' | 'fit') {
    const { dimensions, metrics, pivotDimension } = definition;
    const metricIndex = (index - dimensions.length) % metrics.length;
    const dimension = index < dimensions.length;
    if (dimension) {
      save({
        ...definition,
        dimensions: dimensions.map((d, i) => (i === index ? { ...d, resizedWidth: width } : d)),
      });
    } else {
      const key =
        pivotValue !== undefined && pivotDimension
          ? pivotWidthKey(pivotDimension.fieldId, pivotValue)
          : undefined;
      save({
        ...definition,
        metrics: metrics.map((metric, i) =>
          i !== metricIndex
            ? metric
            : key
              ? { ...metric, pivotWidths: { ...metric.pivotWidths, [key]: width } }
              : { ...metric, resizedWidth: width },
        ),
      });
    }
    browserAnalytics()?.capture('table_column_resized', {
      method,
      column_kind: dimension ? 'dimension' : pivotValue ? 'pivot' : 'metric',
      width,
    });
  }
  function fit(handle: HTMLElement) {
    const table = handle.closest('table')!;
    const widths = measure(table);
    const scroll = table.parentElement!.scrollLeft;
    layout(table);
    table.style.width = 'max-content';
    table.dataset.fitting = '';
    const width = clamp(headings(table)[index]!.offsetWidth);
    delete table.dataset.fitting;
    layout(table, widths);
    table.parentElement!.scrollLeft = scroll;
    commit(width, 'fit');
  }
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label={'Resize ' + label}
      aria-valuemin={48}
      aria-valuemax={640}
      title="Drag to resize, double-click to fit"
      tabIndex={0}
      data-column-handle=""
      className="absolute inset-y-0 right-0 z-10 w-2 cursor-col-resize touch-none select-none outline-none after:absolute after:inset-y-1 after:right-0 after:w-px after:bg-muted-foreground/30 hover:after:w-0.5 hover:after:bg-primary focus-visible:after:bg-primary data-dragging:after:top-0 data-dragging:after:h-[var(--guide)] data-dragging:after:w-0.5 data-dragging:after:bg-primary"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => fit(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && drag.current) {
          e.currentTarget.releasePointerCapture(drag.current.pointerId);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          fit(e.currentTarget);
        }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const start = savedWidths[index] ?? e.currentTarget.closest('th')!.offsetWidth;
        const width = resize(start, e.key === 'ArrowRight' ? step : -step);
        if (width !== start) commit(width, 'keyboard');
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        const handle = e.currentTarget;
        const table = handle.closest('table')!;
        handle.setPointerCapture(e.pointerId);
        const scroll = table.parentElement!.scrollLeft;
        const width = savedWidths[index] ?? handle.closest('th')!.getBoundingClientRect().width;
        // Use the same baseline as sync so releasing the pointer doesn't shift other columns.
        const sized = table.hasAttribute('data-sized');
        if (sized) layout(table);
        const natural = measure(table);
        if (sized) fill(table, natural, savedWidths);
        table.parentElement!.scrollLeft = scroll;
        drag.current = { table, pointerId: e.pointerId, x: e.clientX, width, natural, scroll };
        handle.dataset.dragging = '';
        handle.style.setProperty('--guide', table.offsetHeight + 'px');
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const width = resize(start.width, e.clientX - start.x);
        const next = [...savedWidths];
        next[index] = width;
        const displayed = fill(start.table, start.natural, next);
        e.currentTarget.setAttribute('aria-valuenow', String(Math.round(displayed[index]!)));
      }}
      onPointerUp={(e) => {
        const start = drag.current;
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const width = resize(start.width, e.clientX - start.x);
        if (width !== start.width) {
          drag.current = null;
          delete e.currentTarget.dataset.dragging;
          commit(width, 'drag');
        }
      }}
      onLostPointerCapture={(e) => {
        const start = drag.current;
        if (!start || start.pointerId !== e.pointerId) return;
        drag.current = null;
        delete e.currentTarget.dataset.dragging;
        sync(start.table, savedWidths);
        start.table.parentElement!.scrollLeft = start.scroll;
      }}
    />
  );
}

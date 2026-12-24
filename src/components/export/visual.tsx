import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { CSSProperties } from 'react';
import { domToBlob } from 'modern-screenshot';
import { dashboardCanvasScheme, dashboardCanvasStyle } from '#/domain/appearance';
import { resolveDateRange } from '#/domain/dates';
import { DASHBOARD_GRID } from '#/domain/layout';
import { dashboardControlWidgets, type DashboardWidget } from '#/domain/schema';
import { widgetLabel } from '#/domain/widget-label';
import {
  Widget,
  DashboardHeaderBar,
  hasDashboardHeader,
  contentSizedRows,
  hasAutoHeight,
} from '../dashboard-view';
import { readWidget, type Report } from './actions';
import { exportable, hasData, sizeError } from '#/domain/export-data';

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const gap = DASHBOARD_GRID.margin[0];

interface Band {
  top: number;
  bottom: number;
}
// A horizontal cut must miss every widget, including backgrounds behind other cards.
function sheets(items: Band[], height: number) {
  const groups: Band[] = [];
  for (const item of [...items].sort((a, b) => a.top - b.top)) {
    const last = groups.at(-1);
    if (last && item.top < last.bottom) last.bottom = Math.max(last.bottom, item.bottom);
    else groups.push({ ...item });
  }
  const pages: Band[] = [];
  for (const group of groups) {
    const page = pages.at(-1);
    if (page && group.bottom - page.top <= height) page.bottom = group.bottom;
    else pages.push({ ...group });
  }
  return pages.length ? pages : [{ top: 0, bottom: 0 }];
}

function description({ dashboard, controls }: Report) {
  const range = resolveDateRange(
    controls.dateRange ?? dashboard.defaultDateRange,
    dashboard.timezone,
  );
  const filters = dashboardControlWidgets(dashboard).flatMap((widget) => {
    const values = controls.values?.[widget.id];
    return values?.length ? [widgetLabel(widget) + ': ' + values.join(', ')] : [];
  });
  return [range.start + ' – ' + range.end, ...filters].join(' · ');
}

async function ready(container: HTMLElement) {
  await Promise.all(
    [...container.querySelectorAll('img')].map(async (image) => {
      if (!image.getClientRects().length) return;
      image.loading = 'eager';
      await image.decode();
      // Inline the authorized pixels once. A failed image must abort the whole download.
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      if (!canvas.width || canvas.width * canvas.height > 32_000_000) throw new Error(sizeError);
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      image.src = canvas.toDataURL();
      await image.decode();
    }),
  );
  await document.fonts.ready;
  // Recharts measures in ResizeObserver and commits the resized SVG on the next frame.
  await frame();
  await frame();
  for (const chart of container.querySelectorAll('[data-chart]')) {
    if (!chart.querySelector('svg.recharts-surface'))
      throw new Error('Chart not ready. Retry the export.');
  }
}

function capture(node: HTMLElement) {
  if (
    node.offsetWidth * node.offsetHeight > 6_000_000 ||
    Math.max(node.offsetHeight, node.offsetWidth) > 8000
  )
    throw new Error(sizeError);
  return domToBlob(node, {
    scale: 2,
    features: { restoreScrollPosition: true },
    filter: (node) => !(node instanceof HTMLImageElement && !node.getClientRects().length),
  });
}

export async function visual(report: Report, format: 'png' | 'pdf', single?: DashboardWidget) {
  const { dashboard, shareToken, controls } = report;
  const pages = dashboard.pages.filter((p) => (single ? p.widgets.includes(single) : !p.hidden));
  if (!pages.length) throw new Error('No published pages to export.');
  const host = document.createElement('div');
  host.inert = true;
  host.dataset.scheme = 'light';
  host.style.cssText = 'position:fixed;left:-20000px;top:0;background:white;pointer-events:none';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    const pdf = format === 'pdf' ? await (await import('pdf-lib')).PDFDocument.create() : undefined;
    const visible = new Map(
      [...document.querySelectorAll<HTMLElement>('[data-widget-id]')].map((el) => [
        el.dataset.widgetId,
        el,
      ]),
    );
    // A deferred table's skeleton cannot supply the exported viewport dimensions.
    for (const page of pages) {
      for (const widget of page.widgets) {
        if (hasData(widget) && !report.snapshots.has(widget.id)) visible.delete(widget.id);
      }
    }
    const gridWidth = document.querySelector<HTMLElement>('[data-report-grid]')?.clientWidth;
    const width = Math.max(
      1024,
      gridWidth ?? 1280,
      ((single && visible.get(single.id)?.offsetWidth) || 0) + 2 * gap,
    );
    host.style.width = width + 'px';
    let pixels = 0;
    for (const page of pages) {
      const widgets = single ? [single] : page.widgets.filter(exportable);
      // A stacked phone table can be taller than its stored desktop placement.
      const tracks = widgets.map((widget) =>
        widget.definition.type === 'table' && visible.has(widget.id)
          ? { ...widget, definition: { ...widget.definition, autoHeight: true } }
          : widget,
      );
      const cards: React.ReactNode[] = [];
      for (const widget of widgets) {
        const d = widget.definition;
        const result = hasData(widget) ? await readWidget(report, widget) : undefined;
        const source = visible.get(widget.id);
        const { x, y, width: span, height } = widget.layout;
        const table = d.type === 'table';
        const useViewport = source && (single || table);
        const card = (
          <Widget
            widget={widget}
            dashboardId={dashboard.id}
            theme={dashboard.theme}
            timezone={dashboard.timezone}
            shareToken={shareToken}
            controlState={controls}
            setControlState={() => {}}
            snapshot={result}
          />
        );
        const scaledTable = !single && table && source;
        cards.push(
          <div
            key={widget.id}
            className="min-w-0 [&>[data-slot=card]]:h-full [&_[data-chart]]:h-full"
            style={{
              gridColumn: single ? '1 / -1' : x + 1 + ' / span ' + span,
              gridRow: single ? '1' : y + 1 + ' / span ' + height,
              contain: hasAutoHeight(widget) && !useViewport ? 'none' : 'size',
              width: scaledTable ? '100%' : useViewport ? source.offsetWidth : undefined,
              height: single && source ? source.offsetHeight : undefined,
              aspectRatio: scaledTable
                ? source.offsetWidth + ' / ' + source.offsetHeight
                : undefined,
              alignSelf: scaledTable ? 'start' : undefined,
            }}
          >
            {scaledTable ? (
              <div
                data-export-viewport=""
                className="[&>[data-slot=card]]:h-full"
                style={{ width: source.offsetWidth, height: source.offsetHeight }}
              >
                {card}
              </div>
            ) : (
              card
            )}
          </div>,
        );
      }
      const theme = dashboard.theme;
      const branded = format === 'pdf' && hasDashboardHeader(theme?.header);
      flushSync(() =>
        root.render(
          <div key={page.id}>
            <div className="bg-white text-foreground">
              <div className="flex items-baseline justify-between gap-4 text-xl font-semibold wrap-anywhere">
                <span>{dashboard.name}</span>
                <span>{page.name}</span>
              </div>
              <div className="py-1 text-base wrap-anywhere">{description(report)}</div>
              {branded && <DashboardHeaderBar dashboard={dashboard} shareToken={shareToken} />}
            </div>
            <div
              data-scheme={dashboardCanvasScheme(theme)}
              className="grid grid-cols-12 bg-white"
              style={
                {
                  ...dashboardCanvasStyle(theme),
                  '--grid-row-height': DASHBOARD_GRID.rowHeight + 'px',
                  gap,
                  padding: gap,
                  gridAutoRows: 'minmax(var(--grid-row-height), auto)',
                  gridTemplateRows: single
                    ? (visible.get(single.id)?.offsetHeight ??
                        single.layout.height * (DASHBOARD_GRID.rowHeight + gap) - gap) + 'px'
                    : contentSizedRows(tracks),
                } as CSSProperties
              }
            >
              {cards}
            </div>
          </div>,
        ),
      );
      const header = host.firstElementChild!.firstElementChild as HTMLElement;
      const grid = header.nextElementSibling as HTMLElement;
      if (format === 'png') header.hidden = true;
      await ready(host);
      const items = Array.from(grid.children, (element, i) => {
        const slot = element as HTMLElement;
        const node = slot.querySelector<HTMLElement>('[data-export-viewport]') ?? slot;
        const source = visible.get(widgets[i]!.id);
        for (const scroll of node.querySelectorAll<HTMLElement>(
          '[data-slot=card-content],[data-slot=table-container]',
        )) {
          const original = source?.querySelector('[data-slot="' + scroll.dataset.slot + '"]');
          if (original) {
            // Removing the pager would clamp the scroll position at the bottom of long tables.
            if (
              scroll.dataset.slot === 'card-content' &&
              original.querySelector('[data-table-pager]')
            ) {
              scroll.style.paddingBottom =
                Math.max(0, original.scrollHeight - scroll.scrollHeight) + 'px';
            }
            scroll.scrollTo(original.scrollLeft, original.scrollTop);
          }
        }
        const top = slot.getBoundingClientRect().top - grid.getBoundingClientRect().top;
        return {
          node,
          top,
          bottom: top + slot.offsetHeight,
          width: slot.offsetWidth,
          height: slot.offsetHeight,
          left: slot.getBoundingClientRect().left - grid.getBoundingClientRect().left,
        };
      });
      if (!pdf) {
        const node = items[0]!.node;
        node.style.backgroundColor = getComputedStyle(grid).backgroundColor;
        return await capture(node);
      }
      const [w, h] = [841.89, 595.28];
      const margin = 18;
      const scale = (w - 2 * margin) / width;
      const headerHeight = header.offsetHeight * scale;
      const available = h - headerHeight - 3 * margin;
      if (available < 200) throw new Error(sizeError);
      const heading = await pdf.embedPng(await (await capture(header)).arrayBuffer());
      for (const band of sheets(items, available / scale - 2 * gap)) {
        if (pdf.getPageCount() >= 50) throw new Error(sizeError);
        const output = pdf.addPage([w, h]);
        output.drawImage(heading, {
          x: margin,
          y: h - margin - headerHeight,
          width: w - 2 * margin,
          height: headerHeight,
        });
        output.drawText(String(pdf.getPageCount()), { x: w - 32, y: 10, size: 9 });
        const factor = Math.min(
          single ? (w - 2 * margin) / (items[0]!.node.offsetWidth + 2 * gap) : scale,
          available / (band.bottom - band.top + 2 * gap),
        );
        const canvas = document.createElement('canvas');
        canvas.width = width * 2;
        canvas.height = Math.ceil((available / scale) * 2);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = getComputedStyle(grid).backgroundColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale((2 * factor) / scale, (2 * factor) / scale);
        for (const item of items) {
          if (item.top < band.top || item.top >= band.bottom) continue;
          pixels += item.node.offsetWidth * item.node.offsetHeight;
          if (pixels > 40_000_000) throw new Error(sizeError);
          const image = await createImageBitmap(await capture(item.node));
          ctx.drawImage(
            image,
            single
              ? ((canvas.width * scale) / (2 * factor) - item.node.offsetWidth) / 2
              : item.left,
            item.top - band.top + gap,
            item.width,
            item.height,
          );
          image.close();
        }
        const image = await pdf.embedPng(canvas.toDataURL());
        output.drawImage(image, {
          x: margin,
          y: 2 * margin,
          width: w - 2 * margin,
          height: available,
        });
      }
    }
    if (!pdf) throw new Error('No widget to copy.');
    return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
  } finally {
    root.unmount();
    host.remove();
  }
}

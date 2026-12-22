import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import write, { type Sheet, type FileContent } from 'write-excel-file/browser';
import { resolveDateRange } from '#/domain/dates';
import { imageAssetUrl } from '#/domain/image-assets';
import type { DashboardWidget } from '#/domain/schema';
import { widgetLabel } from '#/domain/widget-label';
import { RichText } from '../rich-text';
import { exportable, readWidget, type Report } from './actions';
import { collectPages, excelSheet, sheet } from './data';

function clean(value: string) {
  return value
    .replace(/[\p{Cc}\\/:?*[\]]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/^[ ']+|[ ']+$/gu, '');
}

function sheetName(page: string, title: string, used: Set<string>) {
  const prefix = (clean(page) || 'Page').slice(0, 14).replace(/[\uD800-\uDBFF]$/u, '');
  const base = prefix + ' - ' + (clean(title) || 'Widget');
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : ' (' + i + ')';
    const name =
      base
        .slice(0, 31 - suffix.length)
        .replace(/[\uD800-\uDBFF]$/u, '')
        .replace(/[ ']+$/u, '') + suffix;
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return name;
    }
  }
}

function textSheet(markdown: string) {
  // Use the viewer's Markdown rules and browser line breaks, including for unvisited pages.
  const host = document.createElement('div');
  host.inert = true;
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px';
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<RichText markdown={markdown} />));
    // innerText omits the markers painted by the browser.
    for (const list of host.querySelectorAll('ul, ol')) {
      const start = list instanceof HTMLOListElement ? list.start : undefined;
      Array.from(list.children).forEach((item, index) => {
        const target = item.querySelector(':scope > p:first-child') ?? item;
        target.prepend(start === undefined ? '• ' : start + index + '. ');
      });
    }
    const lines = host.innerText
      .split('\n')
      .flatMap((line) => line.match(/.{1,100}(?:\s|$)|.{1,100}/gu) ?? ['']);
    return {
      columns: [{ width: 110 }],
      data: lines.map((value) => [{ value, type: String, wrap: true }]),
    };
  } finally {
    root.unmount();
    host.remove();
  }
}

async function imageSheet({ dashboard, shareToken }: Report, assetId: string) {
  const image = new Image();
  image.src = imageAssetUrl(dashboard.id, assetId, { shareToken });
  await image.decode();
  // Convert WebP, AVIF and other browser formats to an offline Excel-compatible image.
  const scale = Math.min(1, 1200 / image.naturalWidth, 900 / image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const content = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  if (!content) throw new Error('Could not export image.');
  return {
    data: [[null]],
    images: [
      {
        content,
        contentType: 'image/png',
        width: canvas.width,
        height: canvas.height,
        dpi: 96,
        anchor: { row: 1, column: 1 },
      },
    ],
  };
}

export async function workbook(report: Report, single?: DashboardWidget) {
  const { dashboard, controls } = report;
  async function dataSheet(widget: DashboardWidget) {
    const result = await collectPages(widget.definition, (index) =>
      readWidget(report, widget, index),
    );
    return excelSheet(sheet(widget.definition, result));
  }
  if (single) return write([await dataSheet(single)]).toBlob();

  const sheets: Sheet<FileContent>[] = [];
  const used = new Set<string>();
  const range = resolveDateRange(
    controls.dateRange ?? dashboard.defaultDateRange,
    dashboard.timezone,
  );
  for (const page of dashboard.pages) {
    if (page.hidden) continue;
    for (const widget of page.widgets.filter(exportable)) {
      const d = widget.definition;
      const name = sheetName(page.name, widgetLabel(widget) || d.type, used);
      if (d.type === 'text') {
        sheets.push({ sheet: name, ...textSheet(d.content.document) });
      } else if (d.type === 'image') {
        sheets.push({ sheet: name, ...(await imageSheet(report, d.assetId!)) });
      } else {
        const table = await dataSheet(widget);
        table.data.unshift([{ value: range.start + ' – ' + range.end, type: String }]);
        sheets.push({ sheet: name, ...table });
      }
    }
  }
  if (!sheets.length) throw new Error('No widgets to export on published pages.');
  return write(sheets).toBlob();
}

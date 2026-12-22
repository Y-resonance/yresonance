import type { ExcelSheet } from '../excel/types';
import type { ApiRequest } from '#/api/contracts';
import { resolveDateRange } from '#/domain/dates';
import { detectImageFormat, imageAssetKey } from '#/domain/image-assets';
import { validViewerSort } from '#/domain/table-sort';
import { widgetLabel } from '#/domain/widget-label';
import type { DashboardDocument, DashboardWidget } from '#/domain/schema';
import { collectPages, exportable, hasData, sizeError } from '#/domain/export-data';
import { platform } from '#/platform/index.server';
import { authorizeDashboard } from './dashboard-access.server';
import { widgetById } from './dashboard-records.server';
import { referencedAsset } from './image-assets.server';
import {
  defaultControlState,
  queryDashboardWidget,
  validateControlState,
} from './widget-queries.server';
import { mergeControlState } from '#/domain/control-state';
import { ApiError } from './errors';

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

async function imageSheet(dashboard: DashboardDocument, assetId: string) {
  const asset = await referencedAsset(dashboard, assetId);
  const original = await platform.storage.get(imageAssetKey(asset.prefix, asset.id));
  if (!original) throw new ApiError(404, 'asset_not_found', 'Image not found.');
  const scale = Math.min(1, 1200 / asset.width, 900 / asset.height);
  const width = Math.max(1, Math.round(asset.width * scale));
  const height = Math.max(1, Math.round(asset.height * scale));
  const direct = scale === 1 && ['image/png', 'image/jpeg'].includes(asset.contentType);
  let content: ArrayBuffer;
  try {
    if (direct) content = await original.arrayBuffer();
    else {
      const converted = await platform.images.resize(original.body, width, 'image/png');
      if (!converted.ok) throw new Error('Image conversion failed');
      content = await converted.arrayBuffer();
    }
  } catch {
    throw new ApiError(
      422,
      'image_conversion_failed',
      'Could not convert a dashboard image for Excel. Try again or use a PNG or JPEG.',
    );
  }
  // The Images binding can return a different format than requested.
  const format = detectImageFormat(new Uint8Array(content, 0, Math.min(64, content.byteLength)));
  if (format !== 'png' && format !== 'jpeg')
    throw new ApiError(
      422,
      'image_conversion_failed',
      'The converted image is not supported by Excel.',
    );
  return { content, format, width, height } as const;
}

type ExcelRequest = Extract<ApiRequest, { action: 'exportExcel' }>;

export async function exportExcel(request: ExcelRequest, client?: AbortSignal) {
  const { dashboardId, shareToken, widgetId, updatedAt } = request;
  async function currentDashboard() {
    const { document } = await authorizeDashboard(dashboardId, 'viewer', shareToken);
    if (document.updatedAt !== updatedAt)
      throw new ApiError(409, 'dashboard_changed', 'Dashboard changed. Reload and try again.');
    if (widgetId) widgetById(document, widgetId);
    return document;
  }
  const dashboard = await currentDashboard();
  try {
    const deadline = AbortSignal.timeout(300_000);
    const signal = client ? AbortSignal.any([client, deadline]) : deadline;
    const run = platform.excelExporter ?? (await import('../excel/threads')).exportInWorker;
    const file = await run(dashboard.workspaceId, workbook(dashboard, request, signal), signal);
    signal.throwIfAborted();
    // A link or grant can be revoked while the export is running.
    await currentDashboard();
    return file;
  } catch (error) {
    if (error instanceof Error && error.message === sizeError)
      throw new ApiError(413, 'export_too_large', sizeError);
    throw error;
  }
}

async function* workbook(
  dashboard: DashboardDocument,
  request: ExcelRequest,
  signal: AbortSignal,
): AsyncGenerator<ExcelSheet> {
  // Keep the header and every query on the same day across local midnight.
  const asOf = new Date();
  const controls = validateControlState(
    dashboard,
    mergeControlState(defaultControlState(dashboard), request.controlState),
  );
  async function dataSheet(widget: DashboardWidget) {
    const sort = validViewerSort(widget.definition, request.sorts?.[widget.id]);
    const result = await collectPages(widget.definition, (index) => {
      signal.throwIfAborted();
      return queryDashboardWidget(
        dashboard,
        widget.id,
        controls,
        index,
        false,
        request.drillPaths?.[widget.id],
        sort,
        asOf,
      );
    });
    return { kind: 'data', definition: widget.definition, result } as const;
  }
  if (request.widgetId) {
    const single = widgetById(dashboard, request.widgetId);
    if (!hasData(single)) throw new ApiError(400, 'invalid_widget', 'Choose a data widget.');
    yield { name: 'Sheet1', ...(await dataSheet(single)) };
    return;
  }

  let remainingImageBytes = 20_000_000;
  const used = new Set<string>();
  const range = resolveDateRange(
    controls.dateRange ?? dashboard.defaultDateRange,
    dashboard.timezone,
    asOf,
  );
  for (const page of dashboard.pages) {
    if (page.hidden) continue;
    for (const widget of page.widgets.filter(exportable)) {
      const d = widget.definition;
      const name = sheetName(page.name, widgetLabel(widget) || d.type, used);
      signal.throwIfAborted();
      if (d.type === 'text') {
        yield { name, kind: 'text', markdown: d.content.document };
      } else if (d.type === 'image') {
        const image = await imageSheet(dashboard, d.assetId!);
        remainingImageBytes -= image.content.byteLength;
        if (remainingImageBytes < 0)
          throw new ApiError(
            413,
            'export_too_large',
            'Export too large. Reduce the size of dashboard images.',
          );
        yield { name, kind: 'image', ...image };
      } else {
        yield { name, ...(await dataSheet(widget)), range: range.start + ' – ' + range.end };
      }
    }
  }
  if (!used.size)
    throw new ApiError(400, 'empty_dashboard', 'No widgets to export on published pages.');
}

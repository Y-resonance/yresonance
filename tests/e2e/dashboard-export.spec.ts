import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

test('shared exports keep the visible table page and read every authorized file page', async ({
  page,
  context,
}) => {
  test.slow();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await mockYresonanceApi(page);
  const first = state.dashboard.pages[0]!;
  const table = first.widgets.find((w) => w.id === 'w_campaigns')!;
  if (table.definition.type !== 'table') throw new Error('Missing table');
  table.definition.resultLimit = { mode: 'pagination', amount: 50 };
  state.dashboard.pages.push(
    {
      ...first,
      id: 'second',
      name: 'Details',
      widgets: [{ ...first.widgets[2]!, id: 'unvisited' }],
    },
    { ...first, id: 'draft', hidden: true, widgets: [{ ...table, id: 'private' }] },
  );
  const requests: number[] = [];
  let changeDuringExport = false;
  await page.route('**/api/yresonance', async (route) => {
    const req = route.request().postDataJSON();
    if (req.action !== 'queryWidget') return route.fallback();
    expect(req.shareToken).toBe('token_demo');
    expect(req.widgetId).not.toBe('private');
    if (req.widgetId !== table.id) return route.fallback();
    requests.push(req.page);
    if (changeDuringExport && req.page === 1)
      state.dashboard.updatedAt = '2026-09-10T00:00:00.000Z';
    const start = req.page * 50;
    await route.fulfill({
      json: {
        ok: true,
        data: {
          columns: [
            { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
            { key: 'metric_1', label: 'Revenue', kind: 'metric', dataType: 'currency' },
          ],
          rows: Array.from({ length: Math.min(50, 125 - start) }, (_, i) => ({
            dimension_1: 'Row ' + (start + i + 1),
            metric_1: start + i + 1.25,
            secret: 'never export',
          })),
          hasMore: start + 50 < 125,
        },
      },
    });
  });
  await page.goto('/share/token_demo');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Row 51', { exact: true })).toBeVisible();
  const open = () => page.getByRole('button', { name: 'Campaigns actions' }).click();
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true });
  await open();
  await item('Copy data').click();
  await expect(page.getByText('Copied to clipboard.')).toBeVisible();
  const rows = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
  expect(rows).toHaveLength(51);
  expect(rows[0]).toBe('Campaign\tRevenue');
  expect(rows[1]).toBe('Row 51\t51.25');
  expect(rows.at(-1)).toBe('Row 100\t100.25');
  for (const format of ['CSV (decimal point)', 'CSV (decimal comma)', 'Excel']) {
    await open();
    await item('Export').click();
    const download = page.waitForEvent('download');
    await item(format).click();
    const file = await download;
    expect(requests.slice(-3)).toEqual([0, 1, 2]);
    if (format !== 'Excel') {
      expect(file.suggestedFilename()).toMatch(/\.csv$/);
      const csv = await readFile(await file.path(), 'utf8');
      expect(csv.split('\r\n')).toHaveLength(126);
      expect(csv.split('\r\n').at(-1)).toBe(
        format === 'CSV (decimal comma)' ? '"Row 125";125,25' : '"Row 125",125.25',
      );
      expect(csv).not.toContain('never export');
    }
  }
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  const pdf = await PDFDocument.load(await readFile(await (await download).path()));
  expect(pdf.getPageCount()).toBe(2);
  expect(pdf.getPage(0).getWidth()).toBeCloseTo(841.89);
  await expect(page.getByText('Row 51', { exact: true })).toBeVisible();

  changeDuringExport = true;
  await open();
  await item('Export').click();
  await item('CSV (decimal point)').click();
  await expect(page.getByText('Dashboard changed. Reload and try again.')).toBeVisible();
});

test('editor preview exports unvisited tables with valid URL sorts only', async ({ page }) => {
  const { dashboard } = await mockYresonanceApi(page, { role: 'editor' });
  const first = dashboard.pages[0]!;
  const table = first.widgets.find((widget) => widget.definition.type === 'table')!;
  dashboard.pages.push({
    ...first,
    id: 'details',
    name: 'Details',
    widgets: [
      { ...table, id: 'sorted' },
      { ...table, id: 'stale', layout: { ...table.layout, y: 8 } },
    ],
  });
  const sorts: Record<string, unknown> = {};
  page.on('request', (request) => {
    if (!request.url().endsWith('/api/yresonance')) return;
    const body = request.postDataJSON();
    if (body.action === 'queryWidget') sorts[body.widgetId] = body.sort;
  });
  await page.goto(
    '/dashboards/dash_demo?preview=viewer&sort=sorted:metric_1:desc,stale:metric_9:asc',
  );
  await expect(page.getByText('Spring sale')).toBeVisible();
  expect(sorts).not.toHaveProperty('sorted');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  await download;
  expect(sorts.sorted).toEqual({ target: { kind: 'metric', index: 0 }, direction: 'desc' });
  expect(sorts).toHaveProperty('stale', undefined);
});

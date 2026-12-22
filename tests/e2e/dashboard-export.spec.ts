import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

test('shared exports keep the visible table page and read every authorized file page', async ({
  page,
  context,
  isMobile,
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
  const select = (name: string) => {
    const item = page.getByRole('menuitem', { name, exact: true });
    return isMobile ? item.tap() : item.click();
  };
  await open();
  await select('Copy data');
  await expect(page.getByText('Copied to clipboard.')).toBeVisible();
  const rows = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/);
  expect(rows).toHaveLength(51);
  expect(rows[0]).toBe('Campaign\tRevenue');
  expect(rows[1]).toBe('Row 51\t51.25');
  expect(rows.at(-1)).toBe('Row 100\t100.25');
  for (const format of ['CSV (123,456.789)', 'CSV (123.456,789)', 'Excel']) {
    await open();
    await select('Export');
    const download = page.waitForEvent('download');
    await select(format);
    const file = await download;
    expect(requests.slice(-3)).toEqual([0, 1, 2]);
    if (format !== 'Excel') {
      expect(file.suggestedFilename()).toMatch(/\.csv$/);
      const csv = await readFile(await file.path(), 'utf8');
      expect(csv.split('\r\n')).toHaveLength(126);
      expect(csv.split('\r\n').at(-1)).toBe(
        format === 'CSV (123.456,789)' ? '"Row 125";125,25' : '"Row 125",125.25',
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

  const excel = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export to Excel' }).click();
  const file = await excel;
  expect(file.suggestedFilename()).toBe('Client weekly.xlsx');
  expect(requests.slice(-3)).toEqual([0, 1, 2]);
  const files = unzipSync(await readFile(await file.path()));
  const workbook = strFromU8(files['xl/workbook.xml']!);
  expect([...workbook.matchAll(/<sheet .*?name="([^"]+)"/g)].map((match) => match[1])).toEqual([
    'Overview - Media spend',
    'Overview - Campaigns',
    'Details - Media spend',
  ]);
  const strings = strFromU8(files['xl/sharedStrings.xml']!);
  expect(strings).toContain('2026-08-01 – 2026-08-31');
  expect(strings).toContain('Row 125');
  expect(strings).not.toContain('never export');
  expect(strFromU8(files['xl/worksheets/sheet2.xml']!)).toContain('<v>125.25</v>');
  await expect(page.getByText('Row 51', { exact: true })).toBeVisible();

  changeDuringExport = true;
  await open();
  await select('Export');
  await select('CSV (123,456.789)');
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

test('Excel embeds unvisited notes and images for offline use', async ({ page }) => {
  const { dashboard } = await mockYresonanceApi(page);
  const first = dashboard.pages[0]!;
  const layout = first.widgets[0]!.layout;
  dashboard.pages.push({
    ...first,
    id: 'notes',
    name: 'Notes/Context',
    widgets: [
      {
        id: 'intro',
        definitionHash: 'hash_intro',
        layout,
        definition: {
          type: 'text',
          content: { schemaVersion: 'markdown-v1', document: '## Results\n**Sales** rose.' },
        },
      },
      {
        id: 'logo',
        definitionHash: 'hash_logo',
        layout: { ...layout, y: 3 },
        definition: { type: 'image', fit: 'contain', assetId: 'logo', alt: 'Results' },
      },
      {
        id: 'end',
        definitionHash: 'hash_end',
        layout: { ...layout, y: 6 },
        definition: {
          type: 'text',
          content: {
            schemaVersion: 'markdown-v1',
            document: '- Final notes\n\n3. Review\n4. Publish',
          },
        },
      },
    ],
  });
  await page.route('**/assets/logo?share=token_demo', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  );
  await page.goto('/share/token_demo');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export to Excel' }).click();
  const files = unzipSync(await readFile(await (await download).path()));
  expect(strFromU8(files['xl/workbook.xml']!)).toContain('Notes Context - Text (2)');
  const notes = strFromU8(files['xl/sharedStrings.xml']!);
  expect(notes).toContain('Sales rose.');
  expect(notes).toContain('• Final notes');
  expect(notes).toContain('3. Review');
  expect(notes).toContain('4. Publish');
  expect(strFromU8(files['xl/drawings/_rels/drawing4.xml.rels']!)).toContain(
    '../media/sheet4-image1.png',
  );
  expect(files['xl/media/sheet4-image1.png']!.length).toBeGreaterThan(0);
});

test('WebMCP exports published sheets or only the requested widget', async ({ page }) => {
  type Tool = {
    name: string;
    execute: (args: { format: string; widgetId?: string }) => Promise<unknown>;
  };
  await page.addInitScript(() => {
    Object.defineProperty(document, 'modelContext', {
      value: {
        registerTool: async (tool: Tool) => {
          if (tool.name === 'exportDashboard') Object.assign(window, { exportTool: tool });
        },
      },
    });
  });
  const { dashboard } = await mockYresonanceApi(page, { role: 'editor' });
  const first = dashboard.pages[0]!;
  dashboard.pages.push({
    ...first,
    id: 'draft',
    hidden: true,
    widgets: [{ ...first.widgets[2]!, id: 'hidden' }],
  });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('button', { name: 'Export to Excel' })).toBeEnabled();
  for (const widgetId of [undefined, 'w_campaigns']) {
    const download = page.waitForEvent('download');
    await page.evaluate(
      (id) =>
        (window as unknown as Window & { exportTool: Tool }).exportTool.execute({
          format: 'xlsx',
          widgetId: id,
        }),
      widgetId,
    );
    const files = unzipSync(await readFile(await (await download).path()));
    expect(strFromU8(files['xl/workbook.xml']!).match(/<sheet /g)).toHaveLength(widgetId ? 1 : 2);
    expect(strFromU8(files['xl/sharedStrings.xml']!)).toContain('Spring sale');
  }
});

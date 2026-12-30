import { queryResultColumns } from '#/domain/query-result';
import { test } from './support/ui-test';
import { expect, type Page } from '@playwright/test';
import { dataSourceId, mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test('table metric formatting opens per metric and keeps the list compact', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Add metric' }).click();
  await page.getByRole('option', { name: 'Impressions' }).click();
  const metrics = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
    return widget?.definition.type === 'table' ? widget.definition.metrics : [];
  };
  await expect.poll(() => metrics().length).toBe(2);

  // No editor is open until a metric's formatting is toggled.
  await expect(settings.getByRole('button', { name: 'Add rule' })).toHaveCount(0);
  const second = settings.getByRole('button', { name: 'Customize metric 2' });
  await second.click();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await settings.getByRole('button', { name: 'Add rule' }).click();
  await expect
    .poll(() => metrics()[1]?.conditionalFormat)
    .toEqual([{ comparator: 'gte', value: 0, color: 'positive' }]);

  // Opening another metric closes the first, so only one editor shows at a time.
  await settings.getByRole('button', { name: 'Customize metric 1' }).click();
  await expect(second).toHaveAttribute('aria-expanded', 'false');
  await expect(settings.getByLabel('Rule 1 comparator')).toHaveCount(0);
  await settings.getByRole('button', { name: 'Heatmap' }).click();
  await expect
    .poll(() => metrics()[0]?.colorScale)
    .toEqual({ style: 'heatmap', color: 'positive' });
});

test('a chart renames its columns, keeps the names across field swaps and resets them', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  const table = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
    if (widget?.definition.type !== 'table') throw new Error('The demo table is missing.');
    return widget.definition;
  };

  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Customize dimension 1' }).click();
  const dimensionName = settings.getByLabel('Name for dimension 1');
  await expect(dimensionName).toHaveAttribute('placeholder', 'Campaign');
  await dimensionName.fill('Kampagne');
  await dimensionName.press('Enter');
  await expect
    .poll(() => table().dimensions[0])
    .toEqual({
      fieldId: 'f_campaign',
      userDefinedName: 'Kampagne',
    });
  await expect(settings.getByRole('img', { name: 'renamed from Campaign' })).toBeVisible();

  await settings.getByRole('button', { name: 'Customize metric 1' }).click();
  const metricName = settings.getByLabel('Name for metric 1');
  await metricName.fill('Ad spend');
  await metricName.press('Enter');
  await expect.poll(() => table().metrics[0]?.userDefinedName).toBe('Ad spend');

  // A new field changes what the column holds, not what the chart calls it.
  await settings.getByRole('button', { name: /^Kampagne/ }).click();
  await page.getByRole('option', { name: 'ABC Platform' }).click();
  await expect
    .poll(() => table().dimensions[0])
    .toEqual({
      fieldId: 'f_platform',
      userDefinedName: 'Kampagne',
    });
  await settings.getByRole('button', { name: /^Ad spend/ }).click();
  await page.getByRole('option', { name: '123 Impressions' }).click();
  await expect
    .poll(() => table().metrics[0])
    .toMatchObject({
      source: { kind: 'field', fieldId: 'f_impressions' },
      userDefinedName: 'Ad spend',
    });
  await expect(settings.getByRole('img', { name: 'renamed from Impressions' })).toBeVisible();

  // A name that matches the field's own name still belongs to the column.
  await metricName.fill('Impressions');
  await metricName.press('Enter');
  await expect.poll(() => table().metrics[0]?.userDefinedName).toBe('Impressions');
  await expect(settings.getByRole('img', { name: 'renamed from Impressions' })).toHaveCount(0);
  await settings.getByRole('button', { name: /^Impressions/ }).click();
  await page.getByRole('option', { name: '123 Media cost' }).click();
  await expect
    .poll(() => table().metrics[0])
    .toMatchObject({
      source: { kind: 'field', fieldId: 'f_spend' },
      userDefinedName: 'Impressions',
    });

  // Clearing the name brings the field's own name back. The panel stayed open across the swaps.
  await expect(metricName).toHaveAttribute('placeholder', 'Media cost');
  await metricName.fill('');
  await metricName.press('Enter');
  await expect.poll(() => table().metrics[0]?.userDefinedName).toBeUndefined();
  await expect(settings.getByRole('img', { name: 'renamed from Media cost' })).toHaveCount(0);

  // Scorecards name their value in the title, so their metric has no name to edit.
  await page.getByRole('button', { name: 'Close widget settings' }).click();
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();
  await settings.getByRole('button', { name: 'Customize metric 1' }).click();
  await expect(settings.getByLabel('Name for metric 1')).toHaveCount(0);
  const format = settings.getByLabel('Format for metric 1');
  const scorecardMetric = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_spend');
    return widget?.definition.type === 'scorecard' ? widget.definition.metric : undefined;
  };
  await format.click();
  await page.getByRole('option', { name: /^Percent/ }).click();
  await expect.poll(scorecardMetric).toMatchObject({ dataType: 'percent', overrideDataType: true });
  await format.click();
  await page.getByRole('option', { name: /^Auto/ }).click();
  await expect
    .poll(scorecardMetric)
    .toMatchObject({ dataType: 'currency', overrideDataType: false });
});

test('a compact report table keeps its decimals and fits its width and content', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  const table = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
    if (widget?.definition.type !== 'table') throw new Error('The demo table is missing.');
    return widget.definition;
  };

  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Customize metric 1' }).click();
  const decimals = settings.getByLabel('Decimals for metric 1');
  await decimals.fill('2');
  await decimals.press('Enter');
  await settings.getByLabel('Keep trailing zeros for metric 1').click();
  await expect
    .poll(() => table().metrics[0]?.displayFormat)
    .toEqual({ radix: 2, fixedDecimals: true });

  await settings.getByLabel('Table style: density').click();
  await page.getByRole('option', { name: 'Compact', exact: true }).click();
  await expect.poll(() => table().tableStyle).toEqual({ density: 'compact' });
  await settings.getByLabel('Table style: columns').click();
  await page.getByRole('option', { name: 'Fit to width', exact: true }).click();
  await expect.poll(() => table().tableStyle).toEqual({ density: 'compact', columnSizing: 'fit' });
  const rendered = page.locator('[data-widget-id="w_campaigns"] table');
  await expect(rendered).toBeVisible();
  const handles = rendered.getByRole('separator');
  const name = handles.first();
  const widths = () =>
    rendered
      .getByRole('columnheader')
      .evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().width));
  const [before, sibling] = await widths();
  await name.hover();
  const box = (await name.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, { steps: 5 });
  const [during, other] = await widths();
  expect(during).toBeCloseTo(before! + 90, 0);
  expect(other).toBeCloseTo(sibling!, 0);
  expect(table().dimensions[0]?.resizedWidth).toBeUndefined();
  await page.mouse.up();
  await expect.poll(() => table().dimensions[0]?.resizedWidth).toBe(Math.round(during!));
  expect((await widths())[1]).toBeCloseTo(sibling!, 0);
  expect(
    await rendered.evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth),
  ).toBeGreaterThan(85);
  // A cancelled drag must size untouched columns for the current container.
  await name.hover();
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 8);
  await rendered.evaluate((t) => {
    t.parentElement!.style.width = '500px';
  });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await widths())[1]).toBeGreaterThan(sibling!);
  expect((await widths())[0]).toBeCloseTo(during!, 0);
  await rendered.evaluate((t) => {
    t.parentElement!.style.width = '';
  });
  await expect.poll(async () => (await widths())[1]).toBeCloseTo(sibling!, 0);
  await name.dblclick();
  await expect.poll(() => table().dimensions[0]?.resizedWidth).toBeLessThan(before!);
  const [fitted, expanded] = await widths();
  expect(expanded).toBeGreaterThan(sibling!);
  expect(fitted! + expanded!).toBeCloseTo(before! + sibling!, 0);
  await handles.last().press('Shift+ArrowLeft');
  await expect.poll(() => table().metrics[0]?.resizedWidth).toBe(Math.round(expanded!) - 10);

  await settings.getByRole('switch', { name: 'Fit height to content' }).click();
  await expect.poll(() => table().autoHeight).toBe(true);
});

test('fitted tables shrink names before scrolling for formatted metrics', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  await page.setViewportSize({ width: 1175, height: 800 });
  const metrics = ['Impressions', 'Clicks', 'CTR', 'CPC', 'Reach', 'VTR', 'Views', 'Completed'];
  state.dashboard.pages[0].widgets = [
    {
      id: 'w_narrow',
      definitionHash: 'hash_narrow',
      layout: { x: 0, y: 0, width: 12, height: 6 },
      definition: {
        type: 'table',
        title: 'Video performance',
        comparison: { mode: 'previousPeriod' },
        dataSourceId,
        dateRangeFieldId: 'f_date',
        dimensions: [{ fieldId: 'f_campaign' }, { fieldId: 'f_platform' }, { fieldId: 'f_date' }],
        metrics: metrics.map((name) => ({
          source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
          userDefinedName: name,
          dataType: 'number',
          colorScale: { style: 'bar', color: 'positive' },
        })),
        resultLimit: { mode: 'top', amount: 10 },
        tableStyle: {
          columnSizing: 'fit',
          dimensionColumnWidth: 100,
          density: 'compact',
          textSize: '2xs',
        },
      },
    },
  ];
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON().action !== 'queryWidget') return route.fallback();
    const columns = [
      { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
      { key: 'dimension_2', label: 'Platform', kind: 'dimension', dataType: 'text' },
      { key: 'dimension_3', label: 'Placement', kind: 'dimension', dataType: 'text' },
      ...metrics.map((label, index) => ({
        key: `metric_${index + 1}`,
        label,
        kind: 'metric',
        dataType: 'number',
        colorScale: { style: 'bar', color: 'positive' },
        bounds: { min: 56, max: 1234 },
      })),
    ];
    const rows = [12345678, 56].map((amount) =>
      Object.fromEntries(
        columns.map((column) => [
          column.key,
          column.kind === 'metric'
            ? column.label === 'CTR' || column.label === 'VTR'
              ? 12
              : amount
            : 'Spring sale video',
        ]),
      ),
    );
    await route.fulfill({
      json: {
        ok: true,
        data: {
          rows,
          columns,
          comparisonRows: [{ ...rows[1], metric_3: 12345678 }],
          hasMore: false,
        },
      },
    });
  });
  await page.goto('/dashboards/dash_demo');
  const table = page.getByRole('table');
  await expect(table.getByText('Spring sale video').first()).toBeVisible();

  await page.evaluate(() => document.fonts.ready);
  const heading = table.getByRole('columnheader', { name: 'Impressions' });
  expect(await heading.evaluate((th) => th.getBoundingClientRect().height)).toBeLessThanOrEqual(24);
  const overflow = () =>
    table.evaluate(
      (element) => element.parentElement!.scrollWidth - element.parentElement!.clientWidth,
    );
  expect(await overflow()).toBe(0);
  await page.setViewportSize({ width: 480, height: 800 });
  await expect.poll(overflow).toBeGreaterThan(0);
  const previous = table.getByRole('row').last();
  await expect(previous).toContainText('12,345,678');
  const current = table.getByRole('row').nth(1);
  const positions = (row: typeof current) =>
    row
      .getByRole('cell')
      .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().x));
  expect(await positions(previous)).toEqual(await positions(current));

  // Bar colour scales sit behind their values, so they need no width and stay inside their cells.
  const cells = await table.locator('td:has([data-slot="color-scale-bar"])').evaluateAll((tds) =>
    tds.map((td) => {
      const cell = td.getBoundingClientRect();
      const bar = td.querySelector('[data-slot="color-scale-bar"]')!.getBoundingClientRect();
      return {
        value: [...td.querySelectorAll('div')].every((div) => div.scrollWidth <= div.clientWidth),
        inside: bar.left >= cell.left && bar.right <= cell.right,
      };
    }),
  );
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) expect(cell).toEqual({ value: true, inside: true });
});

test('restoring Auto joins the combo axis whose source now shows percentages', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns')!;
  const rate = { kind: 'field', fieldId: 'calc_vtr', aggregation: 'average' } as const;
  widget.definition = {
    type: 'combo',
    title: 'Rates',
    dataSourceId,
    dateRangeFieldId: 'f_date',
    dimension: { fieldId: 'f_campaign' },
    metrics: [
      { source: rate, dataType: 'currency', mark: 'line', axis: 'left' },
      {
        source: { kind: 'field', fieldId: 'f_impressions', aggregation: 'sum' },
        dataType: 'number',
        mark: 'bar',
        axis: 'right',
      },
      { source: rate, dataType: 'number', overrideDataType: true, mark: 'line', axis: 'right' },
    ],
  };
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Rates' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Customize metric 3' }).click();
  await settings.getByLabel('Format for metric 3').click();
  await page.getByRole('option', { name: /^Auto/ }).click();
  await expect(settings.getByLabel('Axis for metric 3')).toContainText('Left axis');
});

for (const action of ['rename', 'add']) {
  test(`combo axes follow an inherited format change on ${action}`, async ({ page }) => {
    const state = await mockYresonanceApi(page, { role: 'editor' });
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns')!;
    const rate = { kind: 'field', fieldId: 'calc_vtr', aggregation: 'average' } as const;
    widget.definition = {
      type: 'combo',
      title: 'Rates',
      dataSourceId,
      dateRangeFieldId: 'f_date',
      dimension: { fieldId: 'f_campaign' },
      metrics: [
        { source: rate, dataType: 'number', mark: 'line', axis: 'right' },
        {
          source: { kind: 'field', fieldId: 'f_impressions', aggregation: 'sum' },
          dataType: 'number',
          mark: 'bar',
          axis: 'right',
        },
        { source: rate, dataType: 'percent', mark: 'line', axis: 'left' },
      ],
    };
    await page.goto('/dashboards/dash_demo');
    await page.getByRole('button', { name: 'Edit Rates' }).click();
    const settings = page.getByRole('complementary');
    if (action === 'rename') {
      await settings.getByRole('button', { name: 'Customize metric 1' }).click();
      const name = settings.getByLabel('Name for metric 1');
      await name.fill('Rate');
      await name.press('Enter');
    } else {
      await settings.getByRole('button', { name: 'Add metric' }).click();
      await page.getByRole('option', { name: 'Impressions' }).click();
      await expect(settings.getByLabel('Axis for metric 4')).toContainText('Right axis');
    }
    await expect(settings.getByLabel('Axis for metric 1')).toContainText('Left axis');
    await expect(settings.getByLabel('Axis for metric 2')).toContainText('Right axis');
  });
}

test('reordering fields keeps the saved sort on the same metric', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const saved = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
    if (widget?.definition.type !== 'table') throw new Error('The demo table is missing.');
    return widget.definition;
  };
  const table = saved();
  table.dimensions.push({ fieldId: 'f_platform' });
  table.metrics.push({
    source: { kind: 'field', fieldId: 'f_impressions', aggregation: 'sum' },
    dataType: 'number',
  });
  table.sort = [{ target: { kind: 'metric', index: 0 }, direction: 'desc' }];
  table.metrics[0]!.colorScale = { style: 'heatmap', color: 'positive' };

  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  const field = (name: string) => settings.getByRole('button', { name, exact: true });
  const sum = settings.getByRole('combobox', { name: 'Aggregation for metric 2' });
  await sum.click();
  await expect(page.getByRole('option', { name: 'SUM', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await field('Impressions').click();
  await expect(page.getByRole('option', { name: '123 Impressions' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Release on the insertion line just above the first row.
  await sum.hover();
  const target = (await field('Media cost').boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(target.x + 8, target.y - 3);
  const preview = page.locator('[inert] [data-field-pill]');
  await expect(preview).toContainText('Impressions');
  await page.mouse.up();
  await expect.poll(saved).toMatchObject({
    metrics: [table.metrics[1], table.metrics[0]],
    sort: [{ target: { kind: 'metric', index: 1 }, direction: 'desc' }],
  });
  await field('Campaign').hover();
  await page.mouse.down();
  await field('Platform').hover();
  await expect(preview).toContainText('Campaign');
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect
    .poll(saved)
    .toMatchObject({ dimensions: [{ fieldId: 'f_platform' }, { fieldId: 'f_campaign' }] });

  // Dropping outside the metric list cancels the gesture.
  await field('Media cost').dragTo(field('Platform'));
  await field('Campaign').press('Alt+ArrowUp');
  await expect
    .poll(saved)
    .toMatchObject({ dimensions: table.dimensions, metrics: [table.metrics[1], table.metrics[0]] });
  await page.reload();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  await expect(
    settings.getByRole('button', { name: /^(Impressions|Media cost)$/ }).first(),
  ).toHaveText('Impressions');
});

test('removing a dimension during a drag cancels the move', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
  if (widget?.definition.type !== 'table') throw new Error('The demo table is missing.');
  widget.definition.dimensions.unshift({ fieldId: 'f_date' });
  widget.definition.dimensions.push({ fieldId: 'f_platform' });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  const first = settings.getByRole('button', { name: 'Campaign', exact: true });
  await first.hover();
  await page.mouse.down();
  await settings.getByRole('button', { name: 'Remove dimension 1' }).press('Enter');
  await expect(settings.getByRole('button', { name: 'Remove dimension 3' })).toHaveCount(0);
  await first.hover();
  await page.mouse.up();
  await expect(settings.getByRole('button', { name: /^(Campaign|Platform)$/ }).first()).toHaveText(
    'Campaign',
  );
});

test('resizing one pivot KPI follows its value after the groups reorder', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns')!;
  if (widget.definition.type !== 'table') throw new Error('Missing table');
  widget.definition.pivotDimension = { fieldId: 'f_platform' };
  const rows = ['FB', 'IG'].map((platform, i) => ({
    dimension_1: 'Spring',
    dimension_2: platform,
    metric_1: i + 1,
  }));
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action !== 'queryWidget' || request.widgetId !== 'w_campaigns')
      return route.fallback();
    await route.fulfill({
      json: {
        ok: true,
        data: {
          rows,
          hasMore: false,
          columns: [
            { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
            { key: 'dimension_2', label: 'Platform', kind: 'dimension', dataType: 'text' },
            { key: 'metric_1', label: 'Spend', kind: 'metric', dataType: 'currency' },
          ],
        },
      },
    });
  });
  await page.goto('/dashboards/dash_demo');
  const table = page.locator('[data-widget-id="w_campaigns"] table');
  const fb = table.getByRole('separator', { name: 'Resize FB Spend' });
  const ig = table.getByRole('separator', { name: 'Resize IG Spend' });
  const width = async (handle: typeof fb) => handle.evaluate((el) => el.closest('th')!.offsetWidth);
  const original = await width(fb);
  const other = await width(ig);
  await fb.press('Shift+ArrowRight');
  await expect.poll(() => width(fb)).toBe(original + 10);
  expect(await width(ig)).toBe(other);
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  rows.reverse();
  await page.reload();
  await expect(table.getByRole('columnheader').nth(1)).toHaveText('IG');
  expect(await width(fb)).toBe(original + 10);
  // The browser can round the automatic width differently after swapping positions.
  expect(Math.abs((await width(ig)) - other)).toBeLessThanOrEqual(1);
});

async function mockDateTable(page: Page) {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const table = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
    if (widget?.definition.type !== 'table') throw new Error('Missing demo table');
    return widget.definition;
  };
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action !== 'queryWidget' || request.widgetId !== 'w_campaigns')
      return route.fallback();
    await route.fulfill({
      json: {
        ok: true,
        data: {
          rows: table().pivotDimension
            ? [{ dimension_1: 'Spring', dimension_2: '2026-03-01', metric_1: 100 }]
            : [
                { dimension_1: '2026-03-27', metric_1: 1234.5 },
                { dimension_1: '2026-03-28', metric_1: 987.25 },
              ],
          columns: queryResultColumns(table(), {
            fields: [
              { id: 'f_campaign', label: 'Campaign', semanticType: 'text' },
              { id: 'f_date', label: 'Date start', semanticType: 'date' },
              { id: 'f_spend', label: 'Media cost', semanticType: 'currency' },
            ],
            calculatedFields: [],
            libraryMetrics: [],
          }),
          hasMore: false,
        },
      },
    });
  });
  return table;
}

test('date format changes table labels independently of grouping', async ({ page }) => {
  const table = await mockDateTable(page);
  table().dimensions = [{ fieldId: 'f_date', dateGranularity: 'day' }];
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Customize dimension 1' }).click();
  await expect(settings.getByLabel('Date granularity')).toContainText('Day');
  await expect(page.getByText('2026-03-27', { exact: true }).first()).toBeVisible();
  const format = settings.getByLabel('Date format');
  await format.click();
  await page.getByRole('option', { name: 'DD.MM.YYYY' }).click();
  await expect(page.getByText('27.03.2026', { exact: true }).first()).toBeVisible();
  await expect(settings.getByLabel('Date granularity')).toContainText('Day');
  await page.reload();
  await expect(page.getByText('27.03.2026', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  await settings.getByRole('button', { name: 'Customize dimension 1' }).click();
  await format.click();
  await page.getByRole('option', { name: 'Automatic' }).click();
  await expect(page.getByText('2026-03-27', { exact: true }).first()).toBeVisible();
});

test('editors can reset a date format on an existing pivot', async ({ page }) => {
  const table = await mockDateTable(page);
  table().pivotDimension = { fieldId: 'f_date', dateFormat: 'MMM YYYY' };
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Customize pivot columns' }).click();
  const format = settings.getByLabel('Date format');
  await expect(format).toContainText('MMM YYYY');
  await format.click();
  await page.getByRole('option', { name: 'Automatic' }).click();
  await expect.poll(() => table().pivotDimension).toEqual({ fieldId: 'f_date' });
  await expect(page.getByRole('columnheader', { name: '2026-03-01' }).first()).toBeVisible();
});

test('editing table columns keeps only sorts on surviving fields', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const saved = () => {
    const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
    if (widget?.definition.type !== 'table') throw new Error('The demo table is missing.');
    return widget.definition;
  };
  const table = saved();
  table.dimensions.push({ fieldId: 'f_date' });
  table.metrics.push({
    source: { kind: 'field', fieldId: 'f_impressions', aggregation: 'sum' },
    dataType: 'number',
  });
  table.sort = [
    { target: { kind: 'metric', index: 0 }, direction: 'asc' },
    { target: { kind: 'metric', index: 1 }, direction: 'desc' },
    { target: { kind: 'dimension', fieldId: 'f_campaign' }, direction: 'asc' },
    { target: { kind: 'dimension', fieldId: 'f_date' }, direction: 'desc' },
  ];
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Remove metric 1' }).press('Enter');
  const metricSort = { target: { kind: 'metric', index: 0 }, direction: 'desc' };
  await expect.poll(() => saved().sort).toEqual([metricSort, ...table.sort.slice(2)]);
  await settings.getByRole('button', { name: 'Campaign', exact: true }).click();
  await page.getByRole('option', { name: 'ABC Platform' }).click();
  await expect.poll(() => saved().sort).toEqual([metricSort, table.sort[3]]);
  await settings.getByRole('button', { name: 'Remove dimension 2' }).press('Enter');
  await expect.poll(() => saved().sort).toEqual([metricSort]);
});

test('a date bar stays unlimited until a limit is entered', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const widget = () => state.dashboard.pages[0].widgets.find((item) => item.id === 'w_spend')!;
  const definition = widget().definition;
  if (definition.type !== 'scorecard') throw new Error('The demo scorecard is missing.');
  widget().definition = { ...definition, type: 'bar', dimension: { fieldId: 'f_date' } };
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  const limit = page.getByRole('spinbutton', { name: 'Limit', exact: true });
  await limit.focus();
  await limit.blur();
  await expect(limit).toHaveValue('');
  await limit.fill('35');
  await limit.blur();
  await expect.poll(() => widget().definition).toMatchObject({ limit: 35 });
});

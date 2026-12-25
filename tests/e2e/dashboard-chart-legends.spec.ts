import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

test('only pies show labels by default and editors can override each chart', async ({ page }) => {
  test.slow();
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.dashboard.pages[0].widgets.push(
    {
      id: 'w_chart',
      layout: { x: 0, y: 7, width: 8, height: 5 },
      definitionHash: 'hash_w_chart',
      definition: {
        type: 'bar',
        title: 'Spend by campaign',
        dataSourceId: 'src_reporting',
        dateRangeFieldId: 'f_date',
        metric: {
          source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
          dataType: 'currency',
        },
        dimension: { fieldId: 'f_campaign' },
      },
    },
    {
      id: 'w_line_chart',
      layout: { x: 0, y: 12, width: 8, height: 5 },
      definitionHash: 'hash_w_line_chart',
      definition: {
        type: 'line',
        title: 'Spend trend',
        dataSourceId: 'src_reporting',
        dateRangeFieldId: 'f_date',
        metrics: [
          {
            source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
            dataType: 'currency',
          },
        ],
        dimension: { fieldId: 'f_campaign' },
      },
    },
    {
      id: 'w_combo_chart',
      layout: { x: 0, y: 22, width: 8, height: 5 },
      definitionHash: 'hash_w_combo_chart',
      definition: {
        type: 'combo',
        title: 'Spend and VTR',
        dataSourceId: 'src_reporting',
        dateRangeFieldId: 'f_date',
        dimension: { fieldId: 'f_date' },
        metrics: [
          {
            source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
            dataType: 'currency',
            mark: 'bar',
            axis: 'left',
          },
          {
            source: { kind: 'field', fieldId: 'calc_vtr', aggregation: 'average' },
            dataType: 'percent',
            mark: 'line',
            axis: 'right',
          },
        ],
      },
    },
    {
      id: 'w_pie_chart',
      layout: { x: 0, y: 17, width: 8, height: 5 },
      definitionHash: 'hash_w_pie_chart',
      definition: {
        type: 'pie',
        title: 'Spend share',
        dataSourceId: 'src_reporting',
        dateRangeFieldId: 'f_date',
        metric: {
          source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
          dataType: 'currency',
        },
        dimension: { fieldId: 'f_campaign' },
      },
    },
  );
  let afterReload = false;
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON() as Record<string, unknown>;
    if (afterReload && request.action === 'queryWidget' && request.widgetId === 'w_pie_chart') {
      await route.fulfill({
        json: {
          ok: true,
          data: {
            rows: [
              { dimension_1: 'Spring sale', metric_1: 1234.5 },
              { dimension_1: 'Always on', metric_1: null },
            ],
            columns: [
              { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
              { key: 'metric_1', label: 'Media cost', kind: 'metric', dataType: 'currency' },
            ],
            hasMore: false,
          },
        },
      });
      return;
    }
    if (
      request.action !== 'queryWidget' ||
      (request.widgetId !== 'w_line_chart' && request.widgetId !== 'w_combo_chart')
    ) {
      await route.fallback();
      return;
    }
    const combo = request.widgetId === 'w_combo_chart';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        data: {
          rows:
            afterReload && !combo
              ? Array.from({ length: 20 }, (_, day) => ({
                  dimension_1: `2026-01-${String(day + 1).padStart(2, '0')}`,
                  metric_1: 100,
                }))
              : [
                  { dimension_1: '2026-01-05 00:00:00', metric_1: '12340', metric_2: 0.21 },
                  { dimension_1: '2026-01-06 00:00:00', metric_1: '9870', metric_2: 0.18 },
                ],
          columns: [
            { key: 'dimension_1', label: 'Date', kind: 'dimension', dataType: 'date' },
            { key: 'metric_1', label: 'Media cost', kind: 'metric', dataType: 'currency' },
            ...(combo
              ? [{ key: 'metric_2', label: 'VTR', kind: 'metric', dataType: 'percent' }]
              : []),
          ],
          hasMore: false,
        },
      }),
    });
  });

  await page.goto('/dashboards/dash_demo');
  const bar = page.locator('[data-widget-id="w_chart"]');
  const line = page.locator('[data-widget-id="w_line_chart"]');
  const pie = page.locator('[data-widget-id="w_pie_chart"]');
  await bar.scrollIntoViewIfNeeded();
  await expect(bar.locator('.recharts-bar-rectangle')).toHaveCount(2, { timeout: 15_000 });
  await expect(bar.locator('.recharts-legend-wrapper')).toContainText('Media cost', {
    timeout: 15_000,
  });
  await line.scrollIntoViewIfNeeded();
  await expect(line.locator('.recharts-legend-wrapper')).toContainText('Media cost', {
    timeout: 15_000,
  });
  await expect(line.locator('.recharts-line-curve')).toBeVisible();
  await expect(line.getByRole('img', { name: 'Spend trend chart' })).toBeVisible();
  await expect(line.getByText('Jan 5', { exact: true })).toBeVisible();
  await expect(line.getByText('Jan 6', { exact: true })).toBeVisible();
  const combo = page.locator('[data-widget-id="w_combo_chart"]');
  await combo.scrollIntoViewIfNeeded();
  await expect(combo.locator('.recharts-legend-wrapper')).toContainText(
    'Media cost (left axis)VTR (right axis)',
    { timeout: 15_000 },
  );
  await expect(combo.locator('.recharts-bar-rectangle')).toHaveCount(2);
  await expect(combo.locator('.recharts-line-curve')).toBeVisible();
  await expect(combo.locator('.recharts-yAxis')).toHaveCount(2);
  await pie.scrollIntoViewIfNeeded();
  const labels = (chart: typeof pie) => chart.locator('[data-chart-label]:visible');
  const toggle = page.getByRole('switch', { name: 'Show data labels' });
  for (const chart of [bar, line, combo]) {
    await expect(labels(chart)).toHaveCount(0);
    await chart.getByRole('button', { name: /^Edit / }).press('Enter');
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(labels(chart).first()).toBeVisible();
  }
  await expect(labels(bar)).toHaveText(['Spring sale €1,234.50', 'Always on €987.25']);
  await expect(labels(line)).toHaveText(['Jan 5 €12,340.00', 'Jan 6 €9,870.00']);
  await expect(labels(combo)).toContainText(['Jan 5 €12,340.00', 'Jan 5 21%']);
  await expect(labels(pie)).toHaveText(['Spring sale €1,234.50', 'Always on €987.25']);
  await expect(pie.locator('.recharts-legend-wrapper')).toBeHidden();

  await pie.getByRole('button', { name: 'Edit Spend share' }).press('Enter');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(labels(pie)).toHaveCount(0);
  await expect(pie.locator('.recharts-legend-wrapper')).toBeVisible();
  await expect(labels(bar)).toHaveCount(2);
  afterReload = true;
  await page.reload();
  await expect(labels(bar)).toHaveCount(2);
  await pie.scrollIntoViewIfNeeded();
  await expect(pie.locator('.recharts-legend-wrapper')).toBeVisible();
  await pie.getByRole('button', { name: 'Edit Spend share' }).press('Enter');
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(labels(pie)).toHaveText(['Spring sale €1,234.50']);
  await expect(pie.locator('.recharts-legend-wrapper').getByText('Always on')).toBeVisible();

  await line.scrollIntoViewIfNeeded();
  await expect(labels(line).first()).toBeVisible();
  const positions = await labels(line).evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right } = node.getBoundingClientRect();
      return { left, right };
    }),
  );
  expect(positions.length).toBeGreaterThan(1);
  expect(positions.length).toBeLessThan(20);
  for (const [index, position] of positions.slice(1).entries())
    expect(position.left).toBeGreaterThan(positions[index]!.right);
});

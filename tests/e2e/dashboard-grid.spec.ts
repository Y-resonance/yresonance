import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { dataSourceId, mockYresonanceApi } from './support/yresonance-api';
import type { DashboardWidget } from '#/domain/schema';

test('viewer keeps the builder row sizes and widget gaps', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop-ui', 'Stored placement applies on desktop.');
  await mockYresonanceApi(page);
  await page.goto('/dashboards/dash_demo');
  const spend = page.locator('.react-grid-item[data-widget-id="w_spend"]');
  const campaigns = page.locator('.react-grid-item[data-widget-id="w_campaigns"]');
  await expect(spend).toBeVisible();
  const builderSpend = (await spend.boundingBox())!;
  const builderCampaigns = (await campaigns.boundingBox())!;
  const builderGap = builderCampaigns.x - builderSpend.x - builderSpend.width;
  await page.getByRole('switch', { name: 'Viewer mode' }).click();
  const viewerSpend = page.locator('[data-slot="card"]').filter({ hasText: 'Media spend' });
  const viewerCampaigns = page.locator('[data-slot="card"]').filter({ hasText: 'Campaigns' });
  await expect(viewerSpend).toBeVisible();
  const spendBox = (await viewerSpend.boundingBox())!;
  const campaignsBox = (await viewerCampaigns.boundingBox())!;
  expect(spendBox.height).toBeCloseTo(builderSpend.height, 0);
  expect(campaignsBox.height).toBeCloseTo(builderCampaigns.height, 0);
  expect(campaignsBox.x - spendBox.x - spendBox.width).toBeCloseTo(builderGap, 0);
});

test('viewers see auto-height text shrink to its content, but never stretch a chart beside it', async ({
  page,
}) => {
  test.skip(test.info().project.name !== 'desktop-ui', 'Stored placement applies on desktop.');
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  const note = (id: string, y: number, document: string): DashboardWidget => ({
    id,
    layout: { x: 0, y, width: 4, height: 4 },
    definitionHash: `hash_${id}`,
    definition: {
      type: 'text',
      content: { schemaVersion: 'markdown-v1', document },
      autoHeight: true,
    },
  });
  state.dashboard.pages[0]!.widgets = [
    note('w_beside', 0, 'Beside the chart.'),
    {
      id: 'w_bar',
      layout: { x: 4, y: 0, width: 8, height: 4 },
      definitionHash: 'hash_w_bar',
      definition: {
        type: 'bar',
        title: 'Spend by campaign',
        dataSourceId,
        dateRangeFieldId: 'f_date',
        dimension: { fieldId: 'f_campaign' },
        metric: {
          source: { kind: 'field', fieldId: 'f_spend', aggregation: 'sum' },
          dataType: 'currency',
        },
      },
    },
    note('w_alone', 4, 'Alone in its rows.'),
  ];
  await page.goto('/dashboards/dash_demo');
  const card = (text: string) => page.locator('[data-slot="card"]').filter({ hasText: text });
  await expect(card('Spend by campaign')).toBeVisible();
  const height = async (text: string) => (await card(text).boundingBox())!.height;
  // Four stored rows: 4 × 56 px plus three 8 px gaps.
  await expect.poll(() => height('Spend by campaign')).toBeCloseTo(248, 0);
  expect(await height('Beside the chart.')).toBeCloseTo(248, 0);
  expect(await height('Alone in its rows.')).toBeLessThan(120);
});

test('history buttons reload the dashboard after undo and redo', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  const spend = page.getByRole('button', { name: 'Edit Media spend' });
  await expect(spend).toBeVisible();

  const first = state.dashboard.pages[0]!;
  const widgets = first.widgets;
  first.widgets = widgets.filter((widget) => widget.id !== 'w_spend');
  state.undoResult = { result: 'applied', undoDepth: 0, redoDepth: 1 };
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(spend).toHaveCount(0);

  first.widgets = widgets;
  state.undoResult = { result: 'applied', undoDepth: 1, redoDepth: 0 };
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(spend).toBeVisible();
  expect(state.undoRequests).toEqual(['undo', 'redo']);
});

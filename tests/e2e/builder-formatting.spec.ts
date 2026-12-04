import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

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
  const second = settings.getByRole('button', { name: 'Conditional formatting for metric 2' });
  await second.click();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await settings.getByRole('button', { name: 'Add rule' }).click();
  await expect
    .poll(() => metrics()[1]?.conditionalFormat)
    .toEqual([{ comparator: 'gte', value: 0, color: 'positive' }]);

  // Opening another metric closes the first, so only one editor shows at a time.
  await settings.getByRole('button', { name: 'Conditional formatting for metric 1' }).click();
  await expect(second).toHaveAttribute('aria-expanded', 'false');
  await expect(settings.getByLabel('Rule 1 comparator')).toHaveCount(0);
  await settings.getByRole('button', { name: 'Heatmap' }).click();
  await expect
    .poll(() => metrics()[0]?.colorScale)
    .toEqual({ style: 'heatmap', color: 'positive' });
});

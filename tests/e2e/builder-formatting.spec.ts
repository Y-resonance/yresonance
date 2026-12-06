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
  const second = settings.getByRole('button', { name: 'Formatting for metric 2' });
  await second.click();
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await settings.getByRole('button', { name: 'Add rule' }).click();
  await expect
    .poll(() => metrics()[1]?.conditionalFormat)
    .toEqual([{ comparator: 'gte', value: 0, color: 'positive' }]);

  // Opening another metric closes the first, so only one editor shows at a time.
  await settings.getByRole('button', { name: 'Formatting for metric 1' }).click();
  await expect(second).toHaveAttribute('aria-expanded', 'false');
  await expect(settings.getByLabel('Rule 1 comparator')).toHaveCount(0);
  await settings.getByRole('button', { name: 'Heatmap' }).click();
  await expect
    .poll(() => metrics()[0]?.colorScale)
    .toEqual({ style: 'heatmap', color: 'positive' });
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
  await settings.getByRole('button', { name: 'Formatting for metric 1' }).click();
  const decimals = settings.getByLabel('Decimals for metric 1');
  await decimals.fill('2');
  await decimals.press('Enter');
  await settings.getByLabel('Keep trailing zeros for metric 1').click();
  await expect
    .poll(() => table().metrics[0]?.displayFormat)
    .toEqual({ radix: 2, fixedDecimals: true });

  await settings.getByLabel('Table style: density').selectOption('compact');
  await expect.poll(() => table().tableStyle).toEqual({ density: 'compact' });
  await settings.getByLabel('Table style: columns').selectOption('fit');
  await expect.poll(() => table().tableStyle).toEqual({ density: 'compact', columnSizing: 'fit' });
  const rendered = page.locator('[data-widget-id="w_campaigns"] table');
  await expect(rendered).toHaveClass(/table-fixed/);
  // The name column keeps its width, but never takes more than half the table, so even a wide
  // setting leaves the table within its widget.
  const widths = () =>
    rendered.evaluate((element) => ({
      name: element.querySelector('th')!.getBoundingClientRect().width,
      table: element.getBoundingClientRect().width,
      overflow: element.parentElement!.scrollWidth - element.parentElement!.clientWidth,
    }));
  let measured = await widths();
  expect(measured.name).toBeCloseTo(Math.min(160, measured.table / 2), 0);
  const nameWidth = settings.getByLabel('Table style: name column width');
  await nameWidth.fill('640');
  await nameWidth.press('Enter');
  await expect.poll(() => table().tableStyle?.dimensionColumnWidth).toBe(640);
  measured = await widths();
  expect(measured.name).toBeCloseTo(Math.min(640, measured.table / 2), 0);
  expect(measured.overflow).toBe(0);

  await settings.getByRole('switch', { name: 'Fit height to content' }).click();
  await expect.poll(() => table().autoHeight).toBe(true);
});

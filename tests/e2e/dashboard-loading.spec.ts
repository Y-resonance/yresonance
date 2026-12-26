import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test('opening a dashboard reuses the request started on focus', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'viewer' });
  let reads = 0;
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON().action === 'getDashboard') reads++;
    await route.fallback();
  });
  await page.goto('/');
  const link = page.getByRole('link', { name: 'Client weekly' });
  await link.focus();
  await expect.poll(() => reads).toBe(1);
  await link.press('Enter');
  await expect(page.getByText('Spring sale')).toBeVisible();
  expect(reads).toBe(1);
});

test('a shared report queries a distant table as it approaches the viewport', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  const overview = state.dashboard.pages[0];
  overview.canvasRows = 50;
  overview.widgets.find((widget) => widget.id === 'w_campaigns')!.layout.y = 40;
  const queries: string[] = [];
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'queryWidget') queries.push(request.widgetId);
    await route.fallback();
  });
  await page.goto('/share/demo');
  await expect.poll(() => queries).toContain('w_spend');
  const table = page.locator('[data-widget-id="w_campaigns"]');
  await expect(table).not.toBeInViewport();
  expect(queries).not.toContain('w_campaigns');
  await expect(page.getByRole('button', { name: 'Refresh data from DuckDB' })).toBeEnabled();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  expect(queries).toContain('w_campaigns');
  await expect(table).not.toBeInViewport();

  await table.evaluate((element) =>
    window.scrollBy(0, element.getBoundingClientRect().top - window.innerHeight - 150),
  );
  await expect(table.getByText('Spring sale')).toBeAttached();
  await expect(table).not.toBeInViewport();
});

test('returning to a report page keeps the last rows visible during revalidation', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  state.dashboard.pages.push({
    id: 'other',
    name: 'Other',
    hidden: false,
    canvasRows: 10,
    widgets: [],
  });
  await page.goto('/share/demo');
  const row = page.getByText('Spring sale');
  await expect(row).toBeVisible();
  await page.getByRole('tab', { name: 'Other' }).click();
  await expect(row).toHaveCount(0);

  const response = Promise.withResolvers<void>();
  const requested = Promise.withResolvers<void>();
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'queryWidget' && request.widgetId === 'w_campaigns') {
      requested.resolve();
      await response.promise;
    }
    await route.fallback();
  });
  await page.getByRole('tab', { name: 'Overview' }).click();
  try {
    await requested.promise;
    await expect(row).toBeVisible();
  } finally {
    response.resolve();
  }
  await expect(page.getByRole('button', { name: 'Refresh data from DuckDB' })).toBeEnabled();
});

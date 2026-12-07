import { test } from './support/ui-test';
import { expect, type Page } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

// Records the Campaigns table queries and answers them with a second page.
async function recordTableQueries(page: Page) {
  const queries: Array<Record<string, unknown>> = [];
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON() as Record<string, unknown>;
    if (request.action !== 'queryWidget' || request.widgetId !== 'w_campaigns')
      return route.fallback();
    queries.push(request);
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        data: {
          rows: [
            { dimension_1: 'Spring sale', metric_1: 1234.5 },
            { dimension_1: 'Always on', metric_1: 987.25 },
          ],
          columns: [
            { key: 'dimension_1', label: 'Campaign', kind: 'dimension', dataType: 'text' },
            { key: 'metric_1', label: 'Media cost', kind: 'metric', dataType: 'currency' },
          ],
          page: request.page ?? 0,
          hasMore: true,
        },
      }),
    });
  });
  return queries;
}

test('a viewer sorts a table from its header and keeps the sort in the link', async ({ page }) => {
  test.slow();
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  const table = state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_campaigns')!;
  if (table.definition.type === 'table')
    table.definition.resultLimit = { mode: 'pagination', amount: 2 };
  const queries = await recordTableQueries(page);

  await page.goto('/dashboards/dash_demo');
  const card = page.locator('[data-slot="card"]', { hasText: 'Campaigns' });
  const header = card.getByRole('columnheader', { name: 'Media cost' });
  await card.getByRole('button', { name: 'Next' }).click();
  await expect.poll(() => queries.at(-1)?.page).toBe(1);

  // Sorting starts again on the first page.
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(page).toHaveURL(/sort=w_campaigns%3Ametric_1%3Adesc/u);
  expect(queries.at(-1)).toMatchObject({
    page: 0,
    sort: { target: { kind: 'metric', index: 0 }, direction: 'desc' },
  });

  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  expect(queries.at(-1)?.sort).toMatchObject({ direction: 'asc' });

  // The third click returns to the editor's default, which is the plain link.
  await header.getByRole('button').click();
  await expect(header).not.toHaveAttribute('aria-sort');
  await expect(page).not.toHaveURL(/sort=/u);
  expect(queries.at(-1)?.sort).toBeUndefined();

  // A reload keeps the sort; a column the editor removed falls back to the default.
  await page.goto('/dashboards/dash_demo?sort=w_campaigns:f_campaign:asc');
  await expect(card.getByRole('columnheader', { name: 'Campaign' })).toHaveAttribute(
    'aria-sort',
    'ascending',
  );
  expect(queries.at(-1)?.sort).toEqual({
    target: { kind: 'dimension', fieldId: 'f_campaign' },
    direction: 'asc',
  });
  await page.goto('/dashboards/dash_demo?sort=w_campaigns:metric_4:desc');
  await expect(card.getByText('Spring sale')).toBeVisible();
  expect(queries.at(-1)?.sort).toBeUndefined();
});

test.describe('editors', () => {
  test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

  test('save the default sort from a builder header', async ({ page }) => {
    await mockYresonanceApi(page, { role: 'editor' });
    await page.goto('/dashboards/dash_demo');
    await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
    const card = page.locator('[data-widget-id="w_campaigns"]');
    const header = card.getByRole('columnheader', { name: 'Media cost' });

    const saved = page.waitForRequest(
      (request) => request.postDataJSON()?.action === 'updateWidget',
    );
    await header.getByRole('button').click();
    expect((await saved).postDataJSON().definition.sort).toEqual([
      { target: { kind: 'metric', index: 0 }, direction: 'desc' },
    ]);
    await expect(card.getByText('Saved as default sort')).toBeVisible();
    await expect(header).toHaveAttribute('aria-sort', 'descending');

    // The header is the table's only sort control.
    const settings = page.getByRole('complementary');
    await expect(settings.getByRole('heading', { name: 'Campaigns' })).toBeVisible();
    await expect(settings.getByText('Result limit')).toBeVisible();
    await expect(settings.getByText('Sort', { exact: true })).toHaveCount(0);
  });

  test('save the default sort in view mode and see a refusal', async ({ page }) => {
    const state = await mockYresonanceApi(page, { role: 'editor' });
    await page.goto('/dashboards/dash_demo?preview=viewer');
    const card = page.locator('[data-slot="card"]', { hasText: 'Campaigns' });
    const header = card.getByRole('columnheader', { name: 'Campaign' });
    await expect(header).toBeVisible();

    // A colleague's edit after this page loaded, which view mode never reloads, is kept.
    const table = state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_campaigns')!;
    if (table.definition.type === 'table') table.definition.title = 'Campaigns by colleague';
    const saved = page.waitForRequest(
      (request) => request.postDataJSON()?.action === 'updateWidget',
    );
    await header.getByRole('button').click();
    expect((await saved).postDataJSON().definition).toMatchObject({
      title: 'Campaigns by colleague',
      sort: [{ target: { kind: 'dimension', fieldId: 'f_campaign' }, direction: 'desc' }],
    });
    await expect(card.getByText('Saved as default sort')).toBeVisible();
    await expect(header).toHaveAttribute('aria-sort', 'descending');
    await expect(page).not.toHaveURL(/sort=/u);

    await page.route('**/api/yresonance', async (route) => {
      if (route.request().postDataJSON()?.action !== 'updateWidget') return route.fallback();
      await route.fulfill({
        status: 423,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          error: { code: 'widget_locked', message: 'Campaigns is locked by Ada.' },
        }),
      });
    });
    await header.getByRole('button').click();
    await expect(card.getByText('Campaigns is locked by Ada.')).toBeVisible();
    await expect(header).toHaveAttribute('aria-sort', 'descending');
  });
});

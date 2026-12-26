import { expect, test } from '@playwright/test';

test('self-hosted docs and search work without an OIDC session or workspace requests', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/yresonance')) requests.push(request.url());
  });
  await page.goto('/docs');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(async () => {
    await page.getByRole('button', { name: 'Search docs' }).click();
    await expect(page.getByRole('combobox')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByRole('combobox').fill('use countd to count unique values');
  await page.getByRole('option', { name: /Aggregation.*Scorecards/ }).click();
  await expect(page).toHaveURL('/docs/dashboards/scorecards#aggregation');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Aggregation' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(requests).toEqual([]);
});

test('reading and searching survive delayed session resolution on a direct visit', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboards', level: 1 })).toBeVisible();

  const session = Promise.withResolvers<void>();
  await page.route('**/_serverFn/**', async (route) => {
    await session.promise;
    await route.continue();
  });
  const pending = page.waitForRequest('**/_serverFn/**');
  await page.goto('/docs/dashboards/scorecards#aggregation');
  await pending;
  const heading = page.getByRole('heading', { name: 'Aggregation' });
  await expect(heading).toBeInViewport();
  const article = await page.locator('article').elementHandle();
  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.getByRole('combobox').fill('unique values');
  const result = page.getByRole('option', { name: /Aggregation.*Scorecards/ });
  await expect(result).toBeVisible();
  session.resolve();
  await expect(page.getByRole('dialog', { name: /Search dashboards/ })).toBeVisible();
  await expect(result).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  expect(await article?.evaluate((node) => node.isConnected)).toBe(true);
});

test('returning from a fresh Docs visit restores the saved workspace sidebar', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboards', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const sidebar = page.locator('[data-slot="sidebar"]');
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  await page.goto('/docs');
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  await page.getByRole('link', { name: 'Back to workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboards', level: 1 })).toBeVisible();
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
});

test('copy section links without navigating and reopen a REST response', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/docs/integrations/rest#quickstart');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  const heading = page.getByRole('heading', { name: 'Build a report' });
  const button = page.getByRole('button', { name: 'Copy link to Build a report' });
  await expect(button).toHaveCSS('opacity', '0');
  await heading.hover();
  await expect(button).toHaveCSS('opacity', '1');
  await button.click();
  await expect(page.getByText('Link copied', { exact: true })).toBeAttached();
  await expect(page).toHaveURL('/docs/integrations/rest#quickstart');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    baseURL + '/docs/integrations/rest#build-a-report',
  );
  await expect(page.getByText('Link copied', { exact: true })).toHaveCount(0);
  await page.goto('/docs/integrations/rest/createDashboard');
  const response = page.getByRole('button', { name: 'Copy link to Response · 200' });
  await response.focus();
  await expect(response).toHaveCSS('opacity', '1');
  await response.press('Enter');
  await expect(page.getByText('Link copied', { exact: true })).toBeAttached();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toBe(baseURL + '/docs/integrations/rest/createDashboard#response-200');
  await page.goto('/docs');
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Response · 200' })).toBeInViewport();
});

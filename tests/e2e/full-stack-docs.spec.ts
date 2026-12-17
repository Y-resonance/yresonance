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

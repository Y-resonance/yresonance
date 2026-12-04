import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test('searching datasources says how many of them match', async ({ page }) => {
  await mockYresonanceApi(page);
  const entry = (id: string, name: string) => ({
    id,
    name,
    location: { kind: 'object', key: `ws/demo/${id}.csv`, format: 'csv' },
    fieldCount: 4,
    updatedAt: '2026-08-01T00:00:00.000Z',
  });
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON().action !== 'listDataSources') return route.fallback();
    return route.fulfill({
      json: {
        ok: true,
        data: [
          entry('src_a', 'Client A reporting'),
          entry('src_b', 'Client B reporting'),
          entry('src_c', 'DV360 daily'),
        ],
      },
    });
  });
  await page.goto('/datasources');
  const main = page.getByRole('main');
  await expect(main.getByText('Every dataset registered in this workspace.')).toBeVisible();

  const search = main.getByLabel('Search datasources');
  await search.fill('client');
  await expect(main.getByText('2 of 3 datasources')).toBeVisible();
  await search.fill('nothing like this');
  await expect(main.getByText('0 of 3 datasources')).toBeVisible();
  await search.fill('');
  await expect(main.getByText('Every dataset registered in this workspace.')).toBeVisible();
});

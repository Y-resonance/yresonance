import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test('dashboards sort by name and last edit with stars first', async ({ page }) => {
  await mockYresonanceApi(page);
  const dashboard = (name: string, day: number, favorite = false) => ({
    id: 'dash_' + name,
    name,
    canEdit: true,
    favorite,
    collaborators: [],
    dataSourceIds: [],
    updatedAt: new Date(2026, 6, day).toISOString(),
  });
  const dashboards = [
    dashboard('Weekly', 1, true),
    dashboard('Sales', 3),
    dashboard('audience', 4),
    dashboard('Reach', 2),
  ];
  await page.route('**/api/yresonance', (route) =>
    route.request().postDataJSON().action === 'bootstrap'
      ? route.fulfill({
          json: {
            ok: true,
            data: {
              workspace: { id: 'ws_demo', name: 'Demo workspace' },
              dashboards,
              dataSources: [],
              isAdmin: true,
            },
          },
        })
      : route.fallback(),
  );
  await page.goto('/');
  const names = page.locator('tbody tr a');
  await expect(names).toHaveText(['Weekly', 'Sales', 'audience', 'Reach']);
  const name = page.getByRole('button', { name: 'Sort by Name' });
  await name.click();
  await expect(names).toHaveText(['Weekly', 'audience', 'Reach', 'Sales']);
  await name.click();
  await expect(names).toHaveText(['Weekly', 'Sales', 'Reach', 'audience']);
  const edited = page.getByRole('button', { name: 'Sort by Last edited' });
  await edited.click();
  await expect(names).toHaveText(['Weekly', 'audience', 'Sales', 'Reach']);
  await edited.click();
  await expect(names).toHaveText(['Weekly', 'Reach', 'Sales', 'audience']);
  await edited.click();
  await expect(names).toHaveText(['Weekly', 'Sales', 'audience', 'Reach']);
});

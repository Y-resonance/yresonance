import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test('starring a dashboard moves it to the top and saves it for the user', async ({ page }) => {
  const state = await mockYresonanceApi(page);
  const dashboards = ['Alpha', 'Beta'].map((name) => ({
    ...state.dashboard,
    id: `dash_${name}`,
    name,
    canEdit: true,
    favorite: false,
    dataSourceIds: [],
    collaborators: [],
  }));
  const saved: unknown[] = [];
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'bootstrap')
      return route.fulfill({
        json: {
          ok: true,
          data: {
            workspace: { id: 'ws_demo', name: 'Demo workspace' },
            isAdmin: true,
            dashboards: [...dashboards].sort((a, b) => Number(b.favorite) - Number(a.favorite)),
            dataSources: [],
          },
        },
      });
    if (request.action === 'setDashboardFavorite') {
      saved.push(request);
      const dashboard = dashboards.find(({ id }) => id === request.dashboardId)!;
      dashboard.favorite = request.favorite;
      return route.fulfill({ json: { ok: true, data: request } });
    }
    return route.fallback();
  });
  await page.goto('/');
  const names = page.locator('tbody tr a');
  await expect(names).toHaveText(['Alpha', 'Beta']);

  await page.getByRole('row', { name: /Beta/ }).getByRole('button', { name: 'Star' }).click();
  await expect(names).toHaveText(['Beta', 'Alpha']);
  await expect(
    page.getByRole('row', { name: /Beta/ }).getByRole('button', { name: 'Unstar' }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(saved).toEqual([
    { action: 'setDashboardFavorite', dashboardId: 'dash_Beta', favorite: true },
  ]);
  if (process.env.EVIDENCE_DIR)
    await page.screenshot({
      path: `${process.env.EVIDENCE_DIR}/favorites-${test.info().project.name}.png`,
    });

  // Unstarring puts Beta back where it was, as a reload would. Moving the pointer away closes the
  // star's tooltip, which stays open over the row that moved.
  await page.mouse.move(0, 0);
  await page.getByRole('row', { name: /Beta/ }).getByRole('button', { name: 'Unstar' }).click();
  await expect(names).toHaveText(['Alpha', 'Beta']);
  expect(saved).toHaveLength(2);
});

test('quick star clicks are saved in click order and none bounces back', async ({ page }) => {
  const state = await mockYresonanceApi(page);
  const dashboards = ['Alpha', 'Beta', 'Gamma'].map((name) => ({
    ...state.dashboard,
    id: `dash_${name}`,
    name,
    canEdit: true,
    favorite: false,
    dataSourceIds: [],
    collaborators: [],
  }));
  const saved: Array<{ dashboardId: string; favorite: boolean }> = [];
  const releases = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'bootstrap')
      return route.fulfill({
        json: {
          ok: true,
          data: {
            workspace: { id: 'ws_demo', name: 'Demo workspace' },
            isAdmin: true,
            dashboards: [...dashboards].sort((a, b) => Number(b.favorite) - Number(a.favorite)),
            dataSources: [],
          },
        },
      });
    if (request.action === 'setDashboardFavorite') {
      saved.push(request);
      await releases[saved.length - 1]?.promise;
      dashboards.find(({ id }) => id === request.dashboardId)!.favorite = request.favorite;
      return route.fulfill({ json: { ok: true, data: request } });
    }
    return route.fallback();
  });
  await page.goto('/');
  const names = page.locator('tbody tr a');
  await expect(names).toHaveText(['Alpha', 'Beta', 'Gamma']);

  const star = (name: string) =>
    page
      .getByRole('row', { name: new RegExp(name) })
      .getByRole('button', { name: 'Star', exact: true });
  await star('Gamma').click();
  await expect.poll(() => saved.length).toBe(1);
  await page.mouse.move(0, 0);
  await star('Beta').click();
  await expect(names).toHaveText(['Gamma', 'Beta', 'Alpha']);
  // Beta's save waits for Gamma's.
  expect(saved).toHaveLength(1);

  releases[0].resolve();
  await expect.poll(() => saved.length).toBe(2);
  expect(saved.map(({ dashboardId }) => dashboardId)).toEqual(['dash_Gamma', 'dash_Beta']);
  // While Beta's save is pending, nothing reloads the list over its optimistic star.
  await expect(names).toHaveText(['Gamma', 'Beta', 'Alpha']);

  releases[1].resolve();
  // The reload after the last save shows both stars, in the stored order.
  await expect(names).toHaveText(['Beta', 'Gamma', 'Alpha']);
  await expect(star('Beta')).toHaveCount(0);
});

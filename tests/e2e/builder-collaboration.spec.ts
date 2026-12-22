import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test('a widget another editor holds is marked and cannot be selected', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.presence.editors = [
    { userId: 'user_anna', name: 'Anna Analyst', imageUrl: null, color: '#e11d48' },
  ];
  state.presence.locks = [
    { widgetId: 'w_spend', userId: 'user_anna', name: 'Anna Analyst', color: '#e11d48' },
  ];
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await expect(page.getByRole('group', { name: 'Also editing: Anna Analyst' })).toBeVisible();
  const spend = page.locator('[data-widget-id="w_spend"]');
  await expect(spend.getByText('Anna Analyst')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Media spend' })).toHaveCount(0);

  const settings = page.getByRole('complementary');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await expect(page.getByText('Media spend is being edited by Anna Analyst.')).toBeVisible();
  await expect(settings.getByText('Select a widget to edit it.')).toBeVisible();

  // Selecting a free widget claims it through the heartbeat.
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  await expect(settings.getByRole('heading', { name: 'Campaigns' })).toBeVisible();
  await expect.poll(() => state.presence.claims.at(-1)).toEqual(['w_campaigns']);
});

test('a selection someone else takes over is dropped with a notice', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  const settings = page.getByRole('complementary');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  await expect(settings.getByRole('heading', { name: 'Campaigns' })).toBeVisible();

  // The next heartbeat reports the widget as held by Anna, e.g. after this tab's lock lapsed.
  state.presence.locks = [
    { widgetId: 'w_campaigns', userId: 'user_anna', name: 'Anna Analyst', color: '#e11d48' },
  ];
  await expect(
    page.getByText('Anna Analyst started editing a widget you had selected.'),
  ).toBeVisible();
  await expect(settings.getByText('Select a widget to edit it.')).toBeVisible();
});

test('Cmd+Z undoes on the canvas and leaves text fields their own undo', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText('Nothing to undo.')).toBeVisible();
  state.undoResult = {
    result: 'dropped',
    message: 'Redo skipped: Media spend was changed by someone else since.',
    undoDepth: 0,
    redoDepth: 0,
  };
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.getByText('Redo skipped: Media spend was changed')).toBeVisible();
  expect(state.undoRequests).toEqual(['undo', 'redo']);

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('complementary').getByLabel('Title', { exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  // A request would have been sent right away; give it time to show up before checking none did.
  await page.waitForTimeout(500);
  expect(state.undoRequests).toEqual(['undo', 'redo']);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('Edit on a held widget explains who holds it instead of opening the sheet', async ({
    page,
  }) => {
    const state = await mockYresonanceApi(page, { role: 'editor' });
    state.presence.locks = [
      { widgetId: 'w_spend', userId: 'user_anna', name: 'Anna Analyst', color: '#e11d48' },
    ];
    await page.goto('/dashboards/dash_demo');
    await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
    const spend = page.locator('[data-widget-id="w_spend"]');
    await expect(spend.getByText('Anna Analyst')).toBeVisible();

    await page.getByRole('button', { name: 'Edit Media spend' }).click();
    await expect(page.getByText('Media spend is being edited by Anna Analyst.')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Anna also takes Campaigns while its settings are open: the sheet closes on the notice.
    await page.getByRole('button', { name: 'Edit Campaigns' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    state.presence.locks.push({
      widgetId: 'w_campaigns',
      userId: 'user_anna',
      name: 'Anna Analyst',
      color: '#e11d48',
    });
    await expect(
      page.getByText('Anna Analyst started editing a widget you had selected.'),
    ).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test('one Undo click waits for the inspector edit committed on blur', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const releaseSave = Promise.withResolvers<void>();
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON().action === 'updateWidget') await releaseSave.promise;
    await route.fallback();
  });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('complementary').getByLabel('Title', { exact: true }).fill('New spend');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Saving changes' })).toBeVisible();
  expect(state.undoRequests).toEqual([]);
  releaseSave.resolve();
  await expect.poll(() => state.undoRequests).toEqual(['undo']);
});

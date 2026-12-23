import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { dataSourceId, mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 375, height: 812 } });

test('a phone browses datasources and edits a field without scrolling sideways', async ({
  page,
}) => {
  await mockYresonanceApi(page);
  await page.goto('/datasources');

  // Below sm the table becomes stacked cards, so nothing is clipped off-screen.
  const card = page.getByRole('listitem').filter({ hasText: 'Reporting example' });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('table')).toBeHidden();
  const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(documentWidth).toBeLessThanOrEqual(375);

  await page.getByRole('link', { name: 'Reporting example' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reporting example' })).toBeVisible();

  // Search narrows the same rows the cards are built from.
  const fieldCard = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await expect(fieldCard('Campaign')).toBeVisible();
  await page.getByLabel('Search fields').fill('media cost');
  await expect(fieldCard('Campaign')).toBeHidden();
  await expect(fieldCard('Media cost')).toBeVisible();
  await page.getByLabel('Search fields').fill('percent');
  await expect(fieldCard('VTR')).toContainText('Percent');
  await expect(fieldCard('Media cost')).toBeHidden();
  await page.getByLabel('Search fields').fill('');

  // Sorting stays reachable without column headers to click.
  await page.getByLabel('Sort fields by').click();
  await page.getByRole('option', { name: 'Label', exact: true }).click();
  await expect(page.getByRole('listitem').first()).toContainText('Campaign');
  await page.getByRole('button', { name: 'Sort descending' }).click();
  await expect(page.getByRole('listitem').first()).toContainText('VTR');

  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/api/yresonance') &&
      response.request().postDataJSON()?.action === 'updateFieldMetadata',
  );
  await page.getByRole('button', { name: 'Edit Media cost' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Media cost' })).toBeVisible();
  await page.getByLabel('Label', { exact: true }).fill('Spend');
  await page.getByLabel('Type', { exact: true }).click();
  await page.getByRole('option', { name: 'currency' }).click();
  await page.getByLabel('Currency', { exact: true }).click();
  await page.getByRole('option', { name: 'USD' }).click();
  await page.getByRole('button', { name: 'Save field' }).click();
  expect((await saved).request().postDataJSON().patch).toMatchObject({
    label: 'Spend',
    semanticType: 'currency',
    currency: 'USD',
  });

  // The dialog closes onto the saved value without dropping focus to the document.
  await expect(page.getByRole('button', { name: 'Save field' })).toBeHidden();
  await expect(fieldCard('Spend')).toBeVisible();
  await expect(page.locator('body')).not.toBeFocused();
});

test('the full table returns once there is room for it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockYresonanceApi(page);
  await page.goto('/datasources');

  await expect(page.getByRole('columnheader', { name: 'Last updated' })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('cell', { name: 'Reporting example' })).toBeVisible();
  await expect(page.getByLabel('Sort datasources by')).toBeHidden();
});

test('a dashboard editor edits source fields from the widget settings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();

  // Changing the source and editing its fields are separate controls.
  await page.getByRole('complementary').getByRole('button', { name: 'Edit fields' }).click();
  const fieldsDialog = page.getByRole('dialog', { name: 'Reporting example fields' });
  await expect(fieldsDialog.getByRole('cell', { name: 'Media cost', exact: true })).toBeVisible();

  const saved = page.waitForRequest(
    (request) => request.postDataJSON()?.action === 'updateFieldMetadata',
  );
  await fieldsDialog.getByRole('button', { name: 'Edit Media cost' }).click();
  await page.getByLabel('Label', { exact: true }).fill('Spend');
  await page.getByRole('button', { name: 'Save field' }).click();
  // The dashboard id lets editors who are not workspace admins save the field.
  expect((await saved).postDataJSON()).toMatchObject({
    dashboardId: 'dash_demo',
    patch: { label: 'Spend' },
  });
  await expect(fieldsDialog.getByRole('cell', { name: 'Spend', exact: true })).toBeVisible();
});

test('a save that finishes late leaves the next field editor open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockYresonanceApi(page);
  let finishSave = () => {};
  const saveHeld = new Promise<void>((resolve) => (finishSave = resolve));
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON()?.action !== 'updateFieldMetadata') return route.fallback();
    await saveHeld;
    return route.fallback();
  });
  await page.goto(`/datasources/${dataSourceId}`);

  await page.getByRole('button', { name: 'Edit Media cost' }).click();
  await page.getByLabel('Label', { exact: true }).fill('Spend');
  const saved = page.waitForResponse(
    (response) => response.request().postDataJSON()?.action === 'updateFieldMetadata',
  );
  await page.getByRole('button', { name: 'Save field' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Edit Media cost' })).toBeHidden();

  await page.getByRole('button', { name: 'Edit Campaign' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Campaign' })).toBeVisible();
  finishSave();
  await saved;
  // The table behind the modal refreshes once the late save is done. The editor opened
  // after it must stay open, not merely linger in its closing animation.
  await expect(page.getByText('Spend', { exact: true }).first()).toBeAttached();
  await expect(page.getByRole('dialog', { name: 'Edit Campaign' })).toHaveAttribute('data-open');
});

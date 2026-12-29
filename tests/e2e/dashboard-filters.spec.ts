import { test, expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';
test('a page filter is inherited and a promoted inline filter can be reused', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Page actions for Overview' }).click();
  await page.getByRole('menuitem', { name: 'Filters' }).click();
  const dialog = page.getByRole('dialog', { name: /filter/i });
  await dialog.getByText('Create filter').click();
  await expect(dialog.getByText('Datasource', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Filter name').fill('Live summer campaigns');
  const add = async (value: string) => {
    await dialog.getByText('Select field').click();
    await page
      .getByRole('option', { name: /Campaign/ })
      .first()
      .click();
    await dialog.getByLabel('Operator').last().click();
    await page.getByRole('option', { name: 'Contains', exact: true }).click();
    await dialog.getByLabel('Value', { exact: true }).last().fill(value);
  };
  await add('Summer');
  await dialog.getByRole('button', { name: 'OR', exact: true }).click();
  await add('Sommer');
  await dialog.getByText('AND group').click();
  await add('Test');
  await dialog.getByLabel('Include or exclude').last().click();
  await page.getByRole('option', { name: 'Exclude', exact: true }).click();
  let failAttachment = true;
  let libraryWrites = 0;
  await page.route('**/api/yresonance', async (route) => {
    const { action } = route.request().postDataJSON();
    if (action === 'updateDashboard') libraryWrites++;
    if (action === 'updatePage' && failAttachment) {
      failAttachment = false;
      return route.fulfill({
        status: 409,
        json: { ok: false, error: { code: 'filter_conflict', message: 'Page filters changed.' } },
      });
    }
    await route.fallback();
  });
  await dialog.getByText('Save and attach').click();
  await expect(dialog.getByRole('alert')).toContainText('Page filters changed.');
  await dialog.getByText('Save and attach').click();
  await expect(dialog).toBeHidden();

  expect(libraryWrites).toBe(1);
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await expect(page.getByText('Inherited from Overview · Live summer campaigns')).toBeVisible();

  await page.getByRole('button', { name: 'Add filter', exact: true }).click();
  await dialog.getByText('Add inline filter').click();
  await add('Berlin');
  await dialog.getByLabel('Operator').click();
  await page.getByRole('option', { name: 'In list', exact: true }).click();
  await dialog.getByLabel('Value', { exact: true }).fill('Berlin, Germany');
  await dialog.getByRole('button', { name: 'Add value' }).click();
  await dialog.getByLabel('Value', { exact: true }).last().fill('Tik');
  const suggestion = page.getByRole('option', { name: 'TikTok' });
  await expect(suggestion).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(suggestion).toBeHidden();
  await dialog.getByRole('button', { name: 'Add value' }).click();
  await dialog.getByLabel('Value', { exact: true }).last().fill('Tik');
  await suggestion.click();
  await dialog.getByText('Save filter').click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Manage filters' }).click();
  await dialog.getByText('Save to filter library').click();
  await dialog.getByLabel('Filter name').fill('Berlin campaigns');
  await dialog.getByText('Save filter').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Berlin campaigns', { exact: true })).toBeVisible();
  const saved = state.dashboard.filterLibrary?.find((f) => f.name === 'Berlin campaigns');
  expect(saved?.conditions[0]).toMatchObject({
    operator: 'in',
    value: ['Berlin, Germany', 'Tik', 'TikTok'],
  });
  const spend = state.dashboard.pages[0].widgets.find((w) => w.id === 'w_spend')!.definition;
  expect(spend).toMatchObject({ filterIds: [saved!.id] });
  expect(spend).not.toHaveProperty('filter');
  await page.getByRole('button', { name: 'Page actions for Overview' }).click();
  await page.getByRole('menuitem', { name: 'Filters' }).click();
  await dialog.getByPlaceholder('Search filter library').fill('Berlin');
  await dialog.getByRole('button', { name: 'Attach', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(state.dashboard.pages[0].filterIds).toContain(saved!.id);
});

test('editing an inline date filter preserves its stored timestamp', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const spend = state.dashboard.pages[0].widgets.find((w) => w.id === 'w_spend')!;
  if (spend.definition.type !== 'scorecard') throw new Error('Expected scorecard');
  const timestamp = '2026-08-01T12:00:00Z';
  spend.definition.filter = {
    connector: 'and',
    conditions: [{ fieldId: 'f_date', operator: 'greaterThanOrEqual', value: timestamp }],
  };
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('button', { name: 'Manage filters' }).click();
  const dialog = page.getByRole('dialog', { name: /filter/i });
  await dialog.getByText('Edit inline filter').click();
  await expect(dialog.getByLabel('Value', { exact: true })).toHaveValue(timestamp);
  await dialog.getByText('Save filter', { exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(
    state.dashboard.pages[0].widgets.find((w) => w.id === 'w_spend')?.definition,
  ).toMatchObject({ filter: { conditions: [{ value: timestamp }] } });
});

test('a calendar selection updates only the chosen end of a date filter', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const spend = state.dashboard.pages[0].widgets.find((w) => w.id === 'w_spend')!;
  if (spend.definition.type !== 'scorecard') throw new Error('Expected scorecard');

  spend.definition.filter = {
    connector: 'and',
    conditions: [{ fieldId: 'f_date', operator: 'between', value: ['2026-08-01', '2026-08-31'] }],
  };
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('button', { name: 'Manage filters' }).click();
  const dialog = page.getByRole('dialog', { name: /filter/i });
  await dialog.getByText('Edit inline filter').click();
  await dialog.getByLabel('Choose date for From').click();
  await page.getByRole('button', { name: /August 3rd, 2026/u }).click();
  await dialog.getByText('Save filter', { exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(
    state.dashboard.pages[0].widgets.find((w) => w.id === 'w_spend')?.definition,
  ).toMatchObject({ filter: { conditions: [{ value: ['2026-08-03', '2026-08-31'] }] } });
});

test('incomplete filters show missing inputs on blur and save hover', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Page actions for Overview' }).click();
  await page.getByRole('menuitem', { name: 'Filters' }).click();
  const dialog = page.getByRole('dialog', { name: /filter/i });
  await dialog.getByText('Create filter').click();
  const value = dialog.getByLabel('Value', { exact: true });
  await value.focus();
  await expect(dialog.getByText('Value is required')).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(value).toHaveAccessibleDescription('Value is required');
  await dialog.getByLabel('Filter name').fill('Campaigns');
  await dialog.getByText('Select field').click();
  await expect(page.getByPlaceholder('Search field...')).toBeFocused();
  await expect(dialog.getByText('Field is required')).toBeHidden();
  await page
    .getByRole('option', { name: /Campaign/ })
    .first()
    .click();
  await value.fill('Summer');
  await expect(dialog.getByText('Value is required')).toBeHidden();
  const save = dialog.getByText('Save and attach');
  await expect(save).toBeEnabled();
  await dialog.getByText('AND group').click();
  await expect(save).toBeDisabled();
  await save.hover({ force: true });
  await expect(dialog.getByText('Field is required')).toBeVisible();
  await expect(dialog.getByText('Value is required')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'OR', exact: true }).last().click();
  await expect(dialog.getByText('Value is required')).toHaveCount(1);
  await dialog.getByLabel('Remove condition').nth(1).click();
  await expect(dialog.getByText('Value is required')).toBeHidden();
  await dialog.getByText('Save to library only').hover({ force: true });
  await expect(dialog.getByText('Value is required')).toBeVisible();
  await dialog.getByLabel('Remove condition').last().click();
  await expect(save).toBeEnabled();
});

test('an empty inline list requires one value across all inputs', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const spend = state.dashboard.pages[0].widgets.find((w) => w.id === 'w_spend')!;
  if (spend.definition.type !== 'scorecard') throw new Error('Expected scorecard');
  spend.definition.filter = {
    connector: 'and',
    conditions: [{ fieldId: 'f_campaign', operator: 'in', value: [] }],
  };
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('button', { name: 'Manage filters' }).click();
  const dialog = page.getByRole('dialog', { name: /filter/i });
  await dialog.getByText('Edit inline filter').click();
  const values = dialog.getByLabel('Value', { exact: true });
  await expect(values).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Add value' }).click();
  const second = values.nth(1);
  await second.fill('Summer');
  await second.clear();
  await page.keyboard.press('Tab');
  await expect(second).toHaveAccessibleDescription('At least one value is required');
  await values.first().fill('Winter');
  await expect(dialog.getByText('At least one value is required')).toBeHidden();
  await expect(dialog.getByText('Save filter')).toBeEnabled();
});

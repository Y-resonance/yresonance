import { test } from './support/ui-test';
import { expect } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 375, height: 780 } });

const documentOverflow = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

test('the signed-in header fits around the width where the star link appears', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'viewer' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('heading', { name: 'Client weekly' })).toBeVisible();

  for (const width of [640, 767, 768]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(page.getByRole('link', { name: 'Star yresonance on GitHub' })).toBeVisible({
      visible: width >= 768,
    });
    expect(await page.evaluate(documentOverflow), `overflow at ${width}px`).toBeLessThanOrEqual(0);
  }
});

test('a phone viewer reaches the controls from a sticky bar and never scrolls sideways', async ({
  page,
}) => {
  await mockYresonanceApi(page, { role: 'viewer' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('heading', { name: 'Client weekly' })).toBeVisible();

  const controls = page.getByRole('region', { name: 'Dashboard controls' });
  await expect(controls.getByText('Date range')).toBeVisible();
  const dateRange = controls.getByRole('button', { name: 'Choose date range' });
  await dateRange.click();
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await expect(page).toHaveURL(/dateRange=last-7-days/u);
  await page.reload();
  await expect(dateRange).toContainText('Last 7 days');
  await dateRange.click();
  await page.getByRole('button', { name: 'Use default' }).click();
  await expect(page).not.toHaveURL(/dateRange=/u);
  await expect(controls.getByRole('button', { name: 'Choose Platform values' })).toBeVisible();
  // Data widgets stay out of the control bar.
  await expect(controls.getByText('Media spend')).toHaveCount(0);
  await expect(page.getByText('Media spend')).toBeVisible();

  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 780 });
    expect(await page.evaluate(documentOverflow)).toBeLessThanOrEqual(0);
  }

  // The bar stays reachable after scrolling down to the widgets.
  await page.mouse.wheel(0, 2000);
  await expect(page.getByRole('button', { name: 'Hide controls' })).toBeInViewport();

  // The filter popover is portalled, so the scrollable bar must not clip it.
  await page.getByRole('button', { name: 'Choose Platform values' }).click();
  await page.getByRole('option', { name: 'TikTok' }).click();
  await page.keyboard.press('Escape');
  await expect(controls.getByRole('button', { name: 'Remove TikTok' })).toBeVisible();

  await page.getByRole('button', { name: 'Hide controls' }).click();
  await expect(page.getByText('Date range')).toBeHidden();
  await page.getByRole('button', { name: 'Show controls' }).click();
  await expect(page.getByText('Date range')).toBeVisible();
});

test('a phone editor edits a widget in a sheet that closes on Escape', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('heading', { name: 'Client weekly' })).toBeVisible();

  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 780 });
    expect(await page.evaluate(documentOverflow)).toBeLessThanOrEqual(0);
    await expect(page.getByRole('button', { name: 'Duplicate', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toBeInViewport();
  }

  const edit = page.getByRole('button', { name: 'Edit Media spend' });
  await edit.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Media spend' })).toBeVisible();
  await expect(sheet.getByLabel('Title', { exact: true })).toHaveValue('Media spend');

  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(edit).toBeFocused();

  await page.getByRole('button', { name: 'Edit Date range' }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Choose date range' }),
  ).toBeVisible();

  expect(await page.evaluate(documentOverflow)).toBeLessThanOrEqual(0);
});

test('changing the date control default applies it to the dashboard', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');

  await page.getByRole('button', { name: 'Edit Date range' }).click();
  const settings = page.getByRole('dialog', { name: 'Widget settings' });
  await settings.getByRole('button', { name: 'Choose date range' }).click();
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await expect(page.getByRole('button', { name: 'Choose date range' }).first()).toContainText(
    'Last 7 days',
  );
});

test('the mobile builder canvas uses the dashboard theme', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.dashboard.theme = { brandColor: '#7c3aed', chartPalette: 'brand' };
  await page.goto('/dashboards/dash_demo');

  const card = page.locator('[data-widget-id="w_spend"] [data-slot="card"]');
  await expect
    .poll(() => card.evaluate((element) => getComputedStyle(element).getPropertyValue('--chart-1')))
    .toMatch(/^oklch\(/);
});

test('resized columns fill a phone table and scroll inside it when wider', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns')!;
  if (widget.definition.type !== 'table') throw new Error('Missing demo table');
  state.dashboard.pages[0].widgets = [widget];
  widget.definition.dimensions[0]!.resizedWidth = 95;
  await page.goto('/dashboards/dash_demo');
  const table = page.getByRole('table');
  await expect(table.getByText('Spring sale')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const gap = () => table.evaluate((t) => t.parentElement!.clientWidth - t.clientWidth);
  await expect.poll(gap).toBe(0);
  const name = table.getByRole('columnheader').first();
  expect(await name.evaluate((th) => th.getBoundingClientRect().width)).toBe(95);
  widget.definition.metrics[0]!.resizedWidth = 190;
  await page.reload();
  await expect.poll(gap).toBe(0);
  const ratio = () =>
    table.evaluate(
      (t) => t.querySelectorAll('th')[1]!.offsetWidth / t.querySelector('th')!.offsetWidth,
    );
  await expect.poll(ratio).toBeCloseTo(2, 1);
  await page.setViewportSize({ width: 500, height: 780 });
  await expect.poll(gap).toBe(0);
  expect(await ratio()).toBeCloseTo(2, 1);
  await page.setViewportSize({ width: 320, height: 780 });
  await expect.poll(gap).toBeLessThan(0);
  expect(await page.evaluate(documentOverflow)).toBeLessThanOrEqual(0);
});

test('an editor can add another widget after closing widget settings', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.dashboard.pages[0].widgets = [];
  await page.goto('/dashboards/dash_demo');

  const add = page.getByRole('button', { name: 'Add widget', exact: true });
  const settings = page.getByRole('dialog', { name: 'Widget settings' });
  for (const width of [375, 704]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(add).toBeInViewport();
    await add.click();
    await page.getByRole('button', { name: 'Add Scorecard' }).click();
    await expect(settings).toBeVisible();
    await settings.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(settings).toBeHidden();
    expect(await page.evaluate(documentOverflow)).toBeLessThanOrEqual(0);
  }
  await expect(page.getByRole('button', { name: 'Edit New scorecard' })).toHaveCount(2);
});

test('the copy notice leaves the CSV export menu tappable', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write']);
  await mockYresonanceApi(page);
  await page.goto('/share/token_demo');
  const actions = page.getByRole('button', { name: 'Campaigns actions' });
  await actions.tap();
  await page.getByRole('menuitem', { name: 'Copy data' }).tap();
  const notice = page.getByText('Copied to clipboard.');
  await expect(notice).toBeVisible();
  // Menu placement varies by viewport. The notice must never intercept the tap underneath.
  const blocksTap = await notice.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
  expect(blocksTap).toBe(false);

  await actions.tap();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).tap();
  const csv = page.getByRole('menuitem', { name: 'CSV (123,456.789)' });
  await expect(csv).toBeVisible();
  await expect(notice).toBeVisible();
  const download = page.waitForEvent('download');
  await csv.tap();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});

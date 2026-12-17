import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

for (const state of ['expanded', 'collapsed']) {
  test(`Docs restores the ${state} dashboard sidebar on Back`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'Mobile uses a drawer');
    await mockYresonanceApi(page);
    await page.goto('/dashboards/dash_demo');
    const sidebar = page.locator('[data-slot="sidebar"]');
    const title = page.getByRole('heading', { name: 'Client weekly', exact: true });
    await expect(title).toBeVisible();
    if (state === 'collapsed')
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(sidebar).toHaveAttribute('data-state', state);
    await page.getByRole('link', { name: 'Docs', exact: true }).click();
    await expect(sidebar).toHaveAttribute('data-state', 'expanded');
    await expect(page.getByRole('main').getByRole('link', { name: 'Scorecards' })).toBeVisible();
    await page.goBack();
    await expect(title).toBeVisible();
    await expect(sidebar).toHaveAttribute('data-state', state);
    await expect(sidebar).toBeVisible();
    await expect(page.getByText('Search...', { exact: true })).toBeVisible();
    await expect(page.getByText('⌘K')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Star yresonance on GitHub' })).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL('/docs');
    await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  });
}

test('global search opens a guide section that survives reload', async ({ page, isMobile }) => {
  await mockYresonanceApi(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'New dashboard' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('scorecard');
  await page.getByRole('option', { name: /Add a scorecard.*Your first dashboard/ }).click();
  await expect(page).toHaveURL('/docs/dashboards/first-dashboard#add-a-scorecard');
  const section = page.getByRole('heading', { name: 'Add a scorecard' });
  await expect(section).toBeInViewport();
  await page.reload();
  await expect(section).toBeInViewport();
  if (isMobile) {
    // Hydration replaces the desktop sidebar with a drawer.
    await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
  }
  await expect(page.getByRole('link', { name: 'Your first dashboard' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 1400, height: 420 }, isMobile: false, hasTouch: false });

test('the pinned header never covers the control that takes focus', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'viewer' });
  await page.goto('/dashboards/dash_demo');
  const header = page.locator('header[data-app-header]');
  await expect(header.getByRole('heading', { name: 'Client weekly' })).toBeVisible();

  await page.mouse.wheel(0, 2000);
  await expect(header).toBeInViewport();

  const dateRange = page.getByRole('button', { name: 'Choose date range' });
  await dateRange.focus();
  const headerBottom = (await header.boundingBox())!.y + (await header.boundingBox())!.height;
  expect((await dateRange.boundingBox())!.y).toBeGreaterThanOrEqual(headerBottom);
});

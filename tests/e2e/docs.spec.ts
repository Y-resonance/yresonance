import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test('workspace Help opens the searchable dashboard guide', async ({ page, isMobile }) => {
  await mockYresonanceApi(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'New dashboard' })).toBeVisible();
  if (isMobile) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('link', { name: 'Help', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your first dashboard' })).toBeVisible();
  await page.getByRole('button', { name: isMobile ? 'Open Search' : /^Search/ }).click();
  const search = page.getByRole('combobox', { name: 'Search' });
  await search.fill('nonexistentword');
  await expect(page.getByText('No results found')).toBeVisible();
  await search.fill('scorecard');
  await page.getByRole('option', { name: 'Your first dashboard' }).click();
  await expect(search).toBeHidden();
});

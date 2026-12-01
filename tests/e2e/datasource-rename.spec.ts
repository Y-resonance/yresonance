import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

test('a datasource can be renamed from its title, and Escape discards the draft', async ({
  page,
}) => {
  await mockYresonanceApi(page, { isAdmin: false });
  await page.goto('/datasources/src_reporting');
  const title = page.getByRole('heading', { level: 1 });
  const nameInput = page.getByRole('textbox', { name: 'Datasource name' });
  const originalName = await title.innerText();

  await page.getByRole('button', { name: 'Rename datasource' }).click();
  await nameInput.fill('Discarded name');
  await nameInput.press('Escape');
  await expect(title).toHaveText(originalName);

  await page.getByRole('button', { name: 'Rename datasource' }).click();
  await nameInput.fill('Q4 spend');
  await nameInput.press('Enter');
  await expect(title).toHaveText('Q4 spend');
  await page.reload();
  await expect(title).toHaveText('Q4 spend');
});

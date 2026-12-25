import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test, expect, type Page } from '@playwright/test';
test('issue a personal token, run the published example and revoke access', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboards', level: 1 })).toBeVisible();
  await page.goto('/docs/integrations/rest');
  const name = 'reports-' + crypto.randomUUID();

  await page.getByPlaceholder('Reporting service').fill(name);
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Create token' }).click();
  const secret = await page
    .locator('code')
    .filter({ hasText: /^yr_pat_/ })
    .innerText();
  const revoke = page
    .getByText(name, { exact: true })
    .locator('../..')
    .getByRole('button', { name: 'Revoke' });
  await expect(revoke).toBeDisabled();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(revoke).toBeEnabled();
  const op = page.getByRole('combobox', { name: 'Operation' });
  await op.scrollIntoViewIfNeeded();
  await expect(
    page.locator('pre').filter({ hasText: '"operationId": "createDashboard"' }),
  ).toBeVisible();
  await runExample(page, secret);
  await page.goto('/docs/integrations/rest');
  await revoke.click();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  expect(
    (
      await page.request.get('/v1/dashboards', { headers: { authorization: 'Bearer ' + secret } })
    ).status(),
  ).toBe(401);
});

test('open a report created by the published example with a signed OAuth access token', async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboards', level: 1 })).toBeVisible();
  const issuer = new URL(page.url());
  issuer.port = String(Number(issuer.port) + 1);
  const token = await page.request.get(new URL('/test-access-token', issuer).href);
  await runExample(page, await token.text());
});

async function runExample(page: Page, secret: string) {
  const example = readFileSync('src/docs/rest.md', 'utf8').split('```js\n')[1].split('```')[0];
  const output = execFileSync(process.execPath, ['--input-type=module', '-'], {
    input: example,
    env: { BASE: new URL(page.url()).origin, TOKEN: secret, RUN_ID: crypto.randomUUID() },
    encoding: 'utf8',
  });
  const [, url] = output.split(' ');
  await page.goto(url);
  await expect(page.getByText('Total revenue').first()).toBeVisible();
}

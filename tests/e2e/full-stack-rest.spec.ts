import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test, expect, type Page } from '@playwright/test';
test('issue a personal token, run the published example and revoke access', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboards', level: 1 })).toBeVisible();
  await page.goto('/docs/integrations/rest/authentication');
  const name = 'reports-' + crypto.randomUUID();

  await page.getByPlaceholder('Reporting service').fill(name);
  await page.getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Create token' }).click();
  const secret = await page
    .getByText('Copy now. This secret is shown once.')
    .locator('..')
    .locator('code')
    .innerText();
  const revoke = page
    .getByText(name, { exact: true })
    .locator('../..')
    .getByRole('button', { name: 'Revoke' });
  await expect(revoke).toBeDisabled();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(revoke).toBeEnabled();
  await runExample(page, secret);
  await page.goto('/docs/integrations/rest/authentication');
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
  const example = readFileSync('src/docs/rest.md', 'utf8')
    .split('## Build a report')[1]
    .split('```sh\n')[1]
    .split('```')[0];
  const output = execFileSync('bash', [], {
    input: example,
    env: {
      PATH: process.env.PATH,
      BASE: new URL(page.url()).origin,
      TOKEN: secret,
      RUN_ID: crypto.randomUUID(),
    },
    encoding: 'utf8',
  });
  await page.goto(output.trim());
  const scorecard = page.locator('[data-widget-id]').filter({ hasText: 'Total revenue' }).first();
  await expect(scorecard.getByText('51', { exact: true })).toBeVisible();
}

test('browse the REST reference and reopen a nested request schema', async ({ page }) => {
  await page.goto('/docs/integrations/rest');
  await expect(page.locator('code.language-sh .hljs-comment').first()).toContainText('Check which');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  const nav = page.getByRole('list', { name: 'Articles' });
  await nav.locator('summary').filter({ hasText: 'Dashboards' }).click();
  await nav.getByRole('link', { name: 'Create a dashboard' }).click();
  await expect(page).toHaveURL('/docs/integrations/rest/createDashboard');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Create a dashboard' })).toBeVisible();
  await expect(page.getByText('Idempotency-Key', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /pages/ }).click();
  await expect(page.getByRole('button', { name: /widgets/ })).toBeVisible();
  await nav.getByRole('link', { name: 'List dashboards' }).click();
  await expect(page.getByRole('heading', { name: 'Query parameters' })).toBeVisible();
  await expect(page.getByText('limit', { exact: true })).toBeVisible();
});

test('the authentication guide remains readable without personal tokens', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('heading', { name: 'Dashboards', level: 1 }).waitFor();
  await page.route('**/api/personal-tokens', (route) => route.fulfill({ status: 404 }));
  await page.goto('/docs/integrations/rest');
  const request = page.waitForResponse('**/api/personal-tokens');
  await page
    .getByRole('article')
    .getByRole('link', { name: 'Authentication', exact: true })
    .click();
  await request;
  const guide = page.getByRole('article');
  await expect(guide.getByText('Loading tokens…')).toHaveCount(0);
  await expect(guide.getByText(/Personal tokens are disabled|Could not manage tokens/)).toHaveCount(
    0,
  );
  await expect(guide.getByRole('heading', { name: 'Create a token' })).toBeVisible();
  await expect(guide.getByRole('img')).toHaveCount(3);
  for (const image of await guide.getByRole('img').all()) {
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
  }
});

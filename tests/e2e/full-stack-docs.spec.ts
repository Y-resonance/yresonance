import { expect, test } from '@playwright/test';

test('self-hosted docs are readable without an OIDC session', async ({ request }) => {
  const page = await request.get('/docs', { headers: { Accept: 'text/html' }, maxRedirects: 0 });
  expect(page.status()).toBe(200);
  expect(await page.text()).toContain('Your first dashboard');
});

import { expect, test } from '@playwright/test';
import { clerkCredentials, missingClerkCredentials } from './support/clerk-credentials';
import { signInWithClerk } from './support/clerk-session';
import { callApi } from './support/seed';

const credentials = clerkCredentials();

// The hosted sign-in path. Everything behind it is covered without Clerk by the full-stack suite.
test('a Clerk user signs in and the API recognises the session', async ({ page }) => {
  test.skip(!credentials, missingClerkCredentials);
  test.slow();
  await signInWithClerk(page, credentials!);

  // The app requires an active Clerk organization. A test user that has one lands on the
  // dashboard index; otherwise the workspace gate offers a membership or a new workspace.
  const index = page.getByRole('heading', { level: 1, name: 'Dashboards' });
  const gate = page.getByRole('heading', { level: 1, name: 'Choose where to continue' });
  await expect(index.or(gate)).toBeVisible({ timeout: 20_000 });
  if (await gate.isVisible()) {
    const membership = page.getByRole('button', { name: 'Continue' }).first();
    if (await membership.isVisible().catch(() => false)) await membership.click();
    else {
      await page.getByLabel('Workspace name').fill('Playwright workspace');
      await page.getByRole('button', { name: 'Create workspace' }).click();
    }
    await expect(index).toBeVisible();
  }

  await expect(callApi(page, { action: 'listDashboards' })).resolves.toBeInstanceOf(Array);
});

import { expect, test, type Locator, type Page } from '@playwright/test';
import { callApi, seedDashboard, seedDataSource, seedImpressionsDashboard } from './support/seed';

// The seeded CSV totals 445 across both regions and 320 in the north.
const TOTAL_REVENUE = '445';
const NORTH_REVENUE = '320';
const TOTAL_IMPRESSIONS = '44,500';
const NARROWED_IMPRESSIONS = '25,080';

test.describe('signed-in dashboard flow', () => {
  test('an expired session returns to the requested page after sign-in', async ({ page }) => {
    await signIn(page);
    await page.context().clearCookies();
    const login = page.waitForRequest(
      (request) => new URL(request.url()).pathname === '/auth/login',
    );
    await page.getByRole('link', { name: /Datasources/ }).click();
    expect(new URL((await login).url()).searchParams.get('returnTo')).toBe('/datasources');
    await expect(page.getByRole('heading', { name: 'Datasources', exact: true })).toBeVisible();
    await expect(page).toHaveURL('/datasources');
  });

  test('an expired Excel export returns to the same dashboard preview', async ({ page }) => {
    await signIn(page);
    const { id } = await callApi<{ id: string }>(page, {
      action: 'createDashboard',
      name: `Session ${uniqueSuffix()}`,
      dataSourceIds: [],
      timezone: 'Europe/Berlin',
    });
    const path = `/dashboards/${id}?preview=viewer`;
    await page.goto(path);
    const options = page.getByRole('button', { name: 'More export options' });
    await expect(options).toBeEnabled();
    await page.context().clearCookies();
    const login = page.waitForRequest(
      (request) => new URL(request.url()).pathname === '/auth/login',
    );
    await options.click();
    await page.getByRole('menuitem', { name: 'Export to Excel' }).click();
    expect(new URL((await login).url()).searchParams.get('returnTo')).toBe(path);
    await expect(page).toHaveURL(path);
    await expect(options).toBeEnabled();
  });

  test('an editor opens a seeded dashboard, edits it, filters it, and shares it', async ({
    page,
    browser,
  }) => {
    test.slow();
    await signIn(page);

    const suffix = uniqueSuffix();
    const source = await seedDataSource(page, `e2e-report-${suffix}`);
    const dashboard = await seedDashboard(page, `E2E dashboard ${suffix}`, source);

    await page.goto(`/dashboards/${dashboard.id}`);
    await expect(
      page.getByRole('heading', { level: 1, name: `E2E dashboard ${suffix}` }),
    ).toBeVisible();
    await expect(widget(page, 'Revenue')).toContainText(TOTAL_REVENUE, { timeout: 20_000 });

    // Rename the widget through the builder sidebar.
    await page.getByRole('button', { name: 'Edit Revenue' }).click();
    const settings = page.getByRole('complementary');
    const title = settings.getByLabel('Title', { exact: true });
    await expect(title).toHaveValue('Revenue');
    await title.fill('Revenue, verified');
    await title.blur();
    await expect(settings.getByRole('heading', { name: 'Revenue, verified' })).toBeVisible();
    await expect(widget(page, 'Revenue, verified')).toBeVisible();

    // Narrow the dashboard with its filter control and let the widget requery.
    await page.getByRole('button', { name: 'Choose Region values' }).click();
    await page.getByRole('option', { name: 'north' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Remove north' })).toBeVisible();
    await expect(widget(page, 'Revenue, verified')).toContainText(NORTH_REVENUE);

    // The edit survives a reload; control selections last for one visit.
    await page.reload();
    await expect(widget(page, 'Revenue, verified')).toContainText(TOTAL_REVENUE);
    await expect(page.getByRole('button', { name: 'Choose Region values' })).toContainText(
      'All values',
    );

    // Preview the dashboard as a viewer: the builder steps aside for the stored dashboard, and
    // the preview survives a reload because it lives in the URL.
    const viewerMode = page.getByRole('switch', { name: 'Viewer mode' });
    await viewerMode.click();
    await expect(page.getByRole('button', { name: 'Edit Revenue, verified' })).toHaveCount(0);
    await expect(page.getByText('Revenue, verified')).toBeVisible();
    await page.reload();
    await expect(viewerMode).toBeChecked();
    await expect(page.getByRole('button', { name: 'Edit Revenue, verified' })).toHaveCount(0);
    await viewerMode.click();
    await expect(page.getByRole('button', { name: 'Edit Revenue, verified' })).toBeVisible();

    // Share the dashboard and open the link without a session.
    await page.getByRole('button', { name: 'Share' }).click();
    const shareLink = page.getByRole('link', { name: /\/share\// });
    await page.getByRole('button', { name: 'Create unlisted link' }).click();
    await expect(shareLink).toBeVisible();
    // The dialog shows the absolute link so it can be pasted straight into a message.
    const shareUrl = await shareLink.innerText();
    expect(shareUrl).toMatch(/^https?:\/\/[^/]+\/share\/.+/);

    // Chromium only hands out the clipboard contents to a test that asked for the permission.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy unlisted link' }).click();
    await expect(page.getByRole('button', { name: 'Copied unlisted link' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);

    const viewer = await browser.newContext();
    try {
      const viewerPage = await viewer.newPage();
      await viewerPage.goto(shareUrl);
      await expect(
        viewerPage.getByRole('heading', { level: 1, name: `E2E dashboard ${suffix}` }),
      ).toBeVisible();
      await expect(viewerPage.getByText(TOTAL_REVENUE)).toBeVisible();
      await expect(viewerPage.getByText('Revenue, verified')).toBeVisible();
      // Viewers get the stored dashboard, never the builder.
      await expect(viewerPage.getByRole('button', { name: 'Share' })).toHaveCount(0);
      await expect(viewerPage.getByRole('button', { name: /^Edit / })).toHaveCount(0);
    } finally {
      await viewer.close();
    }
  });

  test('the overview creates, renames, shares, and deletes a dashboard', async ({
    page,
    browser,
  }) => {
    test.slow();
    await signIn(page);
    const name = `E2E overview ${uniqueSuffix()}`;
    await page.getByRole('button', { name: 'New dashboard', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'New dashboard' });
    await createDialog.getByLabel('Name', { exact: true }).fill(name);
    await createDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(createDialog).toBeHidden();
    await page.getByRole('button', { name: 'New dashboard', exact: true }).click();
    await expect(createDialog.getByLabel('Name', { exact: true })).toHaveValue('');
    await createDialog.getByLabel('Name', { exact: true }).fill(name);
    await createDialog.getByRole('button', { name: 'Create', exact: true }).click();
    // Creation triggers a full navigation. Let the document load before timing hydration.
    await page.waitForURL('**/dashboards/dash_*');
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
    await page.goto('/');

    let row = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
    await row.getByRole('button', { name: 'Rename', exact: true }).click();
    const renameDialog = page.getByRole('dialog', { name: 'Rename dashboard' });
    const renamed = `${name} renamed`;
    await renameDialog.getByLabel('Name', { exact: true }).fill(renamed);
    await renameDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('link', { name: renamed, exact: true })).toBeVisible();
    await page.reload();
    row = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: renamed, exact: true }) });
    await row.getByRole('button', { name: 'Share', exact: true }).click();
    const sharing = page.getByRole('dialog', { name: 'Share dashboard' });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await sharing.getByRole('button', { name: 'Create unlisted link' }).click();
    const shareLink = sharing.getByRole('link', { name: /\/share\// });
    await expect(shareLink).toBeVisible();
    const shareUrl = await shareLink.innerText();
    await expect(page.getByText('Unlisted link created and copied to clipboard.')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await sharing.getByRole('button', { name: 'Copy unlisted link' }).click();
    await expect(sharing.getByRole('button', { name: 'Copied unlisted link' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shareUrl);
    await page.keyboard.press('Escape');
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    const deletion = page.getByRole('dialog', { name: 'Delete dashboard?' });
    await deletion.getByRole('button', { name: 'Cancel' }).click();
    await expect(row).toBeVisible();

    const viewer = await browser.newContext();
    try {
      const viewerPage = await viewer.newPage();
      await viewerPage.goto(shareUrl);
      await expect(
        viewerPage.getByRole('heading', { level: 1, name: renamed, exact: true }),
      ).toBeVisible();
      await row.getByRole('button', { name: 'Delete', exact: true }).click();
      await deletion.getByRole('button', { name: 'Delete dashboard', exact: true }).click();
      await expect(row).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole('link', { name: renamed, exact: true })).toHaveCount(0);
      await viewerPage.reload();
      await expect(
        viewerPage.getByText('This share link is invalid or has been revoked.'),
      ).toBeVisible();
    } finally {
      await viewer.close();
    }
  });

  test('an impressions dashboard shows the total calculated from its uploaded CSV', async ({
    page,
  }) => {
    test.slow();
    await signIn(page);

    const suffix = uniqueSuffix();
    const source = await seedDataSource(page, `e2e-impressions-${suffix}`);
    expect(source.fields.find((field) => field.columnName === 'Date')).toMatchObject({
      role: 'dimension',
      semanticType: 'date',
    });
    const dashboard = await seedImpressionsDashboard(page, `E2E impressions ${suffix}`, source);

    await page.goto(`/dashboards/${dashboard.id}`);
    const scorecard = widget(page, 'Impressions');
    const line = widget(page, 'Impressions over time');
    await expect(scorecard.getByText(TOTAL_IMPRESSIONS, { exact: true })).toBeVisible();
    await line.scrollIntoViewIfNeeded();
    await expect(line.getByRole('img', { name: 'Impressions over time chart' })).toBeVisible({
      timeout: 45_000,
    });
    await expect(line.getByText('No rows for this date range.')).toHaveCount(0);

    await page.getByRole('button', { name: 'Choose date range' }).click();
    await page
      .getByRole('region', { name: 'Start date' })
      .getByRole('button', { name: /January 6th, 2026/u })
      .click();
    await page
      .getByRole('region', { name: 'End date' })
      .getByRole('button', { name: /January 7th, 2026/u })
      .click();
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(scorecard.getByText(NARROWED_IMPRESSIONS, { exact: true })).toBeVisible();
    await line.scrollIntoViewIfNeeded();
    await expect(line.getByText('Jan 6', { exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(line.getByText('Jan 7', { exact: true })).toBeVisible();
  });
});

// Names stay unique when parallel tests start in the same millisecond.
const uniqueSuffix = () => crypto.randomUUID().slice(0, 8);

/** The builder item holding the widget with this title. */
function widget(page: Page, title: string): Locator {
  return page
    .locator('[data-widget-id]')
    .filter({ has: page.getByRole('button', { name: `Edit ${title}`, exact: true }) });
}

/**
 * Signs in through the stand-in OIDC provider, which answers without a prompt: a signed-out
 * visit goes to the login, the provider and back to the dashboard index.
 */
async function signIn(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboards' })).toBeVisible({
    timeout: 20_000,
  });
}

import { expect } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi, dataSourceId } from './support/yresonance-api';
import type { CatalogueSettings } from '#/domain/metric-catalogue';
test('a default catalogue previews before registration and accepts a local override', async ({
  page,
}) => {
  await mockYresonanceApi(page);
  const catalogue = {
    id: 'social',
    name: 'Paid Social',
    fields: [{ canonicalName: 'campaign_name', description: 'Campaign' }],
    metrics: [
      {
        name: 'CTR',
        canonicalName: 'ctr',
        semanticType: 'ratio' as const,
        expression: 'sum(clicks) / sum(impressions)',
        description: 'Click-through rate',
      },
    ],
  };
  const settings: CatalogueSettings = {
    catalogues: [catalogue],
    defaultId: catalogue.id,
    revision: 1,
  };
  const registrations: unknown[] = [];
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'listMetricCatalogues')
      return route.fulfill({ json: { ok: true, data: settings } });
    if (request.action !== 'registerDatasource') return route.fallback();
    if (!request.previewOnly) registrations.push(request.definitions);
    await route.fulfill({
      json: {
        ok: true,
        data: request.previewOnly
          ? {
              columns: ['CampaignName', 'clicks', 'impressions'],
              changes: [
                'Changed CampaignName · description = Campaign',
                'Added CTR · sum(clicks) / sum(impressions)',
                'Skipped spend · missing field',
                'Skipped CPM · Unknown formula field spend.',
              ],
              definitions: catalogue,
            }
          : { id: dataSourceId },
      },
    });
  });
  await page.goto('/datasources/new?provider=clickhouse-external');
  await expect(page.getByLabel('Metric catalogue')).toContainText('Paid Social');
  for (const [label, value] of Object.entries({
    Host: 'analytics.example.com',
    Username: 'reader',
    Name: 'Paid social',
    Database: 'reporting',
    Table: 'campaigns',
  }))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Preview catalogue' }).click();
  await expect(page.getByText(/Skipped CPM/)).toBeVisible();
  expect(registrations).toHaveLength(0);
  await page.getByLabel('Description for campaign_name').fill('Local campaign name');

  await page.getByRole('button', { name: 'Create datasource' }).click();
  await expect(page).toHaveURL(/datasources\/src_reporting$/);
  expect(registrations).toMatchObject([
    { fields: [{ description: 'Local campaign name' }], metrics: [{ name: 'CTR' }] },
  ]);
});

test('field help follows keyboard focus across pills and picker options', async ({ page }) => {
  const state = await mockYresonanceApi(page);
  Object.assign(
    state.source.fields.find((f) => f.id === 'f_spend')!,
    { description: 'Spend before tax' },
  );
  state.source.libraryMetrics.push({
    id: 'm_sales',
    dataSourceId,
    canonicalName: 'sales',
    name: 'Sales',
    description: 'Net sales',
    expression: 'sum(media_cost)',
    semanticType: 'currency',
  });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const pill = page.getByRole('complementary').getByRole('button', { name: 'Media cost' });
  await page.keyboard.press('Tab');
  await pill.focus();
  await expect(page.locator('[data-slot=tooltip-content][data-open]')).toContainText(
    'Spend before tax',
  );
  await page.keyboard.press('Enter');
  await page.getByPlaceholder('Search metric...').fill('Sales');
  await expect(page.locator('[data-slot=tooltip-content][data-open]')).toContainText('Net sales');
  await expect(page.locator('[data-slot=tooltip-content][data-open]')).toContainText(
    'sum(media_cost)',
  );
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('complementary').getByRole('button', { name: 'Sales' }),
  ).toBeVisible();
});

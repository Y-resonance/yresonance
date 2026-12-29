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
    fields: [
      { canonicalName: 'campaign_name', description: 'Campaign' },
      { canonicalName: 'clicks', semanticType: 'count' as const },
    ],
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
  const inspection = Promise.withResolvers<void>();
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'listMetricCatalogues')
      return route.fulfill({ json: { ok: true, data: settings } });
    if (request.action !== 'registerDatasource') return route.fallback();
    if (request.previewOnly) await inspection.promise;
    if (!request.previewOnly) {
      registrations.push(request.definitions);
      if (registrations.length <= 2)
        return route.fulfill({
          status: 409,
          json: {
            ok: false,
            error: { code: 'datasource_name_taken', message: 'Name unavailable' },
          },
        });
    }
    if (
      request.previewOnly &&
      request.definitions.fields.length === 1 &&
      request.definitions.metrics[0]?.expression.startsWith('sum')
    )
      return route.fulfill({
        json: {
          ok: true,
          data: {
            columns: ['CampaignName', 'clicks', 'impressions'],
            changes: ['Skipped Local CTR · sum expects number values'],
            definitions: { fields: request.definitions.fields, metrics: [] },
          },
        },
      });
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
              definitions: request.definitions,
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
  await expect(page.getByLabel('Metric catalogue')).toBeDisabled();
  inspection.resolve();
  await expect(page.getByText(/Skipped CPM/)).toBeVisible();
  expect(registrations).toHaveLength(0);
  await page.getByLabel('Description for campaign_name').fill('Local campaign name');

  await page.getByLabel('Metric name', { exact: true }).fill('Local CTR');
  await page.getByRole('button', { name: 'Remove clicks' }).click();
  await page.getByRole('button', { name: 'Check changes' }).click();
  await expect(page.getByText(/Skipped Local CTR/)).toBeVisible();
  await expect(page.getByLabel('Aggregate formula')).toHaveValue('sum(clicks) / sum(impressions)');
  await page.getByLabel('Aggregate formula').fill('count(clicks) / sum(impressions)');
  await page.getByRole('button', { name: 'Check changes' }).click();
  await page.getByRole('button', { name: 'Create datasource' }).click();
  await expect(page.getByText('Name unavailable').first()).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Paid Social 2');
  await page.getByRole('button', { name: 'Preview catalogue' }).click();
  await expect(page.getByLabel('Metric name', { exact: true })).toHaveValue('Local CTR');
  await expect(page.getByLabel('Description for campaign_name')).toHaveValue('Local campaign name');
  await page.getByRole('button', { name: 'Remove Local CTR' }).click();
  await page.getByRole('button', { name: 'Check changes' }).click();
  await page.getByRole('button', { name: 'Create datasource' }).click();
  await page.getByLabel('Table', { exact: true }).fill('other_campaigns');
  await page.getByRole('button', { name: 'Preview catalogue' }).click();
  await expect(page.getByLabel('Metric name', { exact: true })).toHaveValue('CTR');
  await expect(page.getByLabel('Description for campaign_name')).toHaveValue('Campaign');
  await page.getByRole('button', { name: 'Create datasource' }).click();
  await expect(page).toHaveURL(/datasources\/src_reporting$/);
  expect(registrations).toMatchObject([
    {
      fields: [{ description: 'Local campaign name' }],
      metrics: [
        { name: 'Local CTR', canonicalName: 'ctr', expression: 'count(clicks) / sum(impressions)' },
      ],
    },
    { fields: [{ description: 'Local campaign name' }], metrics: [] },
    { fields: catalogue.fields, metrics: catalogue.metrics },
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
    name: ' Sales',
    description: 'Net sales',
    expression: 'sum(media_cost)',
    semanticType: 'currency',
  });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const pill = page.getByRole('complementary').getByRole('button', { name: 'Media cost' });
  await page.keyboard.press('Tab');
  await pill.focus();
  await expect(pill).toHaveAccessibleDescription('Spend before tax');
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

test('a failed catalogue read allows file registration and an expired upload can be replaced', async ({
  page,
}) => {
  await mockYresonanceApi(page);
  let uploads = 0;
  await page.route('**/staged-file', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    switch (request.action) {
      case 'listMetricCatalogues':
        return route.fulfill({
          status: 500,
          json: { ok: false, error: { code: 'unavailable', message: 'Unavailable' } },
        });
      case 'prepareDatasourceUpload':
        uploads++;
        return route.fulfill({
          json: {
            ok: true,
            data: {
              key: 'file-' + uploads + '.csv',
              uploadUrl: '/staged-file',
              cleanupToken: 'token-' + uploads,
            },
          },
        });
      case 'trackDatasourceUpload':
        return route.fulfill({ json: { ok: true, data: {} } });
      case 'registerDatasource':
        if (request.cleanupToken === 'token-1')
          return route.fulfill({
            status: 403,
            json: { ok: false, error: { code: 'invalid_cleanup_token', message: 'Expired' } },
          });
        return route.fulfill({ json: { ok: true, data: { id: dataSourceId } } });
      default:
        return route.fallback();
    }
  });
  await page.goto('/datasources/new?provider=duckdb-file');
  await page.getByLabel('File', { exact: true }).setInputFiles({
    name: 'report.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('amount\n42\n'),
  });
  await expect(page.getByText(/Continue without one/)).toBeVisible();
  const submit = page.getByRole('button', { name: 'Upload and connect' });
  await submit.click();
  await expect(page.getByText(/This upload is no longer available/)).toBeVisible();
  await submit.click();
  await expect(page).toHaveURL(/datasources\/src_reporting$/);
  expect(uploads).toBe(2);
});

test('editing a datasource metric description preserves a stored date type', async ({ page }) => {
  const state = await mockYresonanceApi(page);
  state.source.libraryMetrics.push({
    id: 'm_first',
    dataSourceId,
    canonicalName: 'first_day',
    name: 'First day',
    description: null,
    expression: 'min(date_start)',
    semanticType: 'date',
  });
  await page.route('**/api/yresonance', (route) =>
    route.request().postDataJSON().action === 'upsertLibraryMetric'
      ? route.fulfill({ json: { ok: true, data: {} } })
      : route.fallback(),
  );
  await page.goto('/datasources/' + dataSourceId);
  await page.getByRole('button', { name: 'Edit First day' }).click();
  await page.getByLabel('Metric description').fill('Earliest reporting day');
  const saved = page.waitForRequest((r) => r.postDataJSON()?.action === 'upsertLibraryMetric');
  await page.getByRole('button', { name: 'Save metric' }).click();
  expect((await saved).postDataJSON()).toMatchObject({
    semanticType: 'date',
    description: 'Earliest reporting day',
  });
});

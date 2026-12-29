import { test } from './support/ui-test';
import { expect, type Page, type Route } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

async function openCalculatedMetric(page: Page) {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await expect(settings.getByRole('heading', { name: 'Campaigns' })).toBeVisible();

  // Raw fields carry their value type, calculated ones carry fx.
  await settings.getByRole('button', { name: 'Media cost' }).click();
  await expect(page.getByRole('option', { name: '123 Media cost' })).toBeVisible();
  await page.getByRole('option', { name: 'fx VTR' }).click();

  await settings.getByRole('button', { name: 'Edit formula for metric 1' }).click();
  await expect(page.getByRole('heading', { name: 'Edit VTR' })).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('impressions / 100');
  await expect(page.getByLabel('Type', { exact: true })).toContainText('Percent (0.125 → 12.5%)');
}

test('renaming a calculated metric preserves its type and aggregation', async ({ page }) => {
  await openCalculatedMetric(page);
  await page.getByLabel('Name', { exact: true }).fill('View-through rate');
  await expect(page.getByRole('button', { name: 'Save field' })).toBeEnabled();
  const saved = page.waitForRequest(
    (request) => request.postDataJSON()?.action === 'upsertCalculatedField',
  );
  await page.getByRole('button', { name: 'Save field' }).click();
  expect((await saved).postDataJSON()).toMatchObject({
    name: 'View-through rate',
    role: 'metric',
    semanticType: 'ratio',
    defaultAggregation: 'average',
  });
});

for (const outcome of ['success', 'error']) {
  test(`editing a formula ignores a late preview ${outcome}`, async ({ page }) => {
    await openCalculatedMetric(page);
    const pending = Promise.withResolvers<Route>();
    await page.route('**/api/yresonance', async (route) => {
      const input = route.request().postDataJSON();
      if (input.action !== 'previewCalculatedFieldValues') return route.fallback();
      if (input.expression === 'impressions / 100') return pending.resolve(route);
      await route.fulfill({ json: { ok: true, data: { values: [456] } } });
    });

    const preview = page.getByRole('button', { name: 'Preview values' });
    await preview.click();
    const previous = await pending.promise;
    await page.locator('.cm-content').fill('impressions / 200');
    await preview.click();
    const values = page.getByText('456', { exact: true });
    await expect(values).toBeVisible();

    const finished = page.waitForEvent(
      'requestfinished',
      (request) => request === previous.request(),
    );
    await previous.fulfill({
      json:
        outcome === 'success'
          ? { ok: true, data: { values: [123] } }
          : { ok: false, error: { code: 'preview_failed', message: 'Old preview failed' } },
    });
    await finished;
    await expect(values).toBeVisible();
    await expect(page.getByText('Old preview failed')).toBeHidden();
  });
}

test('a custom metric is written and re-opened in the aggregate formula editor', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Add metric' }).click();
  await page.getByPlaceholder('Search add metric...').fill('View rate');
  await expect(page.getByText('No matching field.')).toBeVisible();
  await page.getByRole('button', { name: 'Add custom metric' }).click();

  await expect(page.getByRole('heading', { name: 'Add custom metric' })).toBeVisible();
  const format = page.getByLabel('Format', { exact: true });
  await expect(format).toContainText('Number');
  await format.click();
  await page.getByRole('option', { name: /^Percent/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('View rate');
  await page.getByRole('button', { name: 'Portable formula' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.type('sum(impressions) / 100000');
  await page.getByText('Save to workspace library').click();

  const save = page.getByRole('button', { name: 'Add metric' });
  await expect(save).toBeEnabled();
  await save.click();

  await expect
    .poll(() => {
      const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
      return widget?.definition.type === 'table' ? widget.definition.metrics.at(-1)?.source : null;
    })
    .toMatchObject({ kind: 'expression', expression: 'sum(impressions) / 100000' });
  expect(state.source.libraryMetrics).toContainEqual(
    expect.objectContaining({
      name: 'View rate',
      semanticType: 'ratio',
      expression: 'sum(impressions) / 100000',
    }),
  );

  // The saved expression comes back into the same editor instead of a bare textarea.
  await settings.getByRole('button', { name: 'Edit formula for metric 2' }).click();
  await expect(page.getByRole('heading', { name: 'Edit custom metric' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Portable formula' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(format).toContainText('Percent');
  await expect(page.locator('.cm-content')).toContainText('sum(impressions) / 100000');
});

test('formula text stays readable across dark and light theme changes', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  await page.getByRole('complementary').getByRole('button', { name: 'Media cost' }).click();
  await page.getByRole('option', { name: 'fx VTR' }).click();
  await page.getByRole('button', { name: 'Edit formula for metric 1' }).click();
  const formula = page.locator('.cm-content');
  await expect(formula).toContainText('impressions / 100');

  for (const dark of [true, false, true]) {
    // The application owns this class outside React, including while a dialog is open.
    await page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), dark);
    await expect
      .poll(() =>
        formula.evaluate((content) => {
          const luminance = (color: string) => {
            const channels = color
              .match(/\d+/gu)!
              .slice(0, 3)
              .map(Number)
              .map((value) => {
                const channel = value / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
              });
            return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
          };
          const background = luminance(
            getComputedStyle(content.closest('.cm-editor')!).backgroundColor,
          );
          return Math.min(
            ...[content, ...content.querySelectorAll('span')].map((element) => {
              const foreground = luminance(getComputedStyle(element).color);
              return (
                (Math.max(foreground, background) + 0.05) /
                (Math.min(foreground, background) + 0.05)
              );
            }),
          );
        }),
      )
      .toBeGreaterThanOrEqual(4.5);
    await expect(formula).toContainText('impressions / 100');
  }
});

test('native metric validation errors prevent saving and recover after editing', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.route('**/api/yresonance', async (route) => {
    const input = route.request().postDataJSON();
    if (
      input.action === 'validateMetricExpression' &&
      input.expression.includes('unknown_function')
    ) {
      await route.fulfill({
        json: {
          ok: true,
          data: { valid: false, error: { message: 'Unknown SQL function.', from: 0, to: 16 } },
        },
      });
    } else await route.fallback();
  });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Media cost', exact: true }).click();
  await page.getByRole('button', { name: 'Add custom metric' }).click();
  const native = page.getByRole('button', { name: 'DuckDB SQL' });
  await expect(native).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Format', { exact: true }).click();
  await page.getByRole('option', { name: /^Percent/ }).click();
  const formula = page.locator('.cm-content');
  await formula.fill('unknown_function(sum({{media_cost}}))');
  await expect(page.getByText('Unknown SQL function.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add metric', exact: true })).toBeDisabled();
  await formula.fill('sum(');
  await page.getByRole('dialog').getByRole('button', { name: 'Media cost media_cost' }).click();
  await page.keyboard.type(')');
  await expect(formula).toHaveText('sum({{media_cost}})');
  await page.getByText('Save to workspace library').click();
  await expect(page.getByRole('button', { name: 'Add metric', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Add metric', exact: true }).click();
  await expect
    .poll(() => state.source.libraryMetrics.at(-1))
    .toMatchObject({
      expression: 'sum({{media_cost}})',
      formulaDialect: 'duckdb',
      semanticType: 'ratio',
    });
  await settings.getByRole('button', { name: 'Edit formula for metric 1' }).click();
  await expect(native).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Format', { exact: true })).toContainText('Percent');
  await expect(formula).toHaveText('sum({{media_cost}})');
});

test('a numeric custom dimension is added to the table and can be reopened', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Campaigns' }).click();
  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Add dimension' }).click();
  await page.getByRole('button', { name: 'Add custom dimension' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Impressions in hundreds');
  await page.getByRole('button', { name: 'Portable formula' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.type('impressions / 100');
  const releaseSave = Promise.withResolvers<void>();
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON()?.action === 'upsertCalculatedField')
      await releaseSave.promise;
    await route.fallback();
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add dimension' }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  releaseSave.resolve();

  await expect
    .poll(() => {
      const widget = state.dashboard.pages[0].widgets.find((item) => item.id === 'w_campaigns');
      return widget?.definition.type === 'table' ? widget.definition.dimensions : null;
    })
    .toEqual([{ fieldId: 'f_campaign' }, { fieldId: expect.stringMatching(/^calc_/) }]);
  await settings.getByRole('button', { name: 'Edit formula for dimension 2' }).click();
  await expect(page.getByRole('heading', { name: 'Edit Impressions in hundreds' })).toBeVisible();
  await expect(page.getByLabel('Role', { exact: true })).toContainText('dimension');
  await expect(page.locator('.cm-content')).toContainText('impressions / 100');
});

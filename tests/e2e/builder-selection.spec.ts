import { test } from './support/ui-test';
import { expect, type Page } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

/** Clicks empty grid space near the bottom-left of the canvas, below every widget. */
async function clickCanvasBackground(page: Page) {
  const grid = page.locator('.react-grid-layout');
  const box = (await grid.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height - 20);
}

test('the inspector releases the widget on Escape and on a canvas click', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const settings = page.getByRole('complementary');
  const hint = settings.getByText('Select a widget to edit it.');
  const spendSettings = settings.getByRole('heading', { name: 'Media spend' });
  await expect(hint).toBeVisible();

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await expect(spendSettings).toBeVisible();

  // Working inside the inspector keeps the widget selected.
  await settings.getByLabel('Title', { exact: true }).click();
  await expect(spendSettings).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(hint).toBeVisible();

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await expect(spendSettings).toBeVisible();
  await clickCanvasBackground(page);
  await expect(hint).toBeVisible();
});

// Escape is layered: the confirm dialog claims it before the canvas selection does.
test('Escape closes the remove dialog before it clears the selection', async ({ page }) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  const settings = page.getByRole('complementary');
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();

  await page.getByRole('button', { name: 'Remove Media spend' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();
});

test('finishing a widget drag keeps the widget selected', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const card = page.locator('.react-grid-item').filter({ hasText: 'Media spend' });
  await card.hover();
  const handle = card.locator('.widget-drag-handle');
  await handle.click();
  const settings = page.getByRole('complementary');
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();

  await card.hover();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 200, { steps: 12 });
  await page.mouse.up();

  await expect
    .poll(
      () => state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_spend')?.layout.x,
    )
    .toBeGreaterThan(0);
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();
});

test('shift-clicked widgets move together by drag and arrow keys', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  const placement = (id: string) =>
    state.dashboard.pages[0].widgets.find((widget) => widget.id === id)?.layout;

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click({ modifiers: ['Shift'] });
  const settings = page.getByRole('complementary');
  await expect(settings.getByRole('heading', { name: '2 widgets selected' })).toBeVisible();

  // Dragging one of them carries the other along by the same rows.
  const card = page.locator('.react-grid-item').filter({ hasText: 'Media spend' });
  await card.hover();
  const box = (await card.locator('.widget-drag-handle').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 200, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => placement('w_spend')?.y).toBeGreaterThan(2);
  const moved = placement('w_spend')!.y - 2;
  expect(placement('w_campaigns')).toEqual({ x: 4, y: 2 + moved, width: 8, height: 5 });
  await expect(settings.getByRole('heading', { name: '2 widgets selected' })).toBeVisible();

  // Campaigns already touches the right edge, so the group stays put; up moves both one row.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => placement('w_spend')?.y).toBe(1 + moved);
  expect(placement('w_spend')?.x).toBe(0);
  expect(placement('w_campaigns')).toEqual({ x: 4, y: 1 + moved, width: 8, height: 5 });
});

test('Delete removes every selected widget after one confirmation', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  const confirmation = page.getByRole('dialog');
  await expect(confirmation.getByText('Remove 2 widgets?')).toBeVisible();
  await confirmation.getByRole('button', { name: 'Remove 2 widgets' }).click();

  await expect(confirmation).toBeHidden();
  expect(state.dashboard.pages[0].widgets.map((widget) => widget.id)).toEqual([
    'w_date',
    'w_platform',
  ]);
});

test('retrying a partly failed bulk remove only removes what is left', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  let failCampaigns = true;
  await page.route('**/api/yresonance', async (route) => {
    const request = route.request().postDataJSON();
    if (request.action === 'removeWidget' && request.widgetId === 'w_campaigns' && failCampaigns) {
      failCampaigns = false;
      return route.fulfill({
        status: 500,
        json: { ok: false, error: { code: 'internal', message: 'Try again.' } },
      });
    }
    return route.fallback();
  });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.getByRole('button', { name: 'Edit Campaigns' }).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Delete');
  const confirmation = page.getByRole('dialog');
  await confirmation.getByRole('button', { name: 'Remove 2 widgets' }).click();

  // Media spend is gone; the dialog keeps only Campaigns for the retry.
  const retry = confirmation.getByRole('button', { name: 'Remove widget' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(confirmation).toBeHidden();
  expect(state.dashboard.pages[0].widgets.map((widget) => widget.id)).toEqual([
    'w_date',
    'w_platform',
  ]);
});

test('a widget resizes from anywhere along its border', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const card = page.locator('.react-grid-item').filter({ hasText: 'Campaigns' });
  const cardBox = (await card.boundingBox())!;
  const bottomEdge = card.locator('.react-resizable-handle-s');
  const edgeBox = (await bottomEdge.boundingBox())!;

  expect(edgeBox.width).toBeGreaterThan(cardBox.width * 0.8);

  // Start near the left side, well away from the old centered handle.
  await page.mouse.move(edgeBox.x + 24, edgeBox.y + edgeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(edgeBox.x + 24, edgeBox.y + edgeBox.height / 2 + 70, { steps: 12 });
  await page.mouse.up();

  await expect
    .poll(
      () =>
        state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_campaigns')?.layout
          .height,
    )
    .toBeGreaterThan(5);
});

test('growing a widget pushes the widgets it covers down', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const bottomEdge = page
    .locator('.react-grid-item')
    .filter({ hasText: 'Date range' })
    .locator('.react-resizable-handle-s');
  const edgeBox = (await bottomEdge.boundingBox())!;
  await page.mouse.move(edgeBox.x + edgeBox.width / 2, edgeBox.y + edgeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(edgeBox.x + edgeBox.width / 2, edgeBox.y + edgeBox.height / 2 + 130, {
    steps: 12,
  });
  await page.mouse.up();

  const rowOf = (id: string) =>
    state.dashboard.pages[0].widgets.find((widget) => widget.id === id)!.layout.y;
  await expect.poll(() => rowOf('w_spend')).toBe(4);
  // Widgets beside the grown one keep their rows.
  expect(rowOf('w_platform')).toBe(0);
  expect(rowOf('w_campaigns')).toBe(2);
});

test('a control widget can be resized to one row', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const dateControl = state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_date')!;
  dateControl.layout = { ...dateControl.layout, y: 7 };

  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const control = page.locator('.react-grid-item').filter({ hasText: 'Date range' });
  const bottomEdge = control.locator('.react-resizable-handle-s');
  const edgeBox = (await bottomEdge.boundingBox())!;

  await page.mouse.move(edgeBox.x + edgeBox.width / 2, edgeBox.y + edgeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(edgeBox.x + edgeBox.width / 2, edgeBox.y + edgeBox.height / 2 - 70, {
    steps: 12,
  });
  await page.mouse.up();

  await expect
    .poll(
      () =>
        state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_date')?.layout.height,
    )
    .toBe(1);
});

// A title takes the whole first row, so only untitled images (logos, banners) go down to one.
test('an untitled image widget can be resized to one row, a titled one to two', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.dashboard.pages[0].widgets.push(
    {
      id: 'w_logo',
      layout: { x: 0, y: 7, width: 4, height: 3 },
      definition: { type: 'image', fit: 'contain' },
      definitionHash: 'hash_logo',
    },
    {
      id: 'w_titled',
      layout: { x: 4, y: 7, width: 4, height: 3 },
      definition: { type: 'image', fit: 'contain', title: 'Partner' },
      definitionHash: 'hash_titled',
    },
  );
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const height = (id: string) =>
    state.dashboard.pages[0].widgets.find((widget) => widget.id === id)?.layout.height;
  for (const [id, expected] of [
    ['w_logo', 1],
    ['w_titled', 2],
  ] as const) {
    const image = page.locator(`[data-widget-id="${id}"]`);
    const imageBox = (await image.boundingBox())!;
    const handle = (await image.locator('.react-resizable-handle-s').boundingBox())!;
    // Grab near the left end: the canvas row control sits under the middle of the bottom edge.
    const fromX = handle.x + 24;
    await page.mouse.move(fromX, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(fromX, imageBox.y + 20, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => height(id)).toBe(expected);
  }
});

test('a text widget can be resized to a single cell', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.dashboard.pages[0].widgets.push({
    id: 'w_label',
    layout: { x: 0, y: 7, width: 4, height: 3 },
    definition: { type: 'text', content: { schemaVersion: 'markdown-v1', document: 'Q3' } },
    definitionHash: 'hash_label',
  });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const label = page.locator('[data-widget-id="w_label"]');
  const labelBox = (await label.boundingBox())!;
  const layout = () =>
    state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_label')?.layout;
  // Pulls each edge back into the widget's first cell, one saved resize at a time.
  for (const [edge, toX, toY, expected] of [
    ['s', undefined, labelBox.y + 20, { width: 4, height: 1 }],
    ['e', labelBox.x + 20, undefined, { width: 1, height: 1 }],
  ] as const) {
    const handle = (await label.locator(`.react-resizable-handle-${edge}`).boundingBox())!;
    const fromX = handle.x + handle.width / 2;
    const fromY = handle.y + handle.height / 2;
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();
    await page.mouse.move(toX ?? fromX, toY ?? fromY, { steps: 12 });
    await page.mouse.up();
    await expect.poll(layout).toMatchObject(expected);
  }
  await expect(label).toContainText('Q3');
});

test('the toolbar adds a widget while another one is being edited', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  const settings = page.getByRole('complementary');
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();

  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('button', { name: 'Add Scorecard' }).click();

  await expect
    .poll(
      () =>
        state.dashboard.pages[0].widgets.filter((widget) => widget.id.startsWith('w_added')).length,
    )
    .toBe(1);
  // Adding hands the inspector to the new widget instead of dropping back to the empty state.
  await expect(settings.getByRole('heading', { name: 'New scorecard' })).toBeVisible();
  await expect(settings.getByText('Select a widget to edit it.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add Scorecard' })).toHaveCount(0);
});

test('a widget can be added from the bottom of a long canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const addWidget = page.getByRole('button', { name: 'Add widget' });
  const startTop = (await addWidget.boundingBox())!.y;
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(startTop);
  const scrollY = await page.evaluate(() => window.scrollY);

  await expect(addWidget).toBeInViewport();
  await addWidget.click();
  // Clicking must not have needed Playwright to scroll the button back into view.
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await page.getByRole('button', { name: 'Add Scorecard' }).click();

  await expect
    .poll(
      () =>
        state.dashboard.pages[0].widgets.filter((widget) => widget.id.startsWith('w_added')).length,
    )
    .toBe(1);
});

// The popover has to survive the drag it starts, and stay clear of the drop target.
test('a widget dragged out of the toolbar popover lands on the grid', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Add widget' }).click();
  const row = page.getByRole('button', { name: 'Add Gauge' }).locator('xpath=..');
  const source = (await row.boundingBox())!;
  const grid = page.locator('.react-grid-layout');
  const box = (await grid.boundingBox())!;

  await page.mouse.move(source.x + 10, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 200, box.y + box.height - 60, { steps: 20 });
  await page.mouse.move(box.x + box.width - 180, box.y + box.height - 50, { steps: 10 });
  await page.mouse.up();

  await expect
    .poll(() => state.dashboard.pages[0].widgets.map((widget) => widget.definition.type))
    .toContain('gauge');
  await expect(page.getByRole('button', { name: 'Add Gauge' })).toHaveCount(0);
});

test('a catalog widget dropped onto an empty canvas lands where it was dropped', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  state.dashboard.pages[0].widgets = [];
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  // The visible canvas, including the spare rows below the (absent) widgets.
  const canvas = (await page.locator('.react-grid-layout').locator('..').boundingBox())!;
  await page.getByRole('button', { name: 'Add widget' }).click();
  const source = (await page
    .getByRole('dialog')
    .locator('[draggable="true"]')
    .filter({ hasText: 'Scorecard' })
    .boundingBox())!;
  await page.mouse.move(source.x + 30, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width * 0.75, canvas.y + canvas.height / 2, {
    steps: 15,
  });
  await page.mouse.up();

  await expect.poll(() => state.dashboard.pages[0].widgets.length).toBe(1);
  await expect.poll(() => state.dashboard.pages[0].widgets[0]?.layout.x).toBeGreaterThan(5);
  // The mock appends new widgets at row 20; the layout save moves it to the drop row.
  await expect.poll(() => state.dashboard.pages[0].widgets[0]?.layout.y).toBeGreaterThan(0);
  await expect.poll(() => state.dashboard.pages[0].widgets[0]?.layout.y).toBeLessThan(10);
});

test('a widget dragged over others can be layered behind them and stays selectable', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const overview = state.dashboard.pages[0];
  overview.canvasRows = 14;
  overview.widgets.push({
    id: 'w_band',
    layout: { x: 0, y: 8, width: 12, height: 5 },
    definition: {
      type: 'text',
      content: { schemaVersion: 'markdown-v1', document: 'Paid social' },
    },
    definitionHash: 'hash_band',
  });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const band = page.locator('.react-grid-item[data-widget-id="w_band"]');
  const handle = band.locator('.widget-drag-handle');
  await band.hover();
  await handle.click();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Six rows up puts the band over Media spend and Campaigns.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 6 * 64, { steps: 12 });
  await page.mouse.up();
  const layoutOf = (id: string) =>
    state.dashboard.pages[0].widgets.find((widget) => widget.id === id)?.layout;
  await expect.poll(() => layoutOf('w_band')?.y).toBe(2);
  expect(layoutOf('w_spend')).toEqual({ x: 0, y: 2, width: 4, height: 3 });

  const settings = page.getByRole('complementary');
  await settings.getByRole('button', { name: 'Send to back' }).click();
  await expect.poll(() => state.dashboard.pages[0].widgets[0]?.id).toBe('w_band');
  await expect(settings.getByRole('button', { name: 'Send to back' })).toBeDisabled();

  // The covered band stays reachable from the layer list of a widget on top of it.
  await settings.getByRole('button', { name: 'Media spend' }).click();
  await expect(settings.getByRole('heading', { name: 'Media spend' })).toBeVisible();

  await page.getByRole('switch', { name: 'Viewer mode' }).click();
  const spend = page.locator('[data-slot="card"]').filter({ hasText: 'Media spend' });
  await expect(spend).toBeVisible();
  const spendBox = (await spend.boundingBox())!;
  const topmost = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-slot="card"]')?.textContent,
    { x: spendBox.x + spendBox.width / 2, y: spendBox.y + spendBox.height / 2 },
  );
  expect(topmost).toContain('Media spend');
});

test('a rejected move explains the rollback and offers a safe error reference', async ({
  page,
}) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.route('**/api/yresonance', (route) =>
    route.request().postDataJSON().action === 'updateLayout'
      ? route.fulfill({
          status: 400,
          headers: { 'cf-ray': '0123456789abcdef-FRA' },
          json: {
            ok: false,
            error: { code: 'invalid_layout', message: 'Layout rejected for Media spend.' },
          },
        })
      : route.fallback(),
  );
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Edit Media spend' }).click();
  await page.keyboard.press('ArrowDown');
  const toast = page.locator('[data-sonner-toast]');
  await expect(toast).toContainText('Previous layout restored.');
  await toast.getByText('Details').click();
  await expect(
    toast.getByRole('button', { name: 'Copy reference 0123456789abcdef-FRA' }),
  ).toBeVisible();
  await expect(toast).not.toContainText('Media spend');
});

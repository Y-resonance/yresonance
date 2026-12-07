import { expect, type Page } from '@playwright/test';
import { test } from './support/ui-test';
import { mockYresonanceApi } from './support/yresonance-api';

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
// Empty cells of the grid background, twelve per canvas row.
const gridCells = (page: Page) => page.locator('svg rect[rx="14"]').count();

test('holding a bottom edge at the screen bottom scrolls on and keeps growing the widget', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  expect(await gridCells(page)).toBe(10 * 12);

  const card = page.locator('.react-grid-item').filter({ hasText: 'Campaigns' });
  const edge = (await card.locator('.react-resizable-handle-s').boundingBox())!;
  await page.mouse.move(edge.x + 24, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + 24, page.viewportSize()!.height - 4, { steps: 12 });
  // One continuous hold, no further pointer moves.
  await expect.poll(() => scrollY(page)).toBeGreaterThan(800);
  // The new rows are drawn before release.
  expect(await gridCells(page)).toBeGreaterThan(20 * 12);
  // Pulling back a little shrinks the widget to the pointer, and no further: a page that shrank
  // with it would clamp the scroll and collapse the widget.
  await page.mouse.move(edge.x + 24, 400, { steps: 4 });
  await page.waitForTimeout(500);
  const pulledBack = (await card.boundingBox())!;
  expect(Math.abs(pulledBack.y + pulledBack.height - 400)).toBeLessThan(64);
  await page.mouse.up();

  const saved = () => state.dashboard.pages[0];
  await expect
    .poll(() => saved().widgets.find((widget) => widget.id === 'w_campaigns')?.layout.height)
    .toBeGreaterThan(10);
  const campaigns = saved().widgets.find((widget) => widget.id === 'w_campaigns')!.layout;
  expect(saved().canvasRows).toBe(campaigns.y + campaigns.height);
});

test('grabbing a bottom edge already at the screen bottom scrolls without moving', async ({
  page,
}) => {
  await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  const handle = page
    .locator('.react-grid-item')
    .filter({ hasText: 'Campaigns' })
    .locator('.react-resizable-handle-s');
  const edge = (await handle.boundingBox())!;
  // The handle ends up 20 px above the bottom of the screen, inside the scroll zone.
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: Math.round(edge.y + edge.height / 2 + 20),
  });
  const grab = (await handle.boundingBox())!;
  await page.mouse.move(grab.x + 24, grab.y + grab.height / 2);
  await page.mouse.down();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(200);
  await page.mouse.up();
});

test('a top edge held under the toolbar scrolls up and keeps growing the widget', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  const overview = state.dashboard.pages[0];
  overview.canvasRows = 30;
  overview.widgets = overview.widgets.map((widget) =>
    widget.id === 'w_spend' ? { ...widget, layout: { ...widget.layout, y: 24 } } : widget,
  );
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => scrollY(page)).toBeGreaterThan(800);

  const card = page.locator('.react-grid-item').filter({ hasText: 'Media spend' });
  const edge = (await card.locator('.react-resizable-handle-n').boundingBox())!;
  await page.mouse.move(edge.x + 24, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + 24, 120, { steps: 12 });
  await expect.poll(() => scrollY(page)).toBe(0);
  await page.mouse.up();

  // The top edge reached the first row; the bottom edge stayed where it was.
  await expect
    .poll(() => state.dashboard.pages[0].widgets.find((widget) => widget.id === 'w_spend')?.layout)
    .toEqual({ x: 0, y: 0, width: 4, height: 27 });
});

test('moving a widget to the screen bottom carries it past the end of the canvas', async ({
  page,
}) => {
  const state = await mockYresonanceApi(page, { role: 'editor' });
  await page.goto('/dashboards/dash_demo');
  await expect(page.getByRole('status', { name: 'Changes saved' })).toBeVisible();

  const card = page.locator('.react-grid-item').filter({ hasText: 'Media spend' });
  await card.hover();
  const handle = (await card.locator('.widget-drag-handle').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, page.viewportSize()!.height - 4, {
    steps: 12,
  });
  await expect.poll(() => scrollY(page)).toBeGreaterThan(800);
  await page.mouse.up();

  const saved = () => state.dashboard.pages[0];
  await expect
    .poll(() => saved().widgets.find((widget) => widget.id === 'w_spend')?.layout.y)
    .toBeGreaterThan(15);
  const spend = saved().widgets.find((widget) => widget.id === 'w_spend')!.layout;
  expect(saved().canvasRows).toBe(spend.y + spend.height);
});

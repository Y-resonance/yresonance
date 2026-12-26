import { expect, test, type Page } from '@playwright/test';
import { mockYresonanceApi } from './support/yresonance-api';

// Workspace pages are listed in the sidebar, which on mobile is a sheet behind the menu button.
// Share links have no sidebar and keep the tabs.
const pageList = (page: Page) => page.getByRole('list', { name: 'Dashboard pages' });
const pageLink = (page: Page, name: string | RegExp) =>
  pageList(page).getByRole('link', { name, exact: true });

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Sidebar' });

async function showPages(page: Page, isMobile: boolean) {
  if (!isMobile) return;
  // Retried because the menu button does nothing until the page has hydrated.
  await expect(async () => {
    if (!(await sheet(page).isVisible())) await page.getByRole('button', { name: 'Menu' }).click();
    await expect(sheet(page)).toBeVisible({ timeout: 1000 });
  }).toPass();
}

async function hidePages(page: Page, isMobile: boolean) {
  if (!isMobile) return;
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toBeHidden();
}

async function openPage(page: Page, isMobile: boolean, name: string) {
  await showPages(page, isMobile);
  await pageLink(page, name).click();
  // Choosing a page closes the sheet.
  if (isMobile) await expect(sheet(page)).toBeHidden();
}

test('page navigation preserves filters, opens URL pages, and omits drafts for viewers', async ({
  page,
  isMobile,
}) => {
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  const overview = state.dashboard.pages[0];
  const chart = overview.widgets.find((widget) => widget.id === 'w_spend')!;
  overview.widgets = overview.widgets.filter((widget) => widget.id !== chart.id);
  state.dashboard.pages.push({
    id: 'channels',
    name: 'Channels',
    hidden: false,
    canvasRows: 10,
    widgets: [chart],
  });
  state.dashboard.pages.push({
    id: 'draft',
    name: 'Creatives',
    hidden: true,
    canvasRows: 10,
    widgets: [],
  });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Choose Platform values' }).click();
  await page.getByRole('option', { name: 'FB' }).click();
  await page.keyboard.press('Escape');
  await openPage(page, isMobile, 'Channels');
  await expect(page).toHaveURL(/page=channels/);
  await expect(page.getByText('Media spend', { exact: true })).toBeVisible();
  await showPages(page, isMobile);
  await expect(pageLink(page, 'Overview')).toBeVisible();
  await expect(pageLink(page, /Creatives/)).toHaveCount(0);
  await hidePages(page, isMobile);
  // The request proves the viewer kept the selection after the control's page unmounted.
  const queried = page.waitForRequest(
    (request) =>
      request.url().includes('/api/yresonance') &&
      request.postDataJSON()?.action === 'queryWidget' &&
      request.postDataJSON()?.controlState?.values?.w_platform?.includes('FB'),
  );
  await openPage(page, isMobile, 'Overview');
  await openPage(page, isMobile, 'Channels');
  await queried;
  await page.reload();
  await showPages(page, isMobile);
  await expect(pageLink(page, 'Channels')).toHaveAttribute('data-active', '');
  await page.goto('/share/demo?page=draft');
  await expect(page.getByRole('tab', { name: 'Overview', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('editors create, rename, reorder, hide, publish, and remove pages through the GUI', async ({
  page,
  isMobile,
}) => {
  await mockYresonanceApi(page);
  await page.goto('/dashboards/dash_demo');
  await showPages(page, isMobile);
  await expect(pageLink(page, 'Overview')).toBeVisible();
  await page.getByRole('button', { name: 'Add page', exact: true }).click();
  await page.getByLabel('Page name').fill('Channels');
  await page.getByLabel('Page name').press('Enter');
  await expect(pageLink(page, 'Channels')).toHaveAttribute('data-active', '');
  // Every page offers its actions, not only the open one.
  await expect(page.getByRole('button', { name: /Page actions for/ })).toHaveCount(2);
  await page.getByRole('button', { name: 'Page actions for Channels' }).click();
  await page.getByRole('menuitem', { name: 'Rename page' }).click();
  await page.getByLabel('Page name').fill('Delivery');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Page actions for Delivery' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(pageList(page).getByRole('link').first()).toHaveText(/Delivery/);
  await page.getByRole('button', { name: 'Page actions for Delivery' }).click();
  await page.getByRole('menuitem', { name: 'Hide page' }).click();
  await expect(pageLink(page, 'Delivery Draft')).toBeVisible();
  await page.getByRole('button', { name: 'Page actions for Delivery' }).click();
  await page.getByRole('menuitem', { name: 'Publish page' }).click();
  await expect(pageLink(page, 'Delivery')).toBeVisible();
  await page.getByRole('button', { name: 'Page actions for Delivery' }).click();
  await page.getByRole('menuitem', { name: 'Remove page', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('cannot be undone');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove page', exact: true }).click();
  await expect(pageLink(page, 'Delivery')).toHaveCount(0);
  await expect(pageLink(page, 'Overview')).toHaveAttribute('data-active', '');
  await hidePages(page, isMobile);
  await expect(page.getByText('Media spend', { exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Viewer mode' }).click();
  // A viewer with one page gets no page navigation at all.
  await showPages(page, isMobile);
  await expect(page.getByRole('link', { name: 'Datasources' })).toBeVisible();
  await expect(pageList(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add page', exact: true })).toHaveCount(0);
});

test('viewers get an empty state when every page is a draft', async ({ page }) => {
  const state = await mockYresonanceApi(page, { role: 'viewer' });
  state.dashboard.pages[0].hidden = true;
  await page.goto('/share/demo');
  await expect(page.getByText('No published pages.')).toBeVisible();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect(page.getByText('Media spend', { exact: true })).toHaveCount(0);
});

test('builder filters and date selections survive page switches and a save finishing after browser back', async ({
  page,
  isMobile,
}) => {
  const state = await mockYresonanceApi(page);
  state.dashboard.pages.push({
    id: 'channels',
    name: 'Channels',
    hidden: false,
    canvasRows: 10,
    widgets: [],
  });
  await page.goto('/dashboards/dash_demo');
  await page.getByRole('button', { name: 'Choose date range' }).click();
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await page.getByRole('button', { name: 'Choose Platform values' }).click();
  await page.getByRole('option', { name: 'FB', exact: true }).click();
  await page.keyboard.press('Escape');
  await openPage(page, isMobile, 'Channels');
  await openPage(page, isMobile, 'Overview');
  await expect(page.getByRole('button', { name: 'Choose date range' })).toContainText(
    'Last 7 days',
  );
  await expect(page.getByRole('button', { name: 'Choose Platform values' })).toContainText(
    '1 selected',
  );

  await openPage(page, isMobile, 'Channels');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requested!: () => void;
  const started = new Promise<void>((resolve) => {
    requested = resolve;
  });
  await page.route('**/api/yresonance', async (route) => {
    if (route.request().postDataJSON().action === 'addWidget') {
      requested();
      await pending;
    }
    await route.fallback();
  });
  await page.getByRole('button', { name: 'Add widget', exact: true }).click();
  await page.getByRole('button', { name: 'Add Text', exact: true }).click();
  await started;
  await page.goBack();
  await showPages(page, isMobile);
  await expect(pageLink(page, 'Overview')).toHaveAttribute('data-active', '');
  await hidePages(page, isMobile);
  release();
  await expect.poll(() => state.dashboard.pages[1].widgets.length).toBe(1);
  await expect(page.getByText('Add text', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose date range' })).toContainText(
    'Last 7 days',
  );
  await expect(page.getByRole('button', { name: 'Choose Platform values' })).toContainText(
    '1 selected',
  );
  if (isMobile) await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('nested pages expand independently and share links follow the active branch', async ({
  page,
  isMobile,
}) => {
  const state = await mockYresonanceApi(page);
  await page.goto('/dashboards/dash_demo');
  await showPages(page, isMobile);
  for (const [parent, name] of [
    ['Overview', 'July'],
    ['July', 'Awareness'],
  ] as const) {
    await page.getByRole('button', { name: `Page actions for ${parent}` }).click();
    await page.getByRole('menuitem', { name: 'Add subpage' }).click();
    await page.getByLabel('Page name').fill(name);
    // A colleague adds a sibling after the dialog opens, before our next refresh.
    if (name === 'July')
      state.dashboard.pages.push({
        id: 'june',
        name: 'June',
        parentId: state.dashboard.pages[0].id,
        hidden: false,
        canvasRows: 10,
        widgets: [],
      });
    await page.getByLabel('Page name').press('Enter');
    await expect(pageLink(page, name)).toHaveAttribute('data-active', '');
  }
  await expect(page.getByLabel('Page name')).toHaveCount(0);
  await page.getByRole('button', { name: 'Collapse Overview' }).click();
  await expect(pageLink(page, 'Awareness')).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand Overview' }).click();
  await expect(pageLink(page, 'Awareness')).toBeVisible();
  await page.getByRole('button', { name: 'Page actions for Awareness' }).click();
  await page.getByRole('menuitem', { name: 'Move out one level' }).click();
  await expect(page.getByRole('button', { name: 'Collapse July' })).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Move Awareness', exact: true })
    .dragTo(pageLink(page, 'July'));
  await expect(page.getByRole('button', { name: 'Collapse July' })).toBeVisible();
  await page.goto('/share/demo?page=page_3');
  await expect(page.getByRole('tab', { name: 'Awareness' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(page.getByRole('tab', { name: 'Awareness' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'July' }).click();
  await expect(page.getByRole('tab', { name: 'Awareness' })).toBeVisible();
});

test('dragging a branch reorders its children together and preserves the open canvas', async ({
  page,
  isMobile,
}) => {
  const state = await mockYresonanceApi(page);
  const blank = { widgets: [], hidden: false, canvasRows: 10 };
  state.dashboard.pages.push(
    { ...blank, id: 'month', name: 'July' },
    { ...blank, id: 'detail', name: 'Detail', parentId: 'month' },
  );
  await page.goto('/dashboards/dash_demo');
  await showPages(page, isMobile);
  const handle = page.getByRole('button', { name: 'Move July', exact: true });
  const top = pageLink(page, 'Overview');
  if (isMobile) {
    const session = await page.context().newCDPSession(page);
    // Raw touch coordinates bypass Playwright's wait for the sidebar to finish sliding in.
    await handle.tap({ trial: true });
    const from = (await handle.boundingBox())!;
    const to = (await top.boundingBox())!;
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from.x + 10, y: from.y + 14 }],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: to.x + 40, y: to.y + 4 }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await handle.dragTo(top, { targetPosition: { x: 40, y: 4 } });
  }
  await expect
    .poll(() => state.dashboard.pages.map((item) => item.name))
    .toEqual(['July', 'Detail', 'Overview']);
  await expect(top).toHaveAttribute('data-active', '');
  await page.reload();
  await showPages(page, isMobile);
  await expect(top).toHaveAttribute('data-active', '');
  await page.getByRole('button', { name: 'Collapse July' }).click();
  await expect(pageLink(page, 'Detail')).toHaveCount(0);
});

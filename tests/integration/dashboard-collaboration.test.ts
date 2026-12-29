import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DashboardDocument } from '#/domain/schema';
import { withEditSession } from '#/server/edit-session.server';
import { setDirectory } from './doubles/auth';
import {
  addWidget,
  callService,
  createDashboard,
  newUserId,
  signInAsOwner,
  signInAsUser,
  signInToNewWorkspace,
  seedDataSource,
  scorecardDefinition,
  type TestWorkspace,
} from './fixtures';

const ownerTab = 'tab-owner-0000000000000001';
const ownerOtherTab = 'tab-owner-0000000000000002';
const colleagueTab = 'tab-colleague-00000000001';

interface Presence {
  updatedAt: string;
  editors: Array<{ userId: string; name: string | null; color: string }>;
  locks: Array<{
    widgetId: string;
    userId: string;
    name: string | null;
    mine: boolean;
    you: boolean;
  }>;
  refused: string[];
}

// Saves briefly claim what they edit (EDIT_CLAIM_MS), so a colleague's next edit waits a moment.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date());
});
afterEach(() => vi.useRealTimers());
const later = () => vi.setSystemTime(Date.now() + 10_000);

const note = (document: string) => ({
  type: 'text' as const,
  content: { schemaVersion: 'markdown-v1' as const, document },
});

/** Calls the service as one browser tab of whoever is signed in. */
function inTab<T>(sessionId: string, request: unknown) {
  return withEditSession(sessionId, () => callService(request)) as Promise<T>;
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code: string; message: string };
  }
  throw new Error('Expected the request to fail.');
}

async function storedWidgets(dashboardId: string) {
  const { dashboard } = (await callService({ action: 'getDashboard', dashboardId })) as {
    dashboard: DashboardDocument;
  };
  return dashboard.pages[0].widgets;
}

/** An owner and a colleague with editor access to one dashboard holding one text widget. */
async function sharedDashboard() {
  const workspace = await signInToNewWorkspace();
  const colleagueId = newUserId();
  setDirectory([
    { id: workspace.userId, email: 'owner@example.com', name: 'Olivia Owner' },
    { id: colleagueId, email: 'colleague@example.com', name: 'Carl Colleague' },
  ]);
  const dashboard = await createDashboard();
  const widget = await addWidget(dashboard.id, note('Draft'));
  await callService({
    action: 'shareDashboard',
    dashboardId: dashboard.id,
    operation: { kind: 'grant', userEmail: 'colleague@example.com', role: 'editor' },
  });
  return {
    workspace,
    dashboard,
    widget,
    async updateNote(tab: string, text: string) {
      const current = (await storedWidgets(dashboard.id)).find((item) => item.id === widget.id)!;
      return inTab(tab, {
        action: 'updateWidget',
        dashboardId: dashboard.id,
        widgetId: widget.id,
        baseRevision: current.revision,
        definition: note(text),
      });
    },
    asOwner: () => signInAsOwner(workspace),
    asColleague: () => signInAsUser(workspace as TestWorkspace, colleagueId),
  };
}

test('a stale selection cannot reclaim a removed widget', async () => {
  const { dashboard, widget, asColleague } = await sharedDashboard();
  const dashboardId = dashboard.id;
  await inTab(ownerTab, { action: 'removeWidget', dashboardId, widgetId: widget.id });
  later();

  asColleague();
  const presence = await inTab<Presence>(colleagueTab, {
    action: 'syncPresence',
    dashboardId,
    claims: [widget.id],
  });
  expect(presence).toMatchObject({ locks: [], refused: [] });
});

test('a selected widget is locked for other editors until its session lets go', async () => {
  const { dashboard, widget, asOwner, asColleague } = await sharedDashboard();
  const sync = (tab: string, claims: string[] = [], leave?: boolean) =>
    inTab<Presence>(tab, { action: 'syncPresence', dashboardId: dashboard.id, claims, leave });

  asOwner();
  expect(await sync(ownerTab, [widget.id])).toMatchObject({ editors: [], refused: [] });

  asColleague();
  const seen = await sync(colleagueTab, [widget.id]);
  expect(seen.refused).toEqual([widget.id]);
  expect(seen.editors).toMatchObject([{ name: 'Olivia Owner' }]);
  expect(seen.locks).toMatchObject([{ widgetId: widget.id, name: 'Olivia Owner', mine: false }]);

  const update = {
    action: 'updateWidget',
    dashboardId: dashboard.id,
    widgetId: widget.id,
    baseRevision: widget.revision,
    definition: note('Theirs'),
  };
  expect(await rejection(inTab(colleagueTab, update))).toMatchObject({
    code: 'widget_locked',
    message: 'Text is locked by Olivia Owner.',
  });
  expect(
    await rejection(
      inTab(colleagueTab, {
        action: 'removeWidget',
        dashboardId: dashboard.id,
        widgetId: widget.id,
      }),
    ),
  ).toMatchObject({ code: 'widget_locked' });
  // Held widgets may still be moved, and the move reaches the holder's next heartbeat.
  await inTab(colleagueTab, {
    action: 'moveWidget',
    dashboardId: dashboard.id,
    widgetId: widget.id,
    placement: { x: 4, y: 0, width: 4, height: 3 },
  });

  asOwner();
  const owner = await sync(ownerTab, [widget.id]);
  const { dashboard: moved } = (await callService({
    action: 'getDashboard',
    dashboardId: dashboard.id,
  })) as { dashboard: DashboardDocument };
  expect(owner.updatedAt).toBe(moved.updatedAt);
  expect(owner.editors).toMatchObject([{ name: 'Carl Colleague' }]);
  expect(owner.editors[0].color).not.toBe(seen.editors[0].color);
  // The owner's other tab is a separate session and sees the widget as theirs, but locked.
  expect(await sync(ownerOtherTab, [widget.id])).toMatchObject({
    refused: [widget.id],
    locks: [{ widgetId: widget.id, mine: false, you: true }],
  });
  await sync(ownerTab, [], true);

  asColleague();
  expect(await sync(colleagueTab, [widget.id])).toMatchObject({
    refused: [],
    editors: [{ name: 'Olivia Owner' }],
  });
  await inTab(colleagueTab, update);
  expect((await storedWidgets(dashboard.id))[0].definition).toEqual(note('Theirs'));
});

test("an agent's edit claims its widget for a moment in its user's name", async () => {
  const { dashboard, widget, asOwner, asColleague } = await sharedDashboard();
  asOwner();
  await inTab(ownerTab, { action: 'syncPresence', dashboardId: dashboard.id, claims: [] });
  await inTab(ownerTab, {
    action: 'updateWidget',
    dashboardId: dashboard.id,
    widgetId: widget.id,
    baseRevision: widget.revision,
    definition: note('Written by the agent'),
  });
  asColleague();
  const seen = await inTab<Presence>(colleagueTab, {
    action: 'syncPresence',
    dashboardId: dashboard.id,
    claims: [widget.id],
  });
  expect(seen).toMatchObject({
    refused: [widget.id],
    locks: [{ widgetId: widget.id, name: 'Olivia Owner' }],
  });
});

test('versions merge one editor’s quick saves, and a restore is a new version', async () => {
  const { dashboard, widget, asOwner, asColleague, updateNote } = await sharedDashboard();
  asOwner();
  await updateNote(ownerTab, 'Owner one');
  await updateNote(ownerTab, 'Owner two');
  later();
  asColleague();
  await updateNote(colleagueTab, 'Colleague');

  const list = async () =>
    (
      (await callService({ action: 'listVersions', dashboardId: dashboard.id })) as {
        versions: Array<{ id: string; createdBy: string; authorName?: string; current: boolean }>;
      }
    ).versions;
  const versions = await list();
  // Creation, the widget and both owner edits are one version; the colleague's save is another.
  expect(versions.map((version) => [version.authorName, version.current])).toEqual([
    ['Carl Colleague', true],
    ['Olivia Owner', false],
  ]);
  const { dashboard: earlier } = (await callService({
    action: 'getVersion',
    dashboardId: dashboard.id,
    versionId: versions[1].id,
  })) as { dashboard: DashboardDocument };
  expect(earlier.pages[0].widgets[0].definition).toEqual(note('Owner two'));

  // Nobody restores over a widget someone else is working on.
  later();
  asOwner();
  await inTab(ownerTab, { action: 'syncPresence', dashboardId: dashboard.id, claims: [widget.id] });
  asColleague();
  const restore = {
    action: 'restoreVersion',
    dashboardId: dashboard.id,
    versionId: versions[1].id,
  };
  expect(await rejection(inTab(colleagueTab, restore))).toMatchObject({ code: 'widget_locked' });
  expect(await rejection(callService(restore))).toMatchObject({ code: 'widget_locked' });
  asOwner();
  await inTab(ownerTab, { action: 'syncPresence', dashboardId: dashboard.id, leave: true });

  asColleague();
  await callService(restore);
  expect((await storedWidgets(dashboard.id))[0].definition).toEqual(note('Owner two'));
  // The colleague's own edit is still a version, so the restore can be reverted.
  expect((await list()).map((version) => version.authorName)).toEqual([
    'Carl Colleague',
    'Carl Colleague',
    'Olivia Owner',
  ]);
});

test('undo reverts only this tab’s steps and drops one someone else changed since', async () => {
  const { dashboard, widget, asOwner, asColleague, updateNote } = await sharedDashboard();
  asOwner();
  const step = (tab: string, action: 'undo' | 'redo') =>
    inTab<{ result: string; message?: string; undoDepth: number; redoDepth: number }>(tab, {
      action,
      dashboardId: dashboard.id,
    });
  // Quick saves to one widget (style presses, text autosave) are one step.
  await updateNote(ownerTab, 'Draft, edited');
  await updateNote(ownerTab, 'Draft, edited twice');
  const { widget: second } = await inTab<{ widget: { id: string } }>(ownerTab, {
    action: 'addWidget',
    pageId: dashboard.pages[0].id,
    dashboardId: dashboard.id,
    definition: note('Second'),
    width: 4,
    height: 3,
  });

  expect(await step(ownerOtherTab, 'undo')).toMatchObject({ result: 'empty' });
  expect(await step(ownerTab, 'undo')).toMatchObject({ result: 'applied', redoDepth: 1 });
  expect((await storedWidgets(dashboard.id)).map((item) => item.id)).toEqual([widget.id]);
  expect(await step(ownerTab, 'undo')).toMatchObject({
    result: 'applied',
    undoDepth: 0,
    redoDepth: 2,
  });
  expect((await storedWidgets(dashboard.id))[0].definition).toEqual(note('Draft'));

  // Redo runs in the reverse order of undo.
  await step(ownerTab, 'redo');
  expect((await storedWidgets(dashboard.id))[0].definition).toEqual(note('Draft, edited twice'));
  await step(ownerTab, 'redo');
  expect((await storedWidgets(dashboard.id)).map((item) => item.id)).toEqual([
    widget.id,
    second.id,
  ]);

  later();
  asColleague();
  await updateNote(colleagueTab, 'Colleague');
  later();
  asOwner();
  // The widget-add step undoes fine; the edit below it was overwritten by the colleague.
  expect(await step(ownerTab, 'undo')).toMatchObject({ result: 'applied' });
  expect(await step(ownerTab, 'undo')).toMatchObject({
    result: 'dropped',
    message: 'Undo skipped: Text was changed by someone else since.',
  });
  expect((await storedWidgets(dashboard.id))[0].definition).toEqual(note('Colleague'));

  // A new edit clears what could be redone.
  await updateNote(ownerTab, 'Fresh');
  expect(await step(ownerTab, 'redo')).toMatchObject({ result: 'empty' });
});

test('undo never brings back a second date control', async () => {
  const { dashboard, asOwner, asColleague } = await sharedDashboard();
  const dateControl = await addWidget(dashboard.id, { type: 'dateControl' });
  asOwner();
  await inTab(ownerTab, {
    action: 'removeWidget',
    dashboardId: dashboard.id,
    widgetId: dateControl.id,
  });
  asColleague();
  await inTab(colleagueTab, {
    action: 'addWidget',
    pageId: dashboard.pages[0].id,
    dashboardId: dashboard.id,
    definition: { type: 'dateControl' },
    width: 4,
    height: 1,
  });
  asOwner();
  expect(await inTab(ownerTab, { action: 'undo', dashboardId: dashboard.id })).toMatchObject({
    result: 'dropped',
    message: 'Undo skipped: the dashboard already has a date control.',
  });
  expect(
    (await storedWidgets(dashboard.id)).filter(
      (widget) => widget.definition.type === 'dateControl',
    ),
  ).toHaveLength(1);
});

test('undo moves a widget back even while someone else holds it', async () => {
  const { dashboard, widget, asOwner, asColleague } = await sharedDashboard();
  asOwner();
  const original = (await storedWidgets(dashboard.id))[0].layout;
  await inTab(ownerTab, {
    action: 'moveWidget',
    dashboardId: dashboard.id,
    widgetId: widget.id,
    placement: { x: 4, y: 0, width: 4, height: 3 },
  });
  later();
  asColleague();
  await inTab(colleagueTab, {
    action: 'syncPresence',
    dashboardId: dashboard.id,
    claims: [widget.id],
  });
  asOwner();
  expect(await inTab(ownerTab, { action: 'undo', dashboardId: dashboard.id })).toMatchObject({
    result: 'applied',
    undoDepth: 0,
    redoDepth: 1,
  });
  expect((await storedWidgets(dashboard.id))[0].layout).toEqual(original);
});

test('undo skips a filter creation another tab linked and reaches the earlier step', async () => {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const dashboard = await createDashboard();
  const dashboardId = dashboard.id;
  await addWidget(dashboardId, scorecardDefinition(source));
  await inTab(ownerTab, {
    action: 'addWidget',
    dashboardId,
    pageId: dashboard.pages[0].id,
    definition: note('Earlier'),
    width: 3,
    height: 2,
  });
  await inTab(ownerTab, {
    action: 'updateDashboard',
    dashboardId,
    saveFilter: {
      id: 'markets',
      dataSourceId: source.id,
      name: 'Markets',
      connector: 'or',
      conditions: [{ fieldId: source.fieldIds.region, operator: 'equals', value: 'APAC' }],
    },
  });
  await inTab(ownerOtherTab, {
    action: 'updatePage',
    dashboardId,
    pageId: dashboard.pages[0].id,
    filterIds: ['markets'],
  });
  expect(await inTab(ownerTab, { action: 'undo', dashboardId })).toMatchObject({
    result: 'dropped',
    undoDepth: 1,
  });
  expect(await inTab(ownerTab, { action: 'undo', dashboardId })).toMatchObject({
    result: 'applied',
    undoDepth: 0,
  });
  expect(await storedWidgets(dashboardId)).toHaveLength(1);
});

test('an expired session still belongs to its original editor', async () => {
  const { dashboard, asOwner, asColleague } = await sharedDashboard();
  const sync = (leave = false) =>
    inTab(ownerTab, { action: 'syncPresence', dashboardId: dashboard.id, claims: [], leave });
  await sync();
  later();
  asColleague();
  for (const leave of [false, true])
    await expect(sync(leave)).rejects.toMatchObject({ status: 403, code: 'session_mismatch' });
  asOwner();
  expect(await sync()).toMatchObject({ joined: true });
  expect(await sync()).toMatchObject({ joined: false });
});

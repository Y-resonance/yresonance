import { eq } from 'drizzle-orm';
import { dashboards } from '#/db/schema';
import { database } from '#/server/database.server';
import { describe, expect, test } from 'vitest';
import type { Condition } from '#/domain/filters';
import type { DashboardDocument, DashboardWidget } from '#/domain/schema';
import { signOut, setDirectory } from './doubles/auth';
import { queryEngine } from './doubles/query-engine';
import {
  addWidget,
  callService,
  createDashboard,
  expectApiError,
  regionControlDefinition,
  scorecardDefinition,
  seedDataSource,
  signInToNewWorkspace,
  newUserId,
  signInAsUser,
} from './fixtures';

async function openDashboard(dashboardId: string) {
  return (await callService({ action: 'getDashboard', dashboardId })) as {
    dashboard: DashboardDocument;
  };
}

async function addPage(dashboardId: string, name: string, hidden = false) {
  const dashboard = (await callService({
    action: 'addPage',
    dashboardId,
    name,
    hidden,
  })) as DashboardDocument;
  return dashboard.pages.at(-1)!;
}

const text = {
  type: 'text',
  content: { schemaVersion: 'markdown-v1', document: 'Report' },
} as const;

describe('dashboard pages', () => {
  test('page edits persist, widget moves and copies stay within their target canvas, and deletion needs confirmation', async () => {
    await signInToNewWorkspace();
    const dashboard = await createDashboard();
    const overview = dashboard.pages[0];
    expect(overview.id).toMatch(/^page_[0-9a-f-]{36}$/);
    const widget = await addWidget(dashboard.id, {
      type: 'text',
      content: { schemaVersion: 'markdown-v1', document: 'Report' },
    });
    const channels = await addPage(dashboard.id, 'Channels');
    const drafts = await addPage(dashboard.id, 'Draft', true);
    await callService({
      action: 'updatePage',
      dashboardId: dashboard.id,
      pageId: channels.id,
      name: 'Delivery',
      position: 0,
    });
    expect((await openDashboard(dashboard.id)).dashboard.pages.map((page) => page.name)).toEqual([
      'Delivery',
      'Overview',
      'Draft',
    ]);

    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: widget.id,
      pageId: channels.id,
      placement: { x: 0, y: 0, width: 4, height: 3 },
    });
    const copy = (await callService({
      action: 'copyWidget',
      dashboardId: dashboard.id,
      fromDashboardId: dashboard.id,
      pageId: drafts.id,
      widgetId: widget.id,
    })) as { widget: DashboardWidget };
    let saved = (await openDashboard(dashboard.id)).dashboard;
    expect(saved.pages.find((page) => page.id === overview.id)?.widgets).toEqual([]);
    expect(saved.pages[0].widgets.map((item) => item.id)).toEqual([widget.id]);
    expect(saved.pages[2].widgets[0]).toMatchObject({ id: copy.widget.id, definition: text });

    await expectApiError(
      callService({
        action: 'updateLayout',
        dashboardId: dashboard.id,
        pageId: channels.id,
        canvasRows: 10,
        placements: [{ widgetId: copy.widget.id, placement: { x: 0, y: 0, width: 4, height: 3 } }],
      }),
      { status: 400, code: 'invalid_layout' },
    );
    await expectApiError(
      callService({ action: 'removePage', dashboardId: dashboard.id, pageId: channels.id }),
      { status: 400, code: 'page_confirmation_required' },
    );
    expect((await openDashboard(dashboard.id)).dashboard.pages).toHaveLength(3);
    await callService({
      action: 'removePage',
      dashboardId: dashboard.id,
      pageId: channels.id,
      confirm: true,
    });
    await callService({ action: 'removePage', dashboardId: dashboard.id, pageId: overview.id });
    saved = (await openDashboard(dashboard.id)).dashboard;
    expect(saved.pages.map((page) => page.id)).toEqual([drafts.id]);
    await expectApiError(
      callService({
        action: 'removePage',
        dashboardId: dashboard.id,
        pageId: drafts.id,
        confirm: true,
      }),
      { status: 400, code: 'page_required' },
    );
  });

  test('widgets can overlap and keep their stacking through reload, moves, and duplication', async () => {
    await signInToNewWorkspace();
    const dashboard = await createDashboard();
    const pageId = dashboard.pages[0].id;
    const note = (document: string) => ({
      type: 'text' as const,
      content: { schemaVersion: 'markdown-v1' as const, document },
    });
    const first = await addWidget(dashboard.id, note('First'));
    const second = await addWidget(dashboard.id, note('Second'));
    const band = await addWidget(dashboard.id, note('Band'));
    const stackOn = async (id: string) =>
      (await openDashboard(dashboard.id)).dashboard.pages
        .find((page) => page.widgets.some((widget) => widget.id === id))!
        .widgets.map((widget) => widget.id);

    // A framed section: the band spans both widgets and goes to the back.
    await callService({
      action: 'updateLayout',
      dashboardId: dashboard.id,
      pageId,
      canvasRows: 10,
      placements: [
        { widgetId: first.id, placement: { x: 1, y: 1, width: 5, height: 3 } },
        { widgetId: second.id, placement: { x: 6, y: 1, width: 5, height: 3 } },
        {
          widgetId: band.id,
          placement: { x: 0, y: 0, width: 12, height: 5 },
          stacking: 'back',
        },
      ],
    });
    expect(await stackOn(band.id)).toEqual([band.id, first.id, second.id]);

    // Moving within the page keeps the paint position unless stacking is requested.
    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: first.id,
      placement: { x: 2, y: 1, width: 4, height: 3 },
    });
    expect(await stackOn(band.id)).toEqual([band.id, first.id, second.id]);
    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: band.id,
      placement: { x: 0, y: 0, width: 12, height: 5 },
      stacking: 'front',
    });
    expect(await stackOn(band.id)).toEqual([first.id, second.id, band.id]);

    const duplicate = (await callService({
      action: 'duplicateDashboard',
      dashboardId: dashboard.id,
      name: 'Copy',
    })) as DashboardDocument;
    expect(
      duplicate.pages[0].widgets.map(
        (widget) => widget.definition.type === 'text' && widget.definition.content.document,
      ),
    ).toEqual(['First', 'Second', 'Band']);

    // A widget moved to another page lands on top of what is already there.
    const other = await addPage(dashboard.id, 'Other');
    const resident = (await callService({
      action: 'addWidget',
      dashboardId: dashboard.id,
      pageId: other.id,
      definition: note('Resident'),
      width: 4,
      height: 3,
    })) as { widget: DashboardWidget };
    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: second.id,
      pageId: other.id,
      placement: { x: 0, y: 0, width: 4, height: 3 },
    });
    expect(await stackOn(second.id)).toEqual([resident.widget.id, second.id]);
    expect(await stackOn(band.id)).toEqual([first.id, band.id]);
  });

  test('resizing a widget pushes the widgets it covers down, moving it does not', async () => {
    await signInToNewWorkspace();
    const dashboard = await createDashboard();
    const top = await addWidget(dashboard.id, text);
    const below = await addWidget(dashboard.id, text);
    const placementOf = async (id: string) =>
      (await openDashboard(dashboard.id)).dashboard.pages[0].widgets.find(
        (widget) => widget.id === id,
      )!.layout;
    const belowBefore = await placementOf(below.id);
    const topBefore = await placementOf(top.id);

    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: top.id,
      placement: { ...topBefore, height: topBefore.height + 2 },
    });
    expect(await placementOf(below.id)).toEqual({ ...belowBefore, y: belowBefore.y + 2 });

    await callService({
      action: 'moveWidget',
      dashboardId: dashboard.id,
      widgetId: top.id,
      placement: { ...topBefore, y: topBefore.y + 3, height: topBefore.height + 2 },
    });
    expect(await placementOf(below.id)).toEqual({ ...belowBefore, y: belowBefore.y + 2 });
  });

  test('shared viewers see all published pages but cannot access draft widgets, controls, datasources, or mutations', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const draft = await addPage(dashboard.id, 'Draft', true);
    const chart = (await callService({
      action: 'addWidget',
      dashboardId: dashboard.id,
      pageId: draft.id,
      definition: scorecardDefinition(source),
      width: 4,
      height: 3,
    })) as { widget: DashboardWidget };
    const control = (await callService({
      action: 'addWidget',
      dashboardId: dashboard.id,
      pageId: draft.id,
      definition: regionControlDefinition(source),
      width: 4,
      height: 3,
    })) as { widget: DashboardWidget };
    const link = (await callService({
      action: 'shareDashboard',
      dashboardId: dashboard.id,
      operation: { kind: 'createLink' },
    })) as { token: string };
    const viewerId = newUserId();
    setDirectory([{ id: viewerId, email: 'page-viewer@example.com' }]);
    await callService({
      action: 'shareDashboard',
      dashboardId: dashboard.id,
      operation: { kind: 'grant', userEmail: 'page-viewer@example.com', role: 'viewer' },
    });
    signInAsUser(workspace, viewerId);
    await expectApiError(
      callService({
        action: 'describeDatasource',
        dashboardId: dashboard.id,
        dataSourceId: source.id,
      }),
      { status: 403, code: 'datasource_access_denied' },
    );
    signOut();
    const opened = (await callService({
      action: 'getSharedDashboard',
      shareToken: link.token,
    })) as { dashboard: DashboardDocument; dataSources: unknown[] };
    expect(opened.dashboard.pages.map((page) => page.id)).toEqual([dashboard.pages[0].id]);
    expect(opened.dataSources).toEqual([]);
    const ref = { dashboardId: dashboard.id, shareToken: link.token };
    for (const action of ['queryWidget', 'explainWidget'])
      await expectApiError(callService({ action, ...ref, widgetId: chart.widget.id }), {
        status: 404,
        code: 'widget_not_found',
      });
    await expectApiError(
      callService({ action: 'getControlOptions', ...ref, controlId: control.widget.id }),
      { status: 404, code: 'widget_not_found' },
    );
    await expectApiError(
      callService({ action: 'describeDatasource', ...ref, dataSourceId: source.id }),
      { status: 403, code: 'datasource_access_denied' },
    );
    await expectApiError(callService({ action: 'trackPageView', ...ref, pageId: draft.id }), {
      status: 404,
      code: 'page_not_found',
    });
    await expectApiError(callService({ action: 'addPage', ...ref, name: 'Unauthorized' }), {
      status: 401,
      code: 'unauthenticated',
    });
  });

  test('controls apply across pages by canonical name and draft controls do not filter published widgets', async () => {
    const workspace = await signInToNewWorkspace();
    const first = await seedDataSource(workspace);
    const second = await seedDataSource(workspace);
    const dashboard = await createDashboard();
    const control = await addWidget(
      dashboard.id,
      regionControlDefinition(first, { defaultValues: ['EMEA'] }),
    );
    const page = await addPage(dashboard.id, 'Channels');
    const chart = (await callService({
      action: 'addWidget',
      dashboardId: dashboard.id,
      pageId: page.id,
      definition: scorecardDefinition(second),
      width: 4,
      height: 3,
    })) as { widget: DashboardWidget };
    queryEngine.reset();
    await callService({
      action: 'queryWidget',
      dashboardId: dashboard.id,
      widgetId: chart.widget.id,
      controlState: { values: { [control.id]: ['APAC'] } },
    });
    expect(queryEngine.queryCalls.at(-1)?.parameters).toContain('APAC');
    expect(queryEngine.queryCalls.at(-1)?.sql).toContain('region');
    await callService({
      action: 'updatePage',
      dashboardId: dashboard.id,
      pageId: dashboard.pages[0].id,
      hidden: true,
    });
    queryEngine.reset();
    await callService({
      action: 'queryWidget',
      dashboardId: dashboard.id,
      widgetId: chart.widget.id,
      controlState: { values: { [control.id]: ['APAC'] } },
    });
    expect(queryEngine.queryCalls.at(-1)?.parameters).not.toContain('APAC');
    expect(queryEngine.queryCalls.at(-1)?.parameters).not.toContain('EMEA');
    await callService({
      action: 'updatePage',
      dashboardId: dashboard.id,
      pageId: page.id,
      hidden: true,
    });
    const link = (await callService({
      action: 'shareDashboard',
      dashboardId: dashboard.id,
      operation: { kind: 'createLink' },
    })) as { token: string };
    signOut();
    expect(
      await callService({ action: 'getSharedDashboard', shareToken: link.token }),
    ).toMatchObject({ dashboard: { pages: [] }, controlState: {} });
  });
});

test('shared filters follow page ownership, scope control options and invalidate cached results without exposing rules', async () => {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const other = await seedDataSource(workspace);
  const dashboard = await createDashboard();
  const dashboardId = dashboard.id;
  const pageId = dashboard.pages[0].id;
  const control = await addWidget(dashboardId, regionControlDefinition(source));
  const save = (value: string, revision?: string) =>
    callService({
      action: 'updateDashboard',
      dashboardId,
      saveFilter: {
        revision,
        id: 'markets',
        name: 'Markets',
        dataSourceId: source.id,
        connector: 'or',
        conditions: [{ fieldId: source.fieldIds.region, operator: 'equals', value }],
      },
    });
  const created = (await save('EMEA')) as DashboardDocument;
  const revision = created.filterLibrary?.[0]?.revision;
  for (const condition of [
    { fieldId: source.fieldIds.region, operator: 'regexMatch', value: '(?<word>test)' },
    { fieldId: source.fieldIds.region, operator: 'regexContains', value: '\\p{Emoji}' },
    { fieldId: source.fieldIds.region, operator: 'regexMatch', value: '\\Qtest' },
    { fieldId: source.fieldIds.region, operator: 'regexContains', value: 'a{1001}' },
    { fieldId: source.fieldIds.region, operator: 'regexContains', value: '\\u0041' },
    { fieldId: 'missing', operator: 'equals', value: 'EMEA' },
    { fieldId: source.fieldIds.region, operator: 'regexContains', value: '[' },
    { fieldId: source.fieldIds.revenue, operator: 'between', value: [1, ''] },
  ]) {
    await expectApiError(
      callService({
        action: 'updateDashboard',
        dashboardId,
        saveFilter: {
          revision,
          id: 'markets',
          name: 'Markets',
          dataSourceId: source.id,
          connector: 'or',
          conditions: [condition],
        },
      }),
      { status: 400, code: 'invalid_filter' },
    );
  }
  const attach = (filterIds: string[]) =>
    callService({ action: 'updatePage', dashboardId, pageId, filterIds });
  await attach(['markets']);
  await expectApiError(
    callService({ action: 'updatePage', dashboardId, pageId, baseFilterIds: [], filterIds: [] }),
    { status: 409, code: 'filter_conflict' },
  );
  const card = await addWidget(dashboardId, scorecardDefinition(source));
  const independent = await addWidget(dashboardId, scorecardDefinition(other));
  const run = async (widgetId: string) => {
    await callService({ action: 'queryWidget', dashboardId, widgetId });
    return queryEngine.queryCalls.at(-1)?.parameters;
  };
  queryEngine.reset();
  expect(await run(card.id)).toContain('EMEA');
  expect(await run(independent.id)).not.toContain('EMEA');
  await save('APAC', revision);
  await expectApiError(save('EMEA', revision), { status: 409, code: 'filter_conflict' });
  await expectApiError(save('EMEA'), { status: 409, code: 'filter_conflict' });
  expect(await run(card.id)).toContain('APAC');
  await expectApiError(
    callService({ action: 'updateDashboard', dashboardId, deleteFilterId: 'markets' }),
    { status: 400, code: 'filter_in_use' },
  );
  const link = (await callService({
    action: 'shareDashboard',
    dashboardId,
    operation: { kind: 'createLink' },
  })) as { token: string };
  const ref = { dashboardId, shareToken: link.token };
  const shared = (await callService({ action: 'getDashboard', ...ref })) as {
    dashboard: DashboardDocument;
  };
  expect(shared.dashboard.filterLibrary).toBeUndefined();
  expect(shared.dashboard.pages[0].filterIds).toBeUndefined();
  await callService({ action: 'getControlOptions', ...ref, controlId: control.id, search: 'A' });
  expect(queryEngine.queryCalls.at(-1)?.parameters).toEqual(['%A%', 'APAC', 'A']);
  const page = await addPage(dashboardId, 'Other');
  await callService({
    action: 'moveWidget',
    dashboardId,
    widgetId: card.id,
    pageId: page.id,
    placement: { x: 0, y: 0, width: 4, height: 3 },
  });
  expect(await run(card.id)).not.toContain('APAC');
  await attach([]);
  expect((await openDashboard(dashboardId)).dashboard.filterLibrary?.[0].name).toBe('Markets');
});

test('promoting legacy date and text comparisons preserves their operators', async () => {
  const workspace = await signInToNewWorkspace();
  const { id: dataSourceId, fieldIds } = await seedDataSource(workspace);
  const { id: dashboardId } = await createDashboard();
  const timestamp = '2026-08-01T12:00:00Z';
  const conditions: Condition[] = [
    { fieldId: fieldIds.day, operator: 'greaterThanOrEqual', value: timestamp },
    { fieldId: fieldIds.day, operator: 'lessThanOrEqual', value: timestamp },
    { fieldId: fieldIds.day, operator: 'in', value: [timestamp, '2026-08-02'] },
    ...(['greaterThan', 'greaterThanOrEqual', 'lessThan', 'lessThanOrEqual'] as const).map(
      (operator) => ({
        fieldId: fieldIds.region,
        operator,
        value: 'EMEA',
      }),
    ),
  ];
  const save = (id: string, rules: Condition[]) =>
    callService({
      action: 'updateDashboard',
      dashboardId,
      saveFilter: { id, name: 'Legacy rules', dataSourceId, connector: 'or', conditions: rules },
    });
  const updated = (await save('legacy', conditions)) as DashboardDocument;
  expect(updated.filterLibrary?.[0].conditions).toEqual(conditions);
  await expectApiError(
    save('typed', [
      { fieldId: fieldIds.region, operator: 'greaterThan', value: 'EMEA', typed: true },
    ]),
    { status: 400, code: 'invalid_filter' },
  );
});

test('a stale edit cannot recreate a deleted filter stored without a revision', async () => {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const dashboard = await createDashboard();
  const dashboardId = dashboard.id;
  const filter = {
    id: 'markets',
    name: 'Markets',
    dataSourceId: source.id,
    connector: 'or',
    conditions: [{ fieldId: source.fieldIds.region, operator: 'equals', value: 'EMEA' }],
  };
  await database()
    .update(dashboards)
    .set({ document: { ...dashboard, filterLibrary: [filter] } })
    .where(eq(dashboards.id, dashboardId));
  const opened = (await openDashboard(dashboardId)).dashboard.filterLibrary![0];
  await callService({ action: 'updateDashboard', dashboardId, deleteFilterId: opened.id });
  await expectApiError(
    callService({
      action: 'updateDashboard',
      dashboardId,
      saveFilter: { ...opened, name: 'Renamed' },
    }),
    { status: 409, code: 'filter_conflict' },
  );
});

test('copying a widget across dashboards keeps its rules independent of matching library IDs', async () => {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const from = await createDashboard();
  const to = await createDashboard();
  for (const dashboard of [from, to]) {
    await callService({
      action: 'updateDashboard',
      dashboardId: dashboard.id,
      saveFilter: {
        id: 'markets',
        name: 'Markets',
        dataSourceId: source.id,
        connector: 'or',
        conditions: [
          {
            fieldId: source.fieldIds.region,
            operator: 'equals',
            value: dashboard === from ? 'APAC' : 'EMEA',
          },
        ],
      },
    });
  }
  const definition = {
    ...scorecardDefinition(source),
    filterIds: ['markets'],
    filter: {
      connector: 'and' as const,
      conditions: [{ fieldId: source.fieldIds.region, operator: 'equals' as const }],
    },
  };
  const card = await addWidget(from.id, definition);
  const copy = (await callService({
    action: 'copyWidget',
    fromDashboardId: from.id,
    dashboardId: to.id,
    pageId: to.pages[0].id,
    widgetId: card.id,
  })) as { widget: DashboardWidget };
  await callService({ action: 'queryWidget', dashboardId: to.id, widgetId: copy.widget.id });
  expect(queryEngine.queryCalls.at(-1)?.parameters).toContain('APAC');
  expect(queryEngine.queryCalls.at(-1)?.parameters).not.toContain('EMEA');
});

test('copying a table from a read-only dashboard leaves historical pivot names behind', async () => {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const from = await createDashboard();
  const to = await createDashboard();
  const key = JSON.stringify([source.fieldIds.region, 'string:private']);
  const table = await addWidget(from.id, {
    type: 'table',
    title: 'Sales',
    dataSourceId: source.id,
    dateRangeFieldId: source.fieldIds.day,
    dimensions: [{ fieldId: source.fieldIds.day }],
    pivotDimension: { fieldId: source.fieldIds.region },
    metrics: [
      {
        source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
        dataType: 'currency',
        resizedWidth: 100,
        pivotWidths: { [key]: 120 },
      },
    ],
    resultLimit: { mode: 'top', amount: 10 },
  });
  const userId = newUserId();
  const userEmail = 'copy@example.com';
  setDirectory([{ id: userId, email: userEmail }]);
  for (const [dashboardId, role] of [
    [from.id, 'viewer'],
    [to.id, 'editor'],
  ] as const) {
    await callService({
      action: 'shareDashboard',
      dashboardId,
      operation: { kind: 'grant', userEmail, role },
    });
  }
  signInAsUser(workspace, userId);
  const copy = (await callService({
    action: 'copyWidget',
    fromDashboardId: from.id,
    dashboardId: to.id,
    pageId: to.pages[0].id,
    widgetId: table.id,
  })) as { widget: DashboardWidget };
  const saved = (await openDashboard(to.id)).dashboard.pages[0].widgets.find(
    (item) => item.id === copy.widget.id,
  );
  for (const widget of [copy.widget, saved]) {
    expect(widget?.definition).toMatchObject({ type: 'table', metrics: [{ resizedWidth: 100 }] });
    expect(widget?.definition).not.toHaveProperty('metrics.0.pivotWidths');
  }
});

test('moving a branch preserves its children, rejects cycles and promotes children of removed or draft pages', async () => {
  await signInToNewWorkspace();
  const {
    id: dashboardId,
    pages: [root],
  } = await createDashboard();
  const other = await addPage(dashboardId, 'Other');
  const nested = (await callService({
    action: 'addPage',
    dashboardId,
    parentId: root.id,
    name: 'July',
  })) as DashboardDocument;
  const july = nested.pages[1]!;
  expect(july.name).toBe('July');
  const added = (await callService({
    action: 'addPage',
    dashboardId,
    parentId: july.id,
    name: 'Awareness',
  })) as DashboardDocument;
  const child = added.pages[2]!;
  await expectApiError(
    callService({ action: 'updatePage', dashboardId, pageId: root.id, parentId: child.id }),
    { status: 400, code: 'invalid_page_parent' },
  );
  const moved = (await callService({
    action: 'updatePage',
    dashboardId,
    pageId: july.id,
    parentId: other.id,
    hidden: true,
  })) as DashboardDocument;
  expect(moved.pages.map((page) => page.id)).toEqual([root.id, other.id, july.id, child.id]);
  const copy = (await callService({
    action: 'duplicateDashboard',
    dashboardId,
    name: 'Copy',
  })) as DashboardDocument;
  expect(copy.pages[3]!.parentId).toBe(copy.pages[2]!.id);
  const link = (await callService({
    action: 'shareDashboard',
    dashboardId,
    operation: { kind: 'createLink' },
  })) as { token: string };
  const shared = (await callService({ action: 'getSharedDashboard', shareToken: link.token })) as {
    dashboard: DashboardDocument;
  };
  expect(shared.dashboard.pages.map((page) => [page.id, page.parentId])).toEqual([
    [root.id, undefined],
    [other.id, undefined],
    [child.id, other.id],
  ]);
  const removed = (await callService({
    action: 'removePage',
    dashboardId,
    pageId: july.id,
  })) as DashboardDocument;
  expect(removed.pages[2]).toMatchObject({ id: child.id, parentId: other.id });
  const promoted = (await callService({
    action: 'updatePage',
    dashboardId,
    pageId: child.id,
    parentId: null,
    position: 0,
  })) as DashboardDocument;
  expect(promoted.pages[0].id).toBe(child.id);
  expect(promoted.pages[0].parentId).toBeUndefined();
});

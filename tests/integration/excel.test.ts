import { strFromU8, unzipSync } from 'fflate';
import { expect, test, vi } from 'vitest';
import { yesterday } from '#/domain/dates';
import type { DashboardDocument } from '#/domain/schema';
import { queryEngine } from './doubles/query-engine';
import {
  addWidget,
  callService,
  createDashboard,
  postApiRequest,
  seedDataSource,
  scorecardDefinition,
  signInToNewWorkspace,
} from './fixtures';

test('Excel keeps published order and the same date across table pages at midnight', async ({
  onTestFinished,
}) => {
  const source = await seedDataSource(await signInToNewWorkspace());
  const { id: dashboardId, updatedAt } = await createDashboard();
  const table = await addWidget(dashboardId, {
    type: 'table',
    title: 'Revenue',
    dataSourceId: source.id,
    dateRangeFieldId: source.fieldIds.day,
    dimensions: [{ fieldId: source.fieldIds.region }],
    metrics: [
      {
        source: { kind: 'field', fieldId: source.fieldIds.revenue, aggregation: 'sum' },
        dataType: 'currency',
      },
    ],
    resultLimit: { mode: 'pagination', amount: 1 },
  });
  const request = {
    action: 'exportExcel',
    dashboardId,
    updatedAt,
    controlState: {
      dateRange: { startDate: yesterday, endDate: yesterday },
    },
  };
  expect((await postApiRequest(request)).status).toBe(409);
  for (const name of ['Draft', 'Notes/Context']) {
    const doc = (await callService({
      action: 'addPage',
      dashboardId,
      name,
      hidden: name === 'Draft',
    })) as DashboardDocument;
    for (let i = 0; i < 2; i++)
      await callService({
        action: 'addWidget',
        dashboardId,
        pageId: doc.pages.at(-1)!.id,
        width: 4,
        height: 3,
        definition: { type: 'text', content: { schemaVersion: 'markdown-v1', document: name } },
      });
  }
  const { dashboard } = (await callService({ action: 'getDashboard', dashboardId })) as {
    dashboard: DashboardDocument;
  };
  request.updatedAt = dashboard.updatedAt;
  const rows = [
    { dimension_1: 'North', metric_1: 10, secret: 'never export' },
    { dimension_1: 'South', metric_1: 125.25 },
  ];
  // The dashboard defaults to Europe/Berlin. Cross local midnight after page one.
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date('2026-01-15T22:59:59Z'));
  queryEngine.answerWith((req) => {
    vi.setSystemTime(new Date('2026-01-15T23:00:01Z'));
    return {
      body: {
        ok: true,
        data: req.operation === 'query' && req.sql.includes('OFFSET 1') ? rows.slice(1) : rows,
        metrics: { queryDurationMs: 1, queueDurationMs: 0, resultBytes: 2 },
      },
    };
  });
  const response = await postApiRequest(request);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('spreadsheetml.sheet');
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const workbook = strFromU8(files['xl/workbook.xml']!);
  expect([...workbook.matchAll(/<sheet .*?name="([^"]+)"/g)].map((m) => m[1])).toEqual([
    dashboard.pages[0]!.name + ' - Revenue',
    'Notes Context - Text',
    'Notes Context - Text (2)',
  ]);
  const strings = strFromU8(files['xl/worksheets/sheet1.xml']!);
  expect(strings).toContain('2026-01-14 – 2026-01-14');
  expect(queryEngine.queryCalls).toHaveLength(2);
  for (const call of queryEngine.queryCalls)
    expect(call.parameters).toEqual(['2026-01-14', '2026-01-14']);
  expect(strings).toContain('North');
  expect(strings).toContain('South');
  expect(strings).not.toContain('never export');
  expect(strFromU8(files['xl/worksheets/sheet1.xml']!)).toContain('<v>125.25</v>');
  const single = await postApiRequest({ ...request, widgetId: table.id });
  const singleFiles = unzipSync(new Uint8Array(await single.arrayBuffer()));
  expect(strFromU8(singleFiles['xl/workbook.xml']!).match(/<sheet /g)).toHaveLength(1);
  expect(strFromU8(singleFiles['xl/worksheets/sheet1.xml']!)).toContain('South');
});

test('revoking a link while a query runs prevents the workbook download', async () => {
  const source = await seedDataSource(await signInToNewWorkspace());
  const { id: dashboardId } = await createDashboard();
  await addWidget(dashboardId, scorecardDefinition(source));
  const { token } = (await callService({
    action: 'shareDashboard',
    dashboardId,
    operation: { kind: 'createLink' },
  })) as { token: string };
  const { dashboard } = (await callService({
    action: 'getSharedDashboard',
    shareToken: token,
  })) as { dashboard: DashboardDocument };
  queryEngine.answerWith(async () => {
    await callService({
      action: 'shareDashboard',
      dashboardId,
      operation: { kind: 'revokeLink', token },
    });
    return {
      body: {
        ok: true,
        data: [{ metric_1: 100 }],
        metrics: { queryDurationMs: 1, queueDurationMs: 0, resultBytes: 2 },
      },
    };
  });
  const response = await postApiRequest({
    action: 'exportExcel',
    dashboardId,
    shareToken: token,
    updatedAt: dashboard.updatedAt,
    controlState: {},
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ ok: false, error: { code: 'invalid_share_link' } });
});

test('a stalled request body times out before Excel generation', async ({ onTestFinished }) => {
  await signInToNewWorkspace();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockImplementationOnce(() => timeout(10));
  onTestFinished(() => {
    deadline.mockRestore();
  });
  const response = await postApiRequest(new ReadableStream<Uint8Array>());
  expect(response.status).toBe(408);
  expect(await response.json()).toMatchObject({ error: { code: 'request_timeout' } });
});

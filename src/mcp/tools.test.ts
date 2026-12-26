import { expect, test } from 'vitest';
import { listTools, toolRequest } from './tools';
import { pageTools } from '#/webmcp/catalog';

test('remote tools cover both authenticated contexts without browser operations or share credentials', () => {
  const access = {
    isAdmin: true,
    isEditor: true,
    canEdit: true,
    canCreate: true,
    canManageDataSources: true,
  };
  const expected = new Set(
    [...pageTools(access), ...pageTools({ ...access, dashboardId: 'dashboard' })].map(
      (tool) => tool.action,
    ),
  );
  for (const name of [
    'undo',
    'redo',
    'beginDatasourceConnection',
    'disconnectDatasourceConnection',
    'listDatasourceConnections',
    'browseDatasource',
  ] as const) {
    expected.delete(name);
    expect(() => toolRequest(name, {}, true)).toThrow('Unknown tool');
  }
  const all = listTools(true);
  expect(new Set(all.map((tool) => tool.name))).toEqual(expected);
  expect(JSON.stringify(all)).not.toContain('shareToken');
  const registration = all.find((tool) => tool.name === 'registerDatasource')!.inputSchema
    .properties as Record<string, unknown>;
  // Catalogue formulas can name a dialect even when the provider is unavailable.
  expect(JSON.stringify([registration.backend, registration.location])).not.toContain('bigquery');
  expect(listTools(false)).toEqual(all.filter((tool) => tool.annotations.readOnlyHint));
  expect(all.find((tool) => tool.name === 'shareDashboard')?._meta).toEqual({
    'com.yresonance/danger-level': 'critical',
  });
  expect(() =>
    toolRequest(
      'registerDatasource',
      {
        name: 'Existing account',
        location: { kind: 'bigquery', project: 'sample-project', dataset: 'data', table: 'rows' },
      },
      true,
    ),
  ).toThrow('Connect BigQuery');
});

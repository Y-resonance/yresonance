import { expect, test } from 'vitest';
import {
  callService,
  expectApiError,
  seedDataSource,
  signInAsColleague,
  signInToNewWorkspace,
} from './fixtures';
import type { DatasourceDescription } from '#/domain/datasource-fields';
import { definitionsFromSource } from '#/domain/metric-catalogue';

test('catalogues copy compatible entries once, preserve overrides and overwrite in place', async () => {
  const workspace = await signInToNewWorkspace();
  const source = await seedDataSource(workspace);
  const other = await seedDataSource(workspace);
  const describe = async (dataSourceId = source.id) =>
    (await callService({ action: 'describeDatasource', dataSourceId })) as DatasourceDescription;
  const metric = {
    name: 'Sales',
    canonicalName: 'sales',
    expression: 'sum(revenue)',
    semanticType: 'currency',
  };
  const catalogue = {
    id: 'social',
    name: 'Paid social',
    fields: [
      { canonicalName: 'Region', description: 'Market' },
      { canonicalName: 'spend', semanticType: 'currency' },
    ],
    metrics: [
      metric,
      { ...metric, name: 'CPM', canonicalName: 'cpm', expression: 'sum(spend)' },
      { ...metric, name: 'Native', canonicalName: 'native', formulaDialect: 'bigquery' },
    ],
  };
  const save = {
    action: 'saveMetricCatalogues',
    settings: { revision: 0, defaultId: catalogue.id, catalogues: [catalogue] },
  };
  await callService(save);
  await expectApiError(callService(save), { status: 409, code: 'catalogue_conflict' });
  const apply = { action: 'applyMetricCatalogue', dataSourceId: source.id, definitions: catalogue };
  expect(await callService({ ...apply, previewOnly: true })).toMatchObject({
    changes: expect.arrayContaining([
      expect.stringMatching(/Skipped spend.*missing/),
      expect.stringMatching(/Skipped CPM.*spend/),
      expect.stringMatching(/Skipped Native.*incompatible/),
    ]),
  });
  expect((await describe()).libraryMetrics).toEqual([]);
  await callService(apply);
  const original = await describe();
  expect(original.libraryMetrics).toMatchObject([metric]);
  expect(definitionsFromSource(original).metrics).toMatchObject([metric]);
  expect((await describe(other.id)).libraryMetrics).toEqual([]);
  await callService({
    action: 'saveMetricCatalogues',
    settings: { revision: 1, defaultId: null, catalogues: [] },
  });
  await callService({
    action: 'updateFieldMetadata',
    dataSourceId: source.id,
    columnName: 'region',
    patch: { description: 'Local' },
  });
  const changed = {
    ...apply,
    definitions: {
      ...catalogue,
      metrics: [{ ...metric, expression: 'avg(revenue)', description: 'Average' }],
    },
  };
  await callService(changed);
  const filled = await describe();
  expect(filled.fields.find((f) => f.columnName === 'region')?.description).toBe('Local');
  expect(filled.libraryMetrics).toMatchObject([
    { ...metric, description: 'Average', id: original.libraryMetrics[0]!.id },
  ]);
  await callService({ ...changed, overwrite: true });
  const replaced = await describe();
  expect(replaced.fields.find((f) => f.columnName === 'region')?.description).toBe('Market');
  expect(replaced.libraryMetrics).toMatchObject([
    { id: original.libraryMetrics[0]!.id, expression: 'avg(revenue)' },
  ]);
  signInAsColleague(workspace);
  for (const request of [save, apply])
    await expectApiError(callService(request), { status: 403, code: 'catalogue_admin_required' });
});

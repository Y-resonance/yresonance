import { expect, test, vi } from 'vitest';
import * as records from '#/server/records.server';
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
  await callService({
    ...apply,
    overwrite: true,
    definitions: {
      fields: [{ canonicalName: 'region', description: '' }],
      metrics: [{ ...metric, description: ' ' }],
    },
  });
  const preserved = await describe();
  expect(preserved.fields.find((f) => f.columnName === 'region')?.description).toBe('Market');
  expect(preserved.libraryMetrics).toMatchObject([{ description: 'Average' }]);
  const lastRegion = {
    name: 'Last region',
    canonicalName: 'last_region',
    expression: 'max(region)',
    semanticType: 'text',
  };
  await callService({ ...apply, definitions: { fields: [], metrics: [lastRegion] } });
  expect(definitionsFromSource(await describe()).metrics).toContainEqual(
    expect.objectContaining(lastRegion),
  );
  signInAsColleague(workspace);
  for (const request of [save, apply])
    await expectApiError(callService(request), { status: 403, code: 'catalogue_admin_required' });
});

test('hidden inputs to calculated fields do not suppress unrelated aggregate metrics', async () => {
  const workspace = await signInToNewWorkspace();
  const { id: dataSourceId } = await seedDataSource(workspace);
  await callService({
    action: 'upsertCalculatedField',
    dataSourceId,
    name: 'Sales tax',
    expression: 'revenue * 0.19',
    role: 'metric',
    semanticType: 'currency',
  });
  await callService({
    action: 'updateFieldMetadata',
    dataSourceId,
    columnName: 'revenue',
    patch: { hidden: true },
  });
  const regions = {
    name: 'Regions',
    canonicalName: 'regions',
    expression: 'count(region)',
    semanticType: 'count',
  };
  const preview = await callService({
    action: 'applyMetricCatalogue',
    dataSourceId,
    previewOnly: true,
    definitions: {
      fields: [],
      metrics: [
        regions,
        { ...regions, name: 'Sales', canonicalName: 'sales', expression: 'sum(reVenue)' },
      ],
    },
  });
  expect(preview).toMatchObject({
    definitions: { metrics: [regions] },
    changes: expect.arrayContaining(['Skipped Sales · hidden field reVenue']),
  });
});

test('a concurrent description edit does not prevent filling a missing aggregation', async () => {
  const { id: dataSourceId } = await seedDataSource(await signInToNewWorkspace());
  const load = records.loadQueryContext;
  const snapshot = vi.spyOn(records, 'loadQueryContext').mockImplementationOnce(async (...args) => {
    const context = await load(...args);
    await callService({
      action: 'updateFieldMetadata',
      dataSourceId,
      columnName: 'region',
      patch: { description: 'Edited locally' },
    });
    return context;
  });
  try {
    await callService({
      action: 'applyMetricCatalogue',
      dataSourceId,
      definitions: {
        fields: [
          {
            canonicalName: 'region',
            description: 'From catalogue',
            defaultAggregation: 'countDistinct',
          },
        ],
        metrics: [],
      },
    });
  } finally {
    snapshot.mockRestore();
  }
  const source = (await callService({
    action: 'describeDatasource',
    dataSourceId,
  })) as DatasourceDescription;
  expect(source.fields.find((f) => f.columnName === 'region')).toMatchObject({
    description: 'Edited locally',
    defaultAggregation: 'countDistinct',
  });
});

test('catalogues keep field types and aggregations compatible', async () => {
  const { id: dataSourceId } = await seedDataSource(await signInToNewWorkspace());
  const result = await callService({
    action: 'applyMetricCatalogue',
    dataSourceId,
    overwrite: true,
    definitions: {
      fields: [
        { canonicalName: 'region', description: 'Market', defaultAggregation: 'sum' },
        { canonicalName: 'revenue', semanticType: 'text', defaultAggregation: 'average' },
        { canonicalName: 'day', semanticType: 'count', defaultAggregation: 'max' },
      ],
      metrics: [],
    },
  });
  expect(result).toMatchObject({
    changes: expect.arrayContaining([
      expect.stringMatching(/Skipped region.*sum/),
      expect.stringMatching(/Skipped revenue.*average/),
    ]),
  });
  const source = (await callService({
    action: 'describeDatasource',
    dataSourceId,
  })) as DatasourceDescription;
  expect(source.fields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        columnName: 'region',
        description: 'Market',
        defaultAggregation: null,
      }),
      expect.objectContaining({
        columnName: 'revenue',
        semanticType: 'currency',
        defaultAggregation: 'sum',
      }),
      expect.objectContaining({
        columnName: 'day',
        semanticType: 'count',
        defaultAggregation: 'max',
      }),
    ]),
  );
});

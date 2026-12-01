import { describe, expect, it } from 'vitest';
import type { ApiExecutor } from '#/api/query';
import type { DatasourceDescription } from '#/domain/datasource-fields';
import { defaultDefinition } from './datasource';

const field = (
  id: string,
  role: 'dimension' | 'metric',
  semanticType: 'text' | 'date' | 'count',
) => ({
  id,
  columnName: id,
  canonicalName: id,
  label: id,
  role,
  semanticType,
  defaultAggregation: role === 'metric' ? ('sum' as const) : null,
  description: null,
});

const description: DatasourceDescription = {
  id: 'source',
  name: 'Campaigns',
  // The text dimension comes first, so picking the date proves it is preferred over field order.
  fields: [
    field('campaign', 'dimension', 'text'),
    field('date', 'dimension', 'date'),
    field('clicks', 'metric', 'count'),
  ],
  calculatedFields: [],
  libraryMetrics: [],
};
const callApi = (async () => description) as ApiExecutor;
const source = { id: 'source', name: 'Campaigns' };

describe('defaultDefinition', () => {
  it('starts time-series widgets on the date field', async () => {
    const line = await defaultDefinition(callApi, 'line', source);
    const bar = await defaultDefinition(callApi, 'bar', source);
    const table = await defaultDefinition(callApi, 'table', source);

    expect(line).toMatchObject({ dimension: { fieldId: 'date' }, dateRangeFieldId: 'date' });
    expect(bar).toMatchObject({ dimension: { fieldId: 'date' } });
    expect(bar).not.toHaveProperty('limit');
    expect(table).toMatchObject({
      dimensions: [{ fieldId: 'date' }],
      resultLimit: { mode: 'pagination' },
    });
  });

  it('keeps a categorical dimension for pies and filter controls', async () => {
    expect(await defaultDefinition(callApi, 'pie', source)).toMatchObject({
      dimension: { fieldId: 'campaign' },
    });
    expect(await defaultDefinition(callApi, 'control', source)).toMatchObject({
      fieldId: 'campaign',
    });
  });
});

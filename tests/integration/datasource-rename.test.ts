import { describe, expect, test } from 'vitest';
import { callService, expectApiError, seedDataSource, signInToNewWorkspace } from './fixtures';

async function listedSources() {
  return (await callService({ action: 'listDataSources' })) as Array<{
    id: string;
    name: string;
    cachePolicy?: unknown;
  }>;
}

describe('datasource rename', () => {
  test('a rename keeps the caching policy and shows up in the datasource list', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const cachePolicy = { mode: 'duration', ttlSeconds: 60 };
    await callService({ action: 'updateDatasource', dataSourceId: source.id, cachePolicy });

    await callService({
      action: 'updateDatasource',
      dataSourceId: source.id,
      name: '  Q4 spend  ',
    });

    expect((await listedSources()).find((row) => row.id === source.id)).toMatchObject({
      name: 'Q4 spend',
      cachePolicy,
    });
  });

  test('a name already used in the workspace is rejected', async () => {
    const workspace = await signInToNewWorkspace();
    const first = await seedDataSource(workspace);
    const second = await seedDataSource(workspace);

    await expectApiError(
      callService({ action: 'updateDatasource', dataSourceId: second.id, name: first.name }),
      { status: 409, code: 'datasource_name_taken' },
    );
    expect((await listedSources()).find((row) => row.id === second.id)?.name).toBe(second.name);
  });

  test('two concurrent renames to the same name leave one winner and one 409', async () => {
    const workspace = await signInToNewWorkspace();
    const sources = [await seedDataSource(workspace), await seedDataSource(workspace)];

    const results = await Promise.allSettled(
      sources.map((source) =>
        callService({ action: 'updateDatasource', dataSourceId: source.id, name: 'Shared' }),
      ),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [rejected] = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    );
    await expectApiError(Promise.reject(rejected), { status: 409, code: 'datasource_name_taken' });
  });

  test('an update without a name or cache policy is rejected', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);

    await expectApiError(callService({ action: 'updateDatasource', dataSourceId: source.id }), {
      status: 400,
      code: 'datasource_update_empty',
    });
  });

  test('another workspace may use the same name', async () => {
    const other = await signInToNewWorkspace();
    const taken = await seedDataSource(other);
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);

    await callService({ action: 'updateDatasource', dataSourceId: source.id, name: taken.name });

    expect((await listedSources()).find((row) => row.id === source.id)?.name).toBe(taken.name);
  });
});

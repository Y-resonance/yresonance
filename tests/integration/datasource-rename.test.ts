import { describe, expect, test } from 'vitest';
import { setDirectory } from './doubles/auth';
import {
  callService,
  createDashboard,
  expectApiError,
  newUserId,
  seedDataSource,
  signInAsOwner,
  signInAsUser,
  signInToNewWorkspace,
} from './fixtures';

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

  test('dashboard viewers cannot rename a datasource or change its caching, editors can', async () => {
    const workspace = await signInToNewWorkspace();
    const source = await seedDataSource(workspace);
    const dashboard = await createDashboard('Client report');
    const [viewer, editor] = [newUserId(), newUserId()];
    setDirectory([
      { id: workspace.userId, email: 'owner@example.com', name: 'Owner' },
      { id: viewer, email: 'client@example.com', name: 'Client' },
      { id: editor, email: 'manager@example.com', name: 'Manager' },
    ]);
    for (const [userEmail, role] of [
      ['client@example.com', 'viewer'],
      ['manager@example.com', 'editor'],
    ] as const)
      await callService({
        action: 'shareDashboard',
        dashboardId: dashboard.id,
        operation: { kind: 'grant', userEmail, role },
      });

    signInAsUser(workspace, viewer);
    expect(await callService({ action: 'bootstrap' })).toMatchObject({ isEditor: false });
    for (const change of [{ name: 'Renamed' }, { cachePolicy: { mode: 'disabled' } }] as const)
      await expectApiError(
        callService({ action: 'updateDatasource', dataSourceId: source.id, ...change }),
        { status: 403, code: 'datasource_edit_denied' },
      );

    signInAsUser(workspace, editor);
    expect(await callService({ action: 'bootstrap' })).toMatchObject({ isEditor: true });
    await callService({ action: 'updateDatasource', dataSourceId: source.id, name: 'Renamed' });

    signInAsOwner(workspace);
    expect((await listedSources()).find((row) => row.id === source.id)?.name).toBe('Renamed');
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

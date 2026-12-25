import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { apiRequestSchema } from '#/api/contracts';
import { dashboardReceipts, dashboards } from '#/db/schema';
import { hashJson } from '#/domain/hash';
import { requireSession } from '#/server/auth.server';
import { database, inTransaction } from '#/server/database.server';
import { authorizeDashboard } from '#/server/dashboard-access.server';
import { locksHeldByOthers, persistDashboard } from '#/server/dashboard-records.server';
import {
  duplicateDashboard,
  getDashboard,
  insertDashboard,
  listDashboards,
  deleteDashboard,
} from '#/server/dashboards.server';
import { ApiError } from '#/server/errors';
import { buildDocument } from './definition.server';
import { publicDefinition } from './definition';

export function dashboardRef(resource: string, id: string, revision: string) {
  return { id, url: new URL('/dashboards/' + encodeURIComponent(id), resource).href, revision };
}

export async function readDashboard(resource: string, id: string, edit: boolean) {
  const { dashboard, role, sharing, assets, dataSources, controlState } = await getDashboard(
    id,
    undefined,
    edit,
  );
  return {
    ...dashboardRef(resource, id, dashboard.updatedAt),
    definition: publicDefinition(dashboard),
    role,
    sharing,
    assets,
    dataSources,
    controlState,
  };
}

export async function dashboardList(resource: string, params: URLSearchParams) {
  const limit = z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .parse(params.get('limit') ?? 50);
  const cursor = params.get('cursor') ?? '';
  const rows = (await listDashboards())
    .filter((row) => row.id > cursor)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    items: rows
      .slice(0, limit)
      .map(({ id, updatedAt, name, favorite, widgetCount, dataSourceIds }) => ({
        ...dashboardRef(resource, id, updatedAt),
        name,
        favorite,
        widgetCount,
        dataSourceIds,
      })),
    nextCursor: rows.length > limit ? rows[limit - 1].id : null,
  };
}

export async function checkRevision(
  id: string,
  match: string | null,
  role: 'viewer' | 'editor' = 'editor',
) {
  await authorizeDashboard(id, role);
  const [row] = await database()
    .select({ revision: dashboards.updatedAt })
    .from(dashboards)
    .where(eq(dashboards.id, id))
    .for('update');
  if (!row || (match !== null && match !== '"' + row.revision + '"'))
    throw new ApiError(409, 'dashboard_conflict', 'Reload the dashboard and reapply your edit.');
}

export async function removeDashboard(id: string, match: string | null) {
  return inTransaction(async () => {
    await checkRevision(id, match);
    if ((await locksHeldByOthers(database(), id, {})).length)
      throw new ApiError(423, 'widget_locked', 'A widget is locked.');
    return deleteDashboard(id);
  });
}

export async function writeDashboard(
  resource: string,
  operation: 'createDashboard' | 'duplicateDashboard' | 'replaceDashboard',
  id: string,
  body: unknown,
  headers: Headers,
  clientId: string,
) {
  const key = headers.get('Idempotency-Key');
  const match = headers.get('If-Match');
  if (operation === 'replaceDashboard' && !match)
    throw new ApiError(428, 'revision_required', 'Send the current ETag in If-Match.');
  if (!key || key.length > 200)
    throw new ApiError(400, 'key_required', 'Send an Idempotency-Key of up to 200 characters.');
  const { userId, workspace } = await requireSession();
  const receiptKey = await hashJson([workspace.id, userId, clientId, key]);
  const fingerprint = await hashJson([operation, id, match, body]);
  return inTransaction(async () => {
    const db = database();
    await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${receiptKey},0))`);
    const prior = await db.query.dashboardReceipts.findFirst({
      where: eq(dashboardReceipts.key, receiptKey),
    });
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new ApiError(409, 'key_conflict', 'Use a fresh key for a different request.');
      await authorizeDashboard(prior.dashboardId, 'viewer');
      return dashboardRef(resource, prior.dashboardId, prior.revision);
    }
    if (id) await checkRevision(id, match);
    async function save() {
      if (operation === 'duplicateDashboard') {
        const input = apiRequestSchema.parse({
          ...z.record(z.string(), z.unknown()).parse(body),
          action: 'duplicateDashboard',
          dashboardId: id,
        });
        if (input.action === 'duplicateDashboard') return duplicateDashboard(input);
      }
      const access = id ? await authorizeDashboard(id, 'editor') : undefined;
      const document = await buildDocument(body, access?.document);
      if (access) {
        await persistDashboard(access, document, { newVersion: true });
      } else await insertDashboard(document);
      return document;
    }
    const saved = await save();
    await db.insert(dashboardReceipts).values({
      workspaceId: workspace.id,
      key: receiptKey,
      fingerprint,
      dashboardId: saved.id,
      revision: saved.updatedAt,
    });
    return dashboardRef(resource, saved.id, saved.updatedAt);
  });
}

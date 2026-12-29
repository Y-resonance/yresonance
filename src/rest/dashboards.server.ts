import { and, eq, sql } from 'drizzle-orm';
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

// Generated IDs also appear in existing browser links. Client IDs are local to the workspace.
export async function resolveDashboardId(id: string) {
  if (id.startsWith('dash_')) return id;
  const { workspace } = await requireSession();
  const row = await database().query.dashboards.findFirst({
    columns: { id: true },
    where: and(eq(dashboards.workspaceId, workspace.id), eq(dashboards.restId, id)),
  });
  if (!row) throw new ApiError(404, 'dashboard_not_found', 'Dashboard not found.');
  return row.id;
}

function dashboardRef(resource: string, id: string, revision: string, restId = id) {
  return {
    id: restId,
    url: new URL('/dashboards/' + encodeURIComponent(id), resource).href,
    revision,
  };
}

export async function readDashboard(resource: string, id: string, edit: boolean, restId = id) {
  const { dashboard, role, sharing, assets, dataSources, controlState } = await getDashboard(
    id,
    undefined,
    edit,
  );
  return {
    ...dashboardRef(resource, id, dashboard.updatedAt, restId),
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
    .map((row) => ({ ...row, publicId: row.restId ?? row.id }))
    .filter((row) => row.publicId > cursor)
    .sort((a, b) => (a.publicId < b.publicId ? -1 : 1));
  return {
    items: rows
      .slice(0, limit)
      .map(({ id, publicId, updatedAt, name, favorite, widgetCount, dataSourceIds }) => ({
        ...dashboardRef(resource, id, updatedAt, publicId),
        name,
        favorite,
        widgetCount,
        dataSourceIds,
      })),
    nextCursor: rows.length > limit ? rows[limit - 1].publicId : null,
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
  const put = operation === 'replaceDashboard';
  const createById = put && match === null;
  if (createById && id.startsWith('dash_'))
    throw new ApiError(428, 'revision_required', 'Send the current ETag in If-Match.');
  if (createById && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id))
    throw new ApiError(
      400,
      'invalid_dashboard_id',
      'Use 1–128 letters, digits, hyphens or underscores, starting with a letter or digit.',
    );
  if (key !== null && (!key || key.length > 200))
    throw new ApiError(400, 'invalid_key', 'Use 1–200 characters for Idempotency-Key.');

  async function save() {
    if (operation === 'duplicateDashboard') {
      const dashboardId = await resolveDashboardId(id);
      await checkRevision(dashboardId, match);
      const input = apiRequestSchema.parse({
        ...z.record(z.string(), z.unknown()).parse(body),
        action: 'duplicateDashboard',
        dashboardId,
      });
      if (input.action === 'duplicateDashboard') return duplicateDashboard(input);
    }
    if (put && !createById) {
      const dashboardId = await resolveDashboardId(id);
      await checkRevision(dashboardId, match);
      const access = await authorizeDashboard(dashboardId, 'editor');
      const document = await buildDocument(body, access.document);
      await persistDashboard(access, document, { newVersion: true });
      return document;
    }
    const document = await buildDocument(body);
    await insertDashboard(document, createById ? id : undefined);
    return document;
  }

  return inTransaction(async () => {
    const db = database();
    const publicId = put ? id : undefined;
    if (!key) {
      const saved = await save();
      return dashboardRef(resource, saved.id, saved.updatedAt, publicId);
    }
    const { userId, workspace } = await requireSession();
    const receiptKey = await hashJson([workspace.id, userId, clientId, key]);
    const fingerprint = await hashJson([operation, id, match, body]);
    await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${receiptKey},0))`);
    const prior = await db.query.dashboardReceipts.findFirst({
      where: eq(dashboardReceipts.key, receiptKey),
    });
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new ApiError(409, 'key_conflict', 'Use a fresh key for a different request.');
      await authorizeDashboard(prior.dashboardId, 'viewer');
      return dashboardRef(resource, prior.dashboardId, prior.revision, publicId);
    }
    const saved = await save();
    await db.insert(dashboardReceipts).values({
      workspaceId: workspace.id,
      key: receiptKey,
      fingerprint,
      dashboardId: saved.id,
      revision: saved.updatedAt,
    });
    return dashboardRef(resource, saved.id, saved.updatedAt, publicId);
  });
}

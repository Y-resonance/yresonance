import { dashboardWidgets } from '#/domain/schema';
import type { newLibraryMetricValues } from './formulas.server';
import { type DashboardDocument, dashboardDocumentSchema } from '#/domain/schema';
import {
  dashboards,
  dashboardEditSteps,
  dashboardPresence,
  dashboardVersions,
  libraryMetrics,
  widgetLocks,
} from '#/db/schema';
import { and, desc, eq, gt, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import { ApiError } from './errors';
import { database } from './database.server';
import { editSessionId } from './edit-session.server';
import type { SessionContext } from './auth.server';
import {
  burstKey,
  documentChanges,
  editedWidgetIds,
  guardedWidgetIds,
  continuesFrom,
  mergeChanges,
  type DocumentChange,
} from '#/domain/document-changes';
import {
  EDIT_CLAIM_MS,
  UNDO_BURST_MS,
  UNDO_LIMIT,
  UNDO_RETENTION_MS,
  VERSION_LIMIT,
  VERSION_MERGE_MS,
} from '#/domain/collaboration';
import { widgetLabel } from '#/domain/widget-label';

type Transaction = Parameters<Parameters<ReturnType<typeof database>['transaction']>[0]>[0];

/** The loaded dashboard a write starts from, as `authorizeDashboard` returns it. */
export interface DashboardAccess {
  document: DashboardDocument;
  row: { updatedAt: string };
  session: SessionContext | null;
}

/**
 * The single write path for dashboard documents. In one transaction it stores `next` if nobody
 * saved since `access` was loaded, refuses changing or deleting a widget another session holds,
 * keeps the version history, records the session's undo step and briefly claims edited widgets.
 * `undo: false` is for undo and redo themselves, which move their step in `inTransaction`;
 * `newVersion` keeps a restore from merging into the latest version.
 */
export async function persistDashboard(
  access: DashboardAccess,
  next: DashboardDocument,
  options: {
    libraryMetric?: ReturnType<typeof newLibraryMetricValues>;
    undo?: boolean;
    newVersion?: boolean;
    inTransaction?: (tx: Transaction) => Promise<void>;
  } = {},
) {
  // Undo can remove a library entry another editor has since attached.
  const filters = new Map(next.filterLibrary?.map((filter) => [filter.id, filter.dataSourceId]));
  for (const page of next.pages) {
    if (
      page.filterIds?.some((id) => !filters.has(id)) ||
      page.widgets.some(
        ({ definition: d }) =>
          'dataSourceId' in d && d.filterIds?.some((id) => filters.get(id) !== d.dataSourceId),
      )
    )
      throw new ApiError(409, 'filter_conflict', 'A linked filter has changed. Refresh and retry.');
  }
  dashboardDocumentSchema.parse(next);
  const previous = access.document;
  const userId = access.session?.userId;
  const sessionId = editSessionId();
  const changes = documentChanges(previous, next);
  const now = new Date().toISOString();
  await database().transaction(async (tx) => {
    const saved = await tx
      .update(dashboards)
      .set({ name: next.name, document: next, updatedAt: next.updatedAt })
      .where(and(eq(dashboards.id, next.id), eq(dashboards.updatedAt, access.row.updatedAt)))
      .returning({ id: dashboards.id });
    if (!saved.length)
      throw new ApiError(
        409,
        'dashboard_conflict',
        'This dashboard changed while saving. Reload it and retry your edit.',
      );
    // The update holds the row lock until everything below commits with it.
    await assertWidgetsUnlocked(tx, previous, guardedWidgetIds(changes), { sessionId, userId });
    if (options.libraryMetric) await tx.insert(libraryMetrics).values(options.libraryMetric);
    await recordVersion(tx, previous, next, userId ?? null, now, options.newVersion ?? false);
    if (sessionId && userId && changes.length) {
      if (options.undo !== false)
        await recordUndoStep(tx, next.id, { sessionId, userId }, changes, now);
      await claimEditedWidgets(tx, next.id, editedWidgetIds(changes), { sessionId, userId }, now);
    }
    await options.inTransaction?.(tx);
  });
}

/** Locks held by other sessions on these widgets, with the holder's name when they are present. */
export async function locksHeldByOthers(
  db: Transaction | ReturnType<typeof database>,
  dashboardId: string,
  actor: { sessionId?: string; userId?: string },
  widgetIds?: string[],
) {
  if (widgetIds && !widgetIds.length) return [];
  const now = new Date().toISOString();
  return db
    .select({
      widgetId: widgetLocks.widgetId,
      userId: widgetLocks.userId,
      name: dashboardPresence.name,
    })
    .from(widgetLocks)
    .leftJoin(
      dashboardPresence,
      and(
        eq(dashboardPresence.dashboardId, widgetLocks.dashboardId),
        eq(dashboardPresence.sessionId, widgetLocks.sessionId),
      ),
    )
    .where(
      and(
        eq(widgetLocks.dashboardId, dashboardId),
        gt(widgetLocks.expiresAt, now),
        widgetIds ? inArray(widgetLocks.widgetId, widgetIds) : undefined,
        actor.sessionId && actor.userId
          ? sql`not (${widgetLocks.sessionId} = ${actor.sessionId} and ${widgetLocks.userId} = ${actor.userId})`
          : undefined,
      ),
    );
}

/** Message for a widget someone else holds, used by saves, undo and restores alike. */
export function lockedMessage(
  document: DashboardDocument,
  lock: { widgetId: string; name: string | null },
) {
  const widget = dashboardWidgets(document).find((item) => item.id === lock.widgetId);
  return `${widget ? widgetLabel(widget) : 'This widget'} is locked by ${lock.name ?? 'another editor'}.`;
}

async function assertWidgetsUnlocked(
  tx: Transaction,
  document: DashboardDocument,
  widgetIds: string[],
  actor: { sessionId?: string; userId?: string },
) {
  const [lock] = await locksHeldByOthers(tx, document.id, actor, widgetIds);
  if (!lock) return;
  console.info('yresonance.widget_locked', { dashboardId: document.id, widgetId: lock.widgetId });
  throw new ApiError(423, 'widget_locked', lockedMessage(document, lock));
}

/**
 * Every save lands in the latest version when the same person saved it less than the merge window
 * ago, otherwise in a new one. The first save after version history existed first keeps the
 * document it replaces, so that one can be restored too.
 */
async function recordVersion(
  tx: Transaction,
  previous: DashboardDocument,
  next: DashboardDocument,
  userId: string | null,
  now: string,
  forceNew: boolean,
) {
  const [latest] = await tx
    .select({
      id: dashboardVersions.id,
      createdBy: dashboardVersions.createdBy,
      createdAt: dashboardVersions.createdAt,
    })
    .from(dashboardVersions)
    .where(eq(dashboardVersions.dashboardId, next.id))
    .orderBy(desc(dashboardVersions.createdAt))
    .limit(1);
  if (!latest)
    await tx.insert(dashboardVersions).values({
      id: `ver_${crypto.randomUUID()}`,
      dashboardId: next.id,
      document: previous,
      createdBy: null,
      createdAt: previous.updatedAt,
      updatedAt: previous.updatedAt,
    });
  if (
    latest &&
    !forceNew &&
    latest.createdBy === userId &&
    Date.parse(latest.createdAt) > Date.parse(now) - VERSION_MERGE_MS
  ) {
    await tx
      .update(dashboardVersions)
      .set({ document: next, updatedAt: next.updatedAt })
      .where(eq(dashboardVersions.id, latest.id));
    return;
  }
  await insertVersion(tx, next, userId);
  const kept = tx
    .select({ id: dashboardVersions.id })
    .from(dashboardVersions)
    .where(eq(dashboardVersions.dashboardId, next.id))
    .orderBy(desc(dashboardVersions.createdAt))
    .limit(VERSION_LIMIT);
  await tx
    .delete(dashboardVersions)
    .where(and(eq(dashboardVersions.dashboardId, next.id), notInArray(dashboardVersions.id, kept)));
}

/** Stores a document as a new version, such as a dashboard's first one. */
export async function insertVersion(
  tx: Transaction,
  document: DashboardDocument,
  userId: string | null,
) {
  await tx.insert(dashboardVersions).values({
    id: `ver_${crypto.randomUUID()}`,
    dashboardId: document.id,
    document,
    createdBy: userId,
    createdAt: document.updatedAt,
    updatedAt: document.updatedAt,
  });
}

/** Pushes a save onto the session's undo stack, merging bursts, and clears its redo stack. */
async function recordUndoStep(
  tx: Transaction,
  dashboardId: string,
  actor: { sessionId: string; userId: string },
  changes: DocumentChange[],
  now: string,
) {
  // The user too: someone signing in to another account in the same tab gets a separate stack.
  const session = and(
    eq(dashboardEditSteps.dashboardId, dashboardId),
    eq(dashboardEditSteps.sessionId, actor.sessionId),
    eq(dashboardEditSteps.userId, actor.userId),
  );
  const mergeKey = burstKey(changes);
  const [top] = await tx
    .select()
    .from(dashboardEditSteps)
    .where(and(session, eq(dashboardEditSteps.stack, 'undo')))
    .orderBy(desc(dashboardEditSteps.seq))
    .limit(1);
  await tx.delete(dashboardEditSteps).where(and(session, eq(dashboardEditSteps.stack, 'redo')));
  if (
    mergeKey &&
    top?.mergeKey === mergeKey &&
    Date.parse(top.updatedAt) > Date.parse(now) - UNDO_BURST_MS &&
    continuesFrom(top.changes, changes)
  ) {
    const merged = mergeChanges(top.changes, changes);
    if (merged.length)
      await tx
        .update(dashboardEditSteps)
        .set({ changes: merged, updatedAt: now })
        .where(eq(dashboardEditSteps.seq, top.seq));
    else await tx.delete(dashboardEditSteps).where(eq(dashboardEditSteps.seq, top.seq));
    return;
  }
  await tx.insert(dashboardEditSteps).values({
    dashboardId,
    sessionId: actor.sessionId,
    userId: actor.userId,
    stack: 'undo',
    changes,
    mergeKey,
    updatedAt: now,
  });
  const kept = tx
    .select({ seq: dashboardEditSteps.seq })
    .from(dashboardEditSteps)
    .where(and(session, eq(dashboardEditSteps.stack, 'undo')))
    .orderBy(desc(dashboardEditSteps.seq))
    .limit(UNDO_LIMIT);
  await tx
    .delete(dashboardEditSteps)
    .where(
      or(
        and(session, notInArray(dashboardEditSteps.seq, kept)),
        and(
          eq(dashboardEditSteps.dashboardId, dashboardId),
          lt(
            dashboardEditSteps.updatedAt,
            new Date(Date.parse(now) - UNDO_RETENTION_MS).toISOString(),
          ),
        ),
      ),
    );
}

/**
 * An agent's edit marks its widget in its user's colour for a moment. A person's edit happens on
 * a widget their selection already holds, so this changes nothing for them.
 */
async function claimEditedWidgets(
  tx: Transaction,
  dashboardId: string,
  widgetIds: string[],
  actor: { sessionId: string; userId: string },
  now: string,
) {
  if (!widgetIds.length) return;
  await tx
    .insert(widgetLocks)
    .values(
      widgetIds.map((widgetId) => ({
        dashboardId,
        widgetId,
        ...actor,
        source: 'edit' as const,
        expiresAt: new Date(Date.parse(now) + EDIT_CLAIM_MS).toISOString(),
      })),
    )
    .onConflictDoUpdate({
      target: [widgetLocks.dashboardId, widgetLocks.widgetId],
      set: {
        sessionId: sql`excluded.session_id`,
        userId: sql`excluded.user_id`,
        source: sql`excluded.source`,
        expiresAt: sql`excluded.expires_at`,
      },
      // Takes over expired claims and renews this session's own edit claim, never a selection.
      setWhere: or(
        lt(widgetLocks.expiresAt, now),
        and(
          eq(widgetLocks.sessionId, actor.sessionId),
          eq(widgetLocks.userId, actor.userId),
          eq(widgetLocks.source, 'edit'),
        ),
      ),
    });
}

export function widgetById(document: DashboardDocument, widgetId: string) {
  const widget = dashboardWidgets(document).find((item) => item.id === widgetId);
  if (!widget) throw new ApiError(404, 'widget_not_found', 'Widget not found.');
  return widget;
}

// updated_at doubles as a version, so successful writes must advance it even in one millisecond.
export function nextDashboardTimestamp(previous: string) {
  return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
}

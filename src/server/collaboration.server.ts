import { and, count, desc, eq, gt, lt, notInArray, or, sql } from 'drizzle-orm';
import { platform } from '#/platform/index.server';
import type { ApiRequest } from '#/api/contracts';
import {
  dashboardEditSteps,
  dashboardPresence,
  dashboardVersions,
  dashboards,
  widgetLocks,
} from '#/db/schema';
import { dashboardDocumentSchema, dashboardWidgets } from '#/domain/schema';
import { guardedWidgetIds, invertChanges, revertChanges } from '#/domain/document-changes';
import { PRESENCE_TTL_MS, pickEditorColor } from '#/domain/collaboration';
import { widgetLabel } from '#/domain/widget-label';
import { recordProductMetric } from '#/observability';
import { authorizeDashboard, authorizePresence } from './dashboard-access.server';
import {
  locksHeldByOthers,
  lockedMessage,
  nextDashboardTimestamp,
  persistDashboard,
} from './dashboard-records.server';
import { database } from './database.server';
import { editSessionId, requireEditSession } from './edit-session.server';
import { ApiError } from './errors';

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

/**
 * The builder's heartbeat. Renews this tab's presence, makes its selection the widgets it holds
 * (claiming free ones, releasing the rest) and returns who else is editing, every held widget and
 * the dashboard's `updatedAt`, so an open builder reloads when someone else saved. `leave` ends the
 * session's presence and locks at once. Session ids are never returned, only whether a lock is
 * this tab's own (`mine`) or the same person's other tab (`you`).
 */
export async function syncPresence(request: Extract<ApiRequest, { action: 'syncPresence' }>) {
  const access = await authorizePresence(
    request.dashboardId,
    !request.leave && request.claims.length > 0,
  );
  const sessionId = requireEditSession();
  const userId = access.userId;
  const db = database();
  const dashboardId = request.dashboardId;
  const now = new Date().toISOString();
  const liveSince = ago(PRESENCE_TTL_MS);
  const ownSession = and(
    eq(dashboardPresence.dashboardId, dashboardId),
    eq(dashboardPresence.sessionId, sessionId),
  );

  // Even an expired session must pass the ownership check before rejoining or leaving.
  const rows = await db
    .select({
      sessionId: dashboardPresence.sessionId,
      userId: dashboardPresence.userId,
      color: dashboardPresence.color,
      lastSeenAt: dashboardPresence.lastSeenAt,
    })
    .from(dashboardPresence)
    .where(
      and(
        eq(dashboardPresence.dashboardId, dashboardId),
        or(eq(dashboardPresence.sessionId, sessionId), gt(dashboardPresence.lastSeenAt, liveSince)),
      ),
    );
  const mine = rows.find((row) => row.sessionId === sessionId);
  if (mine && mine.userId !== userId)
    throw new ApiError(403, 'session_mismatch', 'This editor session belongs to someone else.');
  const ownLocks = and(
    eq(widgetLocks.dashboardId, dashboardId),
    eq(widgetLocks.sessionId, sessionId),
    eq(widgetLocks.userId, userId),
  );

  if (request.leave) {
    await Promise.all([
      db.delete(widgetLocks).where(ownLocks),
      db
        .update(dashboardPresence)
        .set({ lastSeenAt: ago(PRESENCE_TTL_MS * 2) })
        .where(ownSession),
    ]);
    return { left: true };
  }

  const joined = !mine || mine.lastSeenAt <= liveSince;
  if (joined) {
    const [profile] = await platform.auth.directory.users({ userIds: [userId] });
    const present = rows.filter((row) => row.sessionId !== sessionId);
    const values = {
      dashboardId,
      sessionId,
      userId,
      name: profile?.name ?? profile?.email ?? null,
      imageUrl: profile?.imageUrl ?? null,
      color: pickEditorColor(present, userId),
      lastSeenAt: now,
    };
    await db
      .insert(dashboardPresence)
      .values(values)
      .onConflictDoUpdate({
        target: [dashboardPresence.dashboardId, dashboardPresence.sessionId],
        set: values,
      });
  } else await db.update(dashboardPresence).set({ lastSeenAt: now }).where(ownSession);

  const existing = new Set(access.widgetIds);
  const claims = [...new Set(request.claims)].filter((id) => existing.has(id));
  await db
    .delete(widgetLocks)
    .where(
      and(
        ownLocks,
        eq(widgetLocks.source, 'selection'),
        claims.length ? notInArray(widgetLocks.widgetId, claims) : undefined,
      ),
    );
  if (claims.length)
    await db
      .insert(widgetLocks)
      .values(
        claims.map((widgetId) => ({
          dashboardId,
          widgetId,
          sessionId,
          userId,
          source: 'selection' as const,
          expiresAt: ahead(PRESENCE_TTL_MS),
        })),
      )
      // The first session keeps a widget; an expired lock or one of this tab's own is taken over.
      .onConflictDoUpdate({
        target: [widgetLocks.dashboardId, widgetLocks.widgetId],
        set: {
          sessionId: sql`excluded.session_id`,
          userId: sql`excluded.user_id`,
          source: sql`excluded.source`,
          expiresAt: sql`excluded.expires_at`,
        },
        setWhere: sql`(${widgetLocks.sessionId} = excluded.session_id and ${widgetLocks.userId} = excluded.user_id) or ${widgetLocks.expiresAt} <= ${now}`,
      });

  // A joining session cleans up rows of sessions gone for an hour and expired locks.
  if (joined)
    await Promise.all([
      db
        .delete(dashboardPresence)
        .where(
          and(
            eq(dashboardPresence.dashboardId, dashboardId),
            lt(dashboardPresence.lastSeenAt, ago(3_600_000)),
          ),
        ),
      db
        .delete(widgetLocks)
        .where(and(eq(widgetLocks.dashboardId, dashboardId), lt(widgetLocks.expiresAt, now))),
    ]);
  const [live, locks, [dashboard]] = await Promise.all([
    db
      .select({
        userId: dashboardPresence.userId,
        name: dashboardPresence.name,
        imageUrl: dashboardPresence.imageUrl,
        color: dashboardPresence.color,
      })
      .from(dashboardPresence)
      .where(
        and(
          eq(dashboardPresence.dashboardId, dashboardId),
          gt(dashboardPresence.lastSeenAt, liveSince),
        ),
      ),
    db
      .select({
        widgetId: widgetLocks.widgetId,
        sessionId: widgetLocks.sessionId,
        userId: widgetLocks.userId,
        name: dashboardPresence.name,
        color: dashboardPresence.color,
      })
      .from(widgetLocks)
      .leftJoin(
        dashboardPresence,
        and(
          eq(dashboardPresence.dashboardId, widgetLocks.dashboardId),
          eq(dashboardPresence.sessionId, widgetLocks.sessionId),
        ),
      )
      .where(and(eq(widgetLocks.dashboardId, dashboardId), gt(widgetLocks.expiresAt, now))),
    db
      .select({ updatedAt: dashboards.updatedAt })
      .from(dashboards)
      .where(eq(dashboards.id, dashboardId)),
  ]);

  const editors = [
    ...new Map(
      live.filter((row) => row.userId !== userId).map((row) => [row.userId, row]),
    ).values(),
  ];
  const lockList = locks.map((lock) => ({
    widgetId: lock.widgetId,
    userId: lock.userId,
    name: lock.name,
    color: lock.color ?? '#71717a',
    mine: lock.sessionId === sessionId && lock.userId === userId,
    you: lock.userId === userId,
  }));
  const refused = claims.filter(
    (id) => !lockList.some((lock) => lock.widgetId === id && lock.mine),
  );
  if (joined) {
    const editorCount = editors.length + 1;
    console.info('yresonance.dashboard_presence', { dashboardId, editorCount });
    recordProductMetric('dashboard_presence', {
      labels: [dashboardId],
      numbers: [editorCount],
      index: access.workspaceId,
    });
  }
  return {
    updatedAt: dashboard?.updatedAt ?? access.updatedAt,
    editors,
    locks: lockList,
    refused,
    joined,
  };
}

/** The dashboard's versions, newest first, without their documents. */
export async function listVersions(dashboardId: string) {
  await authorizeDashboard(dashboardId, 'editor');
  const rows = await database()
    .select({
      id: dashboardVersions.id,
      createdBy: dashboardVersions.createdBy,
      createdAt: dashboardVersions.createdAt,
      updatedAt: dashboardVersions.updatedAt,
    })
    .from(dashboardVersions)
    .where(eq(dashboardVersions.dashboardId, dashboardId))
    .orderBy(desc(dashboardVersions.createdAt));
  const authorIds = [...new Set(rows.flatMap((row) => (row.createdBy ? [row.createdBy] : [])))];
  const authors = new Map(
    (authorIds.length ? await platform.auth.directory.users({ userIds: authorIds }) : []).map(
      (user) => [user.id, user],
    ),
  );
  return {
    versions: rows.map((row, index) => {
      const author = row.createdBy ? authors.get(row.createdBy) : undefined;
      return {
        ...row,
        authorName: author?.name ?? author?.email ?? undefined,
        authorImageUrl: author?.imageUrl ?? undefined,
        current: index === 0,
      };
    }),
  };
}

async function loadVersion(dashboardId: string, versionId: string) {
  const [version] = await database()
    .select()
    .from(dashboardVersions)
    .where(
      and(eq(dashboardVersions.id, versionId), eq(dashboardVersions.dashboardId, dashboardId)),
    );
  if (!version) throw new ApiError(404, 'version_not_found', 'Version not found.');
  return { ...version, document: dashboardDocumentSchema.parse(version.document) };
}

/** One version with its document, for a read-only preview. */
export async function getVersion(request: Extract<ApiRequest, { action: 'getVersion' }>) {
  await authorizeDashboard(request.dashboardId, 'editor');
  const { document, ...version } = await loadVersion(request.dashboardId, request.versionId);
  return { version, dashboard: document };
}

/**
 * Saves an earlier version's document as a new change, so the restore is itself a version that can
 * be restored away again. Refused while anyone else holds a widget.
 */
export async function restoreVersion(request: Extract<ApiRequest, { action: 'restoreVersion' }>) {
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const session = { sessionId: editSessionId(), userId: access.session!.userId };
  const version = await loadVersion(request.dashboardId, request.versionId);
  const restored = {
    ...version.document,
    id: access.document.id,
    workspaceId: access.document.workspaceId,
    createdBy: access.document.createdBy,
    createdAt: access.document.createdAt,
    updatedAt: nextDashboardTimestamp(access.row.updatedAt),
  };
  await persistDashboard(access, restored, {
    newVersion: true,
    // Checked under the dashboard's row lock, so a widget claimed meanwhile still refuses it.
    inTransaction: async (tx) => {
      const [lock] = await locksHeldByOthers(tx, request.dashboardId, session);
      if (lock)
        throw new ApiError(
          423,
          'widget_locked',
          `${lockedMessage(access.document, lock)} Restore once they are done.`,
        );
    },
  });
  const versionAgeSeconds = Math.round((Date.now() - Date.parse(version.updatedAt)) / 1000);
  console.info('yresonance.version_restore', {
    dashboardId: request.dashboardId,
    versionId: version.id,
    versionAgeSeconds,
  });
  recordProductMetric('dashboard_version_restore', {
    labels: [request.dashboardId],
    numbers: [versionAgeSeconds],
    index: access.document.workspaceId,
  });
  return { dashboard: restored, restoredVersionId: version.id, versionAgeSeconds };
}

/**
 * Undoes or redoes this tab's latest step. A step someone else changed or holds since is dropped
 * with a message instead of overwriting their work; the next call continues with the step below.
 */
export async function undoStep(request: Extract<ApiRequest, { action: 'undo' | 'redo' }>) {
  const direction = request.action;
  const access = await authorizeDashboard(request.dashboardId, 'editor');
  const session = { sessionId: requireEditSession(), userId: access.session!.userId };
  const db = database();
  const own = and(
    eq(dashboardEditSteps.dashboardId, request.dashboardId),
    eq(dashboardEditSteps.sessionId, session.sessionId),
    eq(dashboardEditSteps.userId, session.userId),
  );
  const [step] = await db
    .select()
    .from(dashboardEditSteps)
    .where(and(own, eq(dashboardEditSteps.stack, direction)))
    .orderBy(desc(dashboardEditSteps.seq))
    .limit(1);
  // Read in the same transaction as the step change, so a failed read never reports an error
  // for an undo that was saved.
  const stackDepths = async (executor: Pick<typeof db, 'select'>) => {
    const depths = await executor
      .select({ stack: dashboardEditSteps.stack, steps: count() })
      .from(dashboardEditSteps)
      .where(own)
      .groupBy(dashboardEditSteps.stack);
    const depth = (stack: 'undo' | 'redo') => depths.find((row) => row.stack === stack)?.steps ?? 0;
    return { undoDepth: depth('undo'), redoDepth: depth('redo') };
  };
  const outcome = (
    result: 'applied' | 'dropped' | 'empty',
    depths: { undoDepth: number; redoDepth: number },
    message?: string,
  ) => {
    const summary = { result, ...depths };
    console.info('yresonance.dashboard_undo', {
      dashboardId: request.dashboardId,
      direction,
      ...summary,
    });
    recordProductMetric('dashboard_undo', {
      labels: [direction, result],
      numbers: [summary.undoDepth, summary.redoDepth],
      index: access.document.workspaceId,
    });
    return { ...summary, ...(message ? { message } : {}) };
  };
  if (!step) return outcome('empty', await stackDepths(db));

  const drop = async (message: string) => {
    const depths = await db.transaction(async (tx) => {
      await tx.delete(dashboardEditSteps).where(eq(dashboardEditSteps.seq, step.seq));
      return stackDepths(tx);
    });
    return outcome('dropped', depths, message);
  };
  const verb = direction === 'undo' ? 'Undo' : 'Redo';
  // The save rule applied to what this undo or redo writes: moving a held widget is fine.
  const [lock] = await locksHeldByOthers(
    db,
    request.dashboardId,
    session,
    guardedWidgetIds(direction === 'undo' ? invertChanges(step.changes) : step.changes),
  );
  if (lock) return drop(`${verb} skipped: ${lockedMessage(access.document, lock)}`);
  const reverted = revertChanges(access.document, step.changes, direction);
  // A widget coming back must not break a rule other writes enforce: one date control.
  const dateControls = reverted.ok
    ? dashboardWidgets(reverted.document).filter(
        (widget) => widget.definition.type === 'dateControl',
      )
    : [];
  if (dateControls.length > 1)
    return drop(`${verb} skipped: the dashboard already has a date control.`);
  if (!reverted.ok)
    return drop(
      `${verb} skipped: ${reverted.widget ? widgetLabel(reverted.widget) : 'This change'} was changed by someone else since.`,
    );
  let depths = { undoDepth: 0, redoDepth: 0 };
  try {
    await persistDashboard(
      access,
      { ...reverted.document, updatedAt: nextDashboardTimestamp(access.row.updatedAt) },
      {
        undo: false,
        // A new row puts the step on top of the other stack.
        inTransaction: async (tx) => {
          const { seq, ...moved } = step;
          await tx.delete(dashboardEditSteps).where(eq(dashboardEditSteps.seq, seq));
          await tx.insert(dashboardEditSteps).values({
            ...moved,
            stack: direction === 'undo' ? 'redo' : 'undo',
            mergeKey: null,
            updatedAt: new Date().toISOString(),
          });
          depths = await stackDepths(tx);
        },
      },
    );
  } catch (error) {
    if (error instanceof ApiError && error.code === 'filter_conflict')
      return drop(`${verb} skipped because another edit changed the linked filters.`);
    throw error;
  }
  return outcome('applied', depths);
}

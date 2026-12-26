import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { personalTokens as tokens, workspaces } from '#/db/schema';
import { hashJson } from '#/domain/hash';
import { platform } from '#/platform/index.server';
import { database } from '#/server/database.server';
import { requireSession } from '#/server/auth.server';
import { ApiError } from '#/server/errors';

export const tokenCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({
    action: z.literal('create'),
    workspaceId: z.string(),
    name: z.string().trim().min(1).max(100),
    edit: z.boolean(),
    days: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]),
  }),
  z.object({ action: z.literal('revoke'), id: z.string() }),
]);

export async function manageTokens(command: z.infer<typeof tokenCommand>) {
  const role = platform.auth.personalTokenRole;
  if (!platform.rest?.enabled || !role)
    throw new ApiError(404, 'disabled', 'Personal tokens are disabled.');
  const { workspace, userId, orgId } = await requireSession();
  const owned = and(eq(tokens.workspaceId, workspace.id), eq(tokens.userId, userId));
  const db = database();
  if (command.action === 'list') {
    const items = await db
      .select({
        id: tokens.id,
        name: tokens.name,
        edit: tokens.edit,
        expiresAt: tokens.expiresAt,
        lastUsedAt: tokens.lastUsedAt,
      })
      .from(tokens)
      .where(owned);
    return { workspaceId: workspace.id, workspace: workspace.name, items };
  }
  if (command.action === 'revoke') {
    await db.delete(tokens).where(and(owned, eq(tokens.id, command.id)));
    return { revoked: true };
  }
  if (command.workspaceId !== workspace.id || !(await role(userId, orgId)))
    throw new ApiError(403, 'membership_required', 'Check your workspace membership.');
  const secret = 'yr_pat_' + crypto.randomUUID() + crypto.randomUUID();
  await db.insert(tokens).values({
    id: crypto.randomUUID(),
    workspaceId: workspace.id,
    userId,
    name: command.name,
    edit: command.edit,
    verifier: await hashJson(secret),
    expiresAt: command.days ? new Date(Date.now() + command.days * 86400000).toISOString() : null,
  });
  return { secret };
}

export async function personalIdentity(secret: string, read: string, write: string) {
  const role = platform.auth.personalTokenRole;
  if (!role) return null;
  const db = database();
  const [record] = await db
    .select({ token: tokens, orgId: workspaces.clerkOrganizationId })
    .from(tokens)
    .innerJoin(workspaces, eq(tokens.workspaceId, workspaces.id))
    .where(eq(tokens.verifier, await hashJson(secret)));
  if (!record) return null;
  const { token, orgId } = record;
  if (token.expiresAt && Date.parse(token.expiresAt) <= Date.now()) return null;
  const member = await role(token.userId, orgId);
  if (!member) return null;
  const [active] = await db
    .update(tokens)
    .set({ lastUsedAt: new Date().toISOString() })
    .where(eq(tokens.id, token.id))
    .returning({ id: tokens.id });
  if (!active) return null;
  return {
    userId: token.userId,
    orgId,
    orgSlug: member.orgSlug ?? null,
    isAdmin: member.isAdmin,
    clientId: token.id,
    scopes: token.edit ? [read, write] : [read],
  };
}

import { parsePublishableKey } from '@clerk/shared/keys';
import { getEnvVariable } from '@clerk/shared/getEnvVariable';
import { decodeJwt } from 'jose';
import { auth, clerkClient, clerkMiddleware } from '@clerk/tanstack-react-start/server';
import { z } from 'zod';
import type { PlatformConfig } from '../config';

/** Server half of the Clerk adapter. A workspace is a Clerk organization. */
export function clerk(): PlatformConfig['auth'] {
  return {
    issuer,
    requiredScopes: ['user:org:read'],
    async verifyAccessToken(token, audience) {
      const client = clerkClient();
      const state = await client.authenticateRequest(
        new Request(audience, { headers: { Authorization: 'Bearer ' + token } }),
        { acceptsToken: 'oauth_token', audience },
      );
      const grant = state.toAuth();
      if (!grant?.isAuthenticated || !grant.userId) return null;
      const orgId = grant.grantedOrgs ? grant.grantedOrgs[0]?.id : grant.orgId;
      if (!orgId) return null;
      const claims = decodeJwt(token);
      if (
        claims.iss !== issuer() ||
        !claims.exp ||
        claims.exp * 1000 <= Date.now() ||
        claims.sub !== grant.userId
      )
        return null;
      const { userId, scopes } = grant;
      const memberships = await client.organizations.getOrganizationMembershipList({
        organizationId: orgId,
        userId: [userId],
        limit: 1,
      });
      const member = memberships.data.find(
        (m) => m.publicUserData?.userId === userId && m.organization.id === orgId,
      );
      if (!member) return null;
      return {
        userId,
        orgId,
        orgSlug: member.organization.slug,
        isAdmin: member.role === 'org:admin',
        scopes,
      };
    },
    async requestIdentity() {
      const session = await auth();
      return {
        userId: session.isAuthenticated ? session.userId : null,
        orgId: session.orgId ?? null,
        orgSlug: session.orgSlug ?? null,
        isAdmin: session.orgRole === 'org:admin',
      };
    },
    directory: {
      async users(query) {
        const users = await clerkClient().users.getUserList(
          'userIds' in query
            ? { userId: query.userIds, limit: query.userIds.length }
            : { emailAddress: query.emails, limit: query.emails.length },
        );
        return users.data.map((user) => ({
          id: user.id,
          email:
            user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? null,
          name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || null,
          imageUrl: user.imageUrl,
        }));
      },
      async memberships({ orgId, userIds }) {
        try {
          const memberships = await clerkClient().organizations.getOrganizationMembershipList({
            organizationId: orgId,
            userId: userIds,
            limit: userIds.length,
          });
          return memberships.data.flatMap((membership) => membership.publicUserData?.userId ?? []);
        } catch (error) {
          // A deleted organization has no members.
          if (z.object({ status: z.literal(404) }).safeParse(error).success) return [];
          throw error;
        }
      },
    },
    middleware: () => clerkMiddleware(),
  };
}

function issuer() {
  const key =
    getEnvVariable('VITE_CLERK_PUBLISHABLE_KEY') || getEnvVariable('CLERK_PUBLISHABLE_KEY');
  return 'https://' + parsePublishableKey(key, { fatal: true }).frontendApi;
}

import { expect, test, vi } from 'vitest';
import { clerk } from './clerk';
const { authenticateRequest, memberships } = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  memberships: vi.fn(),
}));
vi.mock('@clerk/tanstack-react-start/server', () => ({
  clerkClient: () => ({
    authenticateRequest,
    organizations: { getOrganizationMembershipList: memberships },
  }),
}));
vi.mock('@clerk/shared/getEnvVariable', () => ({
  getEnvVariable: () => 'pk_test_' + btoa('identity.example.test$'),
}));

test('refreshes the default organization role and rejects removed membership within 60 seconds', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const audience = 'https://app.test/mcp';
  const verify = clerk().verifyAccessToken!;
  const token =
    'e30.' +
    Buffer.from(
      JSON.stringify({
        iss: 'https://identity.example.test',
        sub: 'user',
        exp: Date.now() / 1000 + 120,
      }),
    ).toString('base64url') +
    '.signed';
  authenticateRequest.mockResolvedValue({
    toAuth: () => ({
      isAuthenticated: true,
      userId: 'user',
      grantedOrgs: [{ id: 'one' }, { id: 'two' }],
      scopes: ['user:org:read', 'read'],
    }),
  });
  const member = { publicUserData: { userId: 'user' }, organization: { id: 'one', slug: 'first' } };
  memberships
    .mockResolvedValueOnce({ data: [{ ...member, role: 'org:admin' }] })
    .mockResolvedValueOnce({ data: [{ ...member, role: 'org:member' }] })
    .mockResolvedValueOnce({ data: [] });
  expect(await verify(token, audience, 'read')).toMatchObject({ orgId: 'one', isAdmin: true });
  expect(authenticateRequest).toHaveBeenCalledWith(expect.any(Request), {
    audience,
    acceptsToken: 'oauth_token',
  });
  expect(await verify(token, audience, 'read')).toMatchObject({ isAdmin: true });
  vi.advanceTimersByTime(30_000);
  expect(await verify(token, audience, 'read')).toMatchObject({ isAdmin: false });
  vi.advanceTimersByTime(30_000);
  expect(await verify(token, audience, 'read')).toBeNull();
});

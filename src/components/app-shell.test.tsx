import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from './app-shell';

// Search and the page list have browser coverage; shell tests own which navigation is offered.
vi.mock('./global-search', () => ({ GlobalSearch: () => null }));
vi.mock('./dashboard-payload', () => ({ useDashboardPayload: () => ({ data: undefined }) }));

const auth = vi.hoisted(() => ({
  isSignedIn: true,
  signUp: 'public' as 'public' | 'waitlist' | 'none',
}));
const router = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('#/platform/index.ui', () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: auth.isSignedIn,
    orgId: 'org_1',
    user: { name: 'Ada Lovelace', email: 'ada@example.com', imageUrl: null },
  }),
  useAuthActions: () => ({ signIn: () => {}, getAccess: () => {}, signOut: () => {} }),
  useAuthCapabilities: () => ({ signUp: auth.signUp, workspaces: 'multiple', landing: true }),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useLocation: ({
    select,
  }: {
    select: (location: { pathname: string; search: object }) => unknown;
  }) => select({ pathname: router.pathname, search: {} }),
  useLoaderData: () => ({ sidebarOpen: true }),
  useNavigate: () => () => {},
}));

const render = () => renderToStaticMarkup(<AppShell>content</AppShell>);

// The opening tag of the navigation link to `href`, which carries the active marker. The search
// starts at the menu so the logo, which also links home, is skipped.
const linkTo = (markup: string, href: string) => {
  const start = markup.indexOf(`href="${href}"`, markup.indexOf('data-sidebar="menu"'));
  return markup.slice(markup.lastIndexOf('<a', start), markup.indexOf('>', start));
};

describe('signed-in application shell', () => {
  beforeEach(() => {
    auth.isSignedIn = true;
    router.pathname = '/';
  });

  it('offers dashboards and datasources in the sidebar, and no metrics', () => {
    const markup = render();
    const sidebar = markup.slice(0, markup.indexOf('<header'));

    for (const href of ['/', '/datasources']) expect(sidebar).toContain(`href="${href}"`);
    expect(sidebar).not.toContain('href="/metrics"');
  });

  it('offers the account menu instead of sign-in', () => {
    const markup = render();

    expect(markup).toContain('aria-label="Account"');
    expect(markup).not.toContain('Sign in');
  });

  it('marks dashboards at the root and on a dashboard', () => {
    expect(linkTo(render(), '/')).toContain('data-active=""');
    router.pathname = '/dashboards/dash_1';
    expect(linkTo(render(), '/')).toContain('data-active=""');
    expect(linkTo(render(), '/datasources')).not.toContain('data-active=""');
  });

  it('marks only datasources on a datasource detail route', () => {
    router.pathname = '/datasources/ds_1';
    const markup = render();

    expect(linkTo(markup, '/datasources')).toContain('data-active=""');
    expect(linkTo(markup, '/')).not.toContain('data-active=""');
  });
});

describe('signed-out application shell', () => {
  beforeEach(() => {
    auth.isSignedIn = false;
  });

  it('shows neither sidebar navigation nor account menu', () => {
    const markup = render();

    expect(markup).not.toContain('aria-label="Menu"');
    expect(markup).not.toContain('aria-label="Account"');
    expect(markup).not.toContain('href="/datasources"');
  });

  it.each([
    ['public', 'Create account'],
    ['waitlist', 'Join waitlist'],
    ['none', null],
  ] as const)('follows the sign-up capability %s', (signUp, label) => {
    auth.signUp = signUp;
    const markup = render();

    expect(markup).toContain('Sign in');
    expect(markup.includes('Create account')).toBe(label === 'Create account');
    expect(markup.includes('Join waitlist')).toBe(label === 'Join waitlist');
  });
});

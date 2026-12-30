import { createFileRoute, Outlet, Link, useLocation } from '@tanstack/react-router';
import { ArrowLeftIcon, BookOpenIcon } from 'lucide-react';
import { articles } from 'virtual:docs-navigation';
import { SidebarShell } from '#/components/app-shell';
import { useCloseMobile } from '#/components/app-sidebar';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '#/components/ui/sidebar';
import { useAuth } from '#/platform/index.ui';
import { EndpointLinks } from '#/docs/endpoint-links';
import { endpoints, restSlug } from '#/docs/endpoints';
import { pageTitle } from '#/lib/page-title';

export const Route = createFileRoute('/docs')({
  head: () => ({ meta: [{ title: pageTitle('Docs') }] }),
  component: Documentation,
});

function Documentation() {
  return (
    <SidebarShell title="Docs" sidebar={<DocsNavigation />} persistOpen={false}>
      <main className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
        <Outlet />
      </main>
    </SidebarShell>
  );
}

function DocsNavigation() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const closeMobile = useCloseMobile();

  return (
    <SidebarGroup className="motion-safe:animate-in motion-safe:slide-in-from-right-full">
      <SidebarMenu>
        <WorkspaceLink />
        <SidebarMenuItem>
          <SidebarMenuButton
            tooltip="Overview"
            isActive={pathname === '/docs'}
            render={<Link to="/docs" activeOptions={{ exact: true }} onClick={closeMobile} />}
          >
            <BookOpenIcon />
            <span>Overview</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <SidebarGroupLabel>Dashboards</SidebarGroupLabel>
      <SidebarMenu aria-label="Articles">
        {articles.map(({ slug, title, sections }, index) => {
          const active =
            pathname === '/docs/' + slug ||
            (slug === restSlug &&
              endpoints.some((endpoint) => pathname === '/docs/' + endpoint.slug));
          return (
            <SidebarMenuItem key={slug}>
              <SidebarMenuButton
                tooltip={title}
                isActive={active}
                render={<Link to="/docs/$" params={{ _splat: slug }} onClick={closeMobile} />}
              >
                <span className="hidden group-data-[collapsible=icon]:inline">{index + 1}</span>
                <span className="group-data-[collapsible=icon]:sr-only">{title}</span>
              </SidebarMenuButton>
              {active && (
                <ul className="ml-3 border-l pl-3 group-data-[collapsible=icon]:hidden">
                  {sections.map(({ id, heading }) => (
                    <li key={id}>
                      <Link
                        className="block py-1.5 text-sm text-muted-foreground hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
                        to="/docs/$"
                        params={{ _splat: slug }}
                        hash={id}
                        activeOptions={{ includeHash: true }}
                        onClick={closeMobile}
                      >
                        {heading}
                      </Link>
                      {slug === restSlug && id === 'reference' && (
                        <EndpointLinks sidebar current={pathname} onNavigate={closeMobile} />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function WorkspaceLink() {
  const closeMobile = useCloseMobile();
  const { isSignedIn } = useAuth();
  const label = isSignedIn ? 'Back to workspace' : 'Home';
  return (
    <SidebarMenuItem>
      <SidebarMenuButton tooltip={label} render={<Link to="/" onClick={closeMobile} />}>
        <ArrowLeftIcon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

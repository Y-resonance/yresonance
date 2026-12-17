import { createFileRoute, Outlet } from '@tanstack/react-router';
import { AppShell } from '#/components/app-shell';
import { pageTitle } from '#/lib/page-title';

export const Route = createFileRoute('/docs')({
  head: () => ({ meta: [{ title: pageTitle('Docs') }] }),
  component: Documentation,
});

function Documentation() {
  return (
    <AppShell title="Docs">
      <main className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
        <Outlet />
      </main>
    </AppShell>
  );
}

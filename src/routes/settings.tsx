import { createFileRoute, Link } from '@tanstack/react-router';
import { AppShell } from '#/components/app-shell';
import { pageTitle } from '#/lib/page-title';
export const Route = createFileRoute('/settings')({
  component: OrganizationSettings,
  head: () => ({ meta: [{ title: pageTitle('Organization Settings') }] }),
});
function OrganizationSettings() {
  return (
    <AppShell requireWorkspace>
      <main className="mx-auto w-full max-w-7xl space-y-6 p-6">
        <h1 className="text-3xl font-semibold">Organization Settings</h1>
        <Link to="/metrics" className="text-primary underline">
          Metrics
        </Link>
      </main>
    </AppShell>
  );
}

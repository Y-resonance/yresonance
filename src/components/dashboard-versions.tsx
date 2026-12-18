import { actionFailed, confirmAction } from '#/components/action-feedback';
import { useState } from 'react';
import { useApi, useApiQuery } from '#/api/query';
import type { DashboardDocument } from '#/domain/schema';
import { DashboardView } from '#/components/dashboard-view';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';

interface VersionSummary {
  id: string;
  createdBy: string | null;
  authorName?: string;
  createdAt: string;
  updatedAt: string;
  current: boolean;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function versionLabel(version: VersionSummary) {
  const author = version.createdBy ? (version.authorName ?? 'Unknown editor') : 'Before history';
  return `${author}, ${timeFormat.format(new Date(version.updatedAt))}`;
}

/**
 * Earlier versions of a dashboard, newest first. A version can be previewed read-only and restored;
 * a restore saves it as a new version, so it can be reverted the same way.
 */
export function DashboardVersions({
  dashboardId,
  onRestored,
}: {
  dashboardId: string;
  onRestored: () => void;
}) {
  const callApi = useApi();
  const versions = useApiQuery<{ versions: VersionSummary[] }>({
    action: 'listVersions',
    dashboardId,
  });
  const [previewing, setPreviewing] = useState<VersionSummary>();
  const [restoring, setRestoring] = useState<string>();
  const [error, setError] = useState<string>();

  async function restore(version: VersionSummary) {
    setRestoring(version.id);
    setError(undefined);
    try {
      await callApi({ action: 'restoreVersion', dashboardId, versionId: version.id });
      confirmAction('Version restored.');
      setPreviewing(undefined);
      onRestored();
      await versions.refetch();
    } catch (caught) {
      actionFailed("Couldn't restore version.", caught);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRestoring(undefined);
    }
  }

  const list = versions.data?.versions ?? [];
  return (
    <section className="flex flex-col gap-3" aria-labelledby="versions-heading">
      <h2 id="versions-heading" className="text-lg font-semibold">
        Versions
      </h2>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {versions.isPending ? (
        <p className="text-sm text-muted-foreground">Loading versions...</p>
      ) : versions.error ? (
        <p className="text-sm text-destructive">{versions.error.message}</p>
      ) : list.length ? (
        <ol className="flex flex-col text-sm" aria-label="Versions">
          {list.map((version) => (
            <li key={version.id} className="flex min-h-9 items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{versionLabel(version)}</span>
              {version.current ? (
                <span className="text-muted-foreground">Current</span>
              ) : (
                <>
                  <Button variant="ghost" size="sm" onClick={() => setPreviewing(version)}>
                    Preview
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={Boolean(restoring)}
                    aria-label={`Restore ${versionLabel(version)}`}
                    onClick={() => void restore(version)}
                  >
                    {restoring === version.id ? 'Restoring...' : 'Restore'}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">Versions appear after the next change.</p>
      )}
      <Dialog
        open={Boolean(previewing)}
        onOpenChange={(open) => {
          if (!open && !restoring) setPreviewing(undefined);
        }}
      >
        {previewing ? (
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[min(90vw,80rem)]">
            <DialogHeader>
              <DialogTitle>{versionLabel(previewing)}</DialogTitle>
              <DialogDescription>
                Read-only preview. Restoring saves it as a new version.
              </DialogDescription>
            </DialogHeader>
            <VersionPreview dashboardId={dashboardId} versionId={previewing.id} />
            <DialogFooter>
              <Button disabled={Boolean(restoring)} onClick={() => void restore(previewing)}>
                {restoring ? 'Restoring...' : 'Restore this version'}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}

function VersionPreview({ dashboardId, versionId }: { dashboardId: string; versionId: string }) {
  const version = useApiQuery<{ dashboard: DashboardDocument }>({
    action: 'getVersion',
    dashboardId,
    versionId,
  });
  const [pageId, setPageId] = useState<string>();
  if (!version.data)
    return (
      <p className="text-sm text-muted-foreground">
        {version.error ? version.error.message : 'Loading version...'}
      </p>
    );
  const { dashboard } = version.data;
  const shownPage = pageId ?? dashboard.pages[0]?.id;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {dashboard.pages.length > 1 ? (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Pages">
          {dashboard.pages.map((page) => (
            <Button
              key={page.id}
              size="sm"
              variant={page.id === shownPage ? 'secondary' : 'ghost'}
              aria-pressed={page.id === shownPage}
              onClick={() => setPageId(page.id)}
            >
              {page.name}
            </Button>
          ))}
        </div>
      ) : null}
      {/* Widgets query their definitions from this version, not the stored dashboard. */}
      <DashboardView key={shownPage} dashboard={dashboard} pageId={shownPage} preview />
    </div>
  );
}

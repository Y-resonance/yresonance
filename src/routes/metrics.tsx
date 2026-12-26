import { createFileRoute, Link } from '@tanstack/react-router';
import { useState, useCallback } from 'react';
import { useApi, useApiQuery } from '#/api/query';
import { AppShell } from '#/components/app-shell';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { SelectField } from '#/components/ui/select-field';
import { ErrorState, LoadingState } from '#/components/request-state';
import { CatalogueEditor } from '#/components/catalogue-editor';
import {
  catalogueSettingsSchema,
  withMetricKeys,
  definitionsFromSource,
  type CatalogueSettings,
  type Catalogue,
} from '#/domain/metric-catalogue';
import type { DatasourceDescription } from '#/domain/datasource-fields';
import { pageTitle } from '#/lib/page-title';
import { useWebMcpTools } from '#/webmcp/use-webmcp-tools';

export const Route = createFileRoute('/metrics')({
  component: MetricsPage,
  head: () => ({ meta: [{ title: pageTitle('Metrics') }] }),
});
function MetricsPage() {
  return (
    <AppShell requireWorkspace>
      <Metrics />
    </AppShell>
  );
}

function Metrics() {
  const api = useApi();
  const query = useApiQuery<CatalogueSettings>({ action: 'listMetricCatalogues' });
  const sources = useApiQuery<{ id: string; name: string }[]>({ action: 'listDataSources' });
  const isAdmin = useApiQuery<{ isAdmin: boolean }>({ action: 'bootstrap' }).data?.isAdmin ?? false;
  const [draft, setDraft] = useState<Catalogue>();
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { refetch } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);
  useWebMcpTools({
    isAdmin,
    canManageDataSources: isAdmin,
    onMutation: refresh,
  });
  const settings = query.data;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function save(next: CatalogueSettings) {
    void run(async () => {
      const parsed = catalogueSettingsSchema.safeParse({
        ...next,
        catalogues: next.catalogues.map(withMetricKeys),
      });
      if (!parsed.success)
        throw new Error(
          parsed.error.issues.map((i) => i.path.slice(2).join(' ') + ' ' + i.message).join(', '),
        );
      await api({ action: 'saveMetricCatalogues', settings: parsed.data });
      setDraft(undefined);
    });
  }
  if (query.error) return <ErrorState error={query.error.message} />;
  if (!settings) return <LoadingState />;
  const { catalogues, defaultId } = settings;
  return (
    <main className="mx-auto grid w-full max-w-7xl content-start gap-6 px-4 py-8 sm:px-6">
      <div>
        <Link className="text-sm text-muted-foreground hover:underline" to="/settings">
          Organization Settings
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">Metrics</h1>
      </div>
      {!isAdmin ? (
        <p>Only organization admins can manage metric catalogues.</p>
      ) : draft ? (
        <fieldset disabled={busy} className="grid min-w-0 gap-6">
          <label className="grid max-w-lg gap-2 text-sm font-medium">
            Catalogue name
            <Input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <CatalogueEditor value={draft} onChange={(next) => setDraft({ ...draft, ...next })} />
          <div className="flex gap-2">
            <Button
              onClick={() =>
                save({
                  ...settings,
                  catalogues: catalogues.some((c) => c.id === draft.id)
                    ? catalogues.map((c) => (c.id === draft.id ? draft : c))
                    : [...catalogues, draft],
                })
              }
            >
              Save catalogue
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setDraft(undefined);
                setError('');
              }}
            >
              Cancel
            </Button>
          </div>
        </fieldset>
      ) : (
        <fieldset disabled={busy} className="grid gap-6">
          <div className="grid max-w-sm gap-2 text-sm font-medium">
            Default for new datasources
            <SelectField
              aria-label="Default for new datasources"
              value={defaultId ?? ''}
              items={[
                { value: '', label: 'None' },
                ...catalogues.map((c) => ({ value: c.id, label: c.name })),
              ]}
              onValueChange={(id) => save({ ...settings, defaultId: id || null })}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-lg font-semibold">Metric catalogues</h2>
            <SelectField
              className="w-56"
              aria-label="Start from"
              value={source}
              items={[
                { value: '', label: 'Start from scratch' },
                ...(sources.data ?? []).map((s) => ({ value: s.id, label: s.name })),
              ]}
              onValueChange={setSource}
            />
            <Button
              onClick={() =>
                void run(async () => {
                  const data = source
                    ? await api<DatasourceDescription>({
                        action: 'describeDatasource',
                        dataSourceId: source,
                      })
                    : undefined;
                  setDraft({
                    id: crypto.randomUUID(),
                    name: data?.name ?? '',
                    ...(data ? definitionsFromSource(data) : { fields: [], metrics: [] }),
                  });
                })
              }
            >
              Create catalogue
            </Button>
          </div>
          {sources.error && <ErrorState error={sources.error.message} />}
          {!catalogues.length && (
            <p className="text-sm text-muted-foreground">
              Start from scratch or copy field definitions and custom metrics from a datasource.
            </p>
          )}
          {catalogues.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-2">
              <div className="mr-auto">
                <div className="font-medium">{c.name}</div>
                <div className="text-sm text-muted-foreground">
                  {c.fields.length} fields · {c.metrics.length} custom metrics
                </div>
              </div>
              <Button variant="outline" onClick={() => setDraft(c)}>
                Edit
              </Button>
              <Button
                variant="outline"
                onClick={() => setDraft({ ...c, id: crypto.randomUUID(), name: c.name + ' copy' })}
              >
                Duplicate
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (
                    window.confirm('Delete ' + c.name + '? Existing datasources keep their copies.')
                  )
                    save({
                      ...settings,
                      catalogues: catalogues.filter((item) => item.id !== c.id),
                      defaultId: defaultId === c.id ? null : defaultId,
                    });
                }}
              >
                Delete
              </Button>
            </div>
          ))}
        </fieldset>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </main>
  );
}

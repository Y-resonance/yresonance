import { ApplyCatalogue } from '#/components/catalogue-application';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowLeftIcon, PlusIcon } from 'lucide-react';
import { useCallback } from 'react';
import { useApiQuery } from '#/api/query';
import { DatasourceCacheSettings } from '#/components/datasource-cache-settings';
import { DatasourceName } from '#/components/datasource-name';
import { DatasourceConnectionFields } from '#/components/datasource-connection-fields';
import { AppShell } from '#/components/app-shell';
import {
  DatasourceFieldDialog,
  DatasourceFieldTable,
  useFieldDialog,
} from '#/components/datasource-fields';
import { ErrorState, LoadingState } from '#/components/request-state';
import { Button } from '#/components/ui/button';
import { type DatasourceDescription } from '#/domain/datasource-fields';
import { type DataSourceLocation, type DatasourceCachePolicy } from '#/domain/schema';
import { useWebMcpTools } from '#/webmcp/use-webmcp-tools';
import { pageTitle, usePageTitle } from '#/lib/page-title';
import { appName } from '#/lib/app-name';

export const Route = createFileRoute('/datasources/$datasourceId')({
  component: DatasourcePage,
  head: () => ({
    meta: [
      { title: pageTitle('Datasource') },
      {
        name: 'description',
        content: `Rename datasources and manage their fields, labels, calculated fields and query caching in ${appName}.`,
      },
    ],
  }),
});

interface Description extends DatasourceDescription {
  location: DataSourceLocation;
  cachePolicy?: DatasourceCachePolicy;
  defaultCacheTtlSeconds: number;
}

function DatasourcePage() {
  return (
    <AppShell requireWorkspace>
      <DatasourceContent />
    </AppShell>
  );
}

function DatasourceContent() {
  const { datasourceId } = Route.useParams();
  const sourceQuery = useApiQuery<Description>({
    action: 'describeDatasource',
    dataSourceId: datasourceId,
  });
  const bootstrapQuery = useApiQuery<{ isAdmin: boolean; isEditor: boolean }>({
    action: 'bootstrap',
  });
  const description = sourceQuery.data;
  const isAdmin = bootstrapQuery.data?.isAdmin ?? false;
  const isEditor = bootstrapQuery.data?.isEditor ?? false;
  const error = (
    (!sourceQuery.data && sourceQuery.error) ||
    (!bootstrapQuery.data ? bootstrapQuery.error : null)
  )?.message;
  const fieldDialog = useFieldDialog();
  const { refetch: refetchSource } = sourceQuery;
  const { refetch: refetchBootstrap } = bootstrapQuery;
  const refresh = useCallback(async () => {
    await Promise.all([refetchSource(), refetchBootstrap()]);
  }, [refetchSource, refetchBootstrap]);
  usePageTitle(description?.name ?? 'Datasource');
  useWebMcpTools({
    canManageDataSources: Boolean(description),
    isEditor,
    isAdmin,
    onMutation: refresh,
  });
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      {error ? (
        <ErrorState error={error} />
      ) : !description ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-6">
          <div>
            <Button
              nativeButton={false}
              variant="ghost"
              size="sm"
              className="-ml-2"
              render={<Link to="/datasources" />}
            >
              <ArrowLeftIcon />
              Datasources
            </Button>
            <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 grow basis-80">
                <DatasourceName
                  key={description.name}
                  dataSourceId={datasourceId}
                  name={description.name}
                  editable={isEditor}
                  onSaved={refresh}
                />
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {description.location.kind === 'bigquery'
                    ? `BigQuery · ${description.location.project}.${description.location.dataset}.${description.location.table}`
                    : description.location.kind === 'clickhouse'
                      ? `ClickHouse · ${description.location.database}.${description.location.table}`
                      : `${description.location.kind === 'prefix' ? 'Prefix' : 'Object'} ${description.location.key} · ${description.location.format.toUpperCase()}`}
                </p>
              </div>
              {isAdmin && (
                <ApplyCatalogue key={datasourceId} dataSourceId={datasourceId} onSaved={refresh} />
              )}
              {isAdmin ? (
                <Button onClick={() => fieldDialog.edit()}>
                  <PlusIcon />
                  Create calculated field
                </Button>
              ) : null}
            </div>
          </div>
          {description.location.kind === 'bigquery' ? (
            <DatasourceConnectionFields provider="bigquery" dataSourceId={datasourceId} />
          ) : null}
          <DatasourceFieldTable
            datasource={description}
            onEdit={isAdmin ? fieldDialog.edit : undefined}
            toolbarLabel="Datasource settings"
            toolbar={
              <DatasourceCacheSettings
                key={`${datasourceId}:${JSON.stringify(description.cachePolicy)}`}
                dataSourceId={datasourceId}
                defaultTtlSeconds={description.defaultCacheTtlSeconds}
                initialPolicy={description.cachePolicy ?? { mode: 'default' }}
                editable={isEditor}
                onSaved={refresh}
              />
            }
          />
          {/* Inside the loaded branch so a route change unmounts the dialog
              instead of leaving one datasource's field over another's page. */}
          <DatasourceFieldDialog dialog={fieldDialog} datasource={description} onSaved={refresh} />
        </div>
      )}
    </main>
  );
}

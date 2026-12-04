import { Link } from '@tanstack/react-router';
import { PlusIcon, StarIcon } from 'lucide-react';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import * as apiClient from '#/api/client';
import { useApi, useApiQuery } from '#/api/query';
import { DashboardOverviewActions } from '#/components/dashboard-overview-actions';
import { DashboardCollaborators } from '#/components/dashboard-collaborators';
import type { DashboardCollaborator } from '#/domain/sharing';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#/components/ui/dialog';
import { ErrorState, LoadingState } from '#/components/request-state';
import { Button } from '#/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '#/components/ui/empty';
import { Field, FieldGroup, FieldLabel } from '#/components/ui/field';
import { Input } from '#/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip';
import { usePageTitle } from '#/lib/page-title';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { useWebMcpTools } from '#/webmcp/use-webmcp-tools';

interface Bootstrap {
  workspace: { id: string; name: string };
  isAdmin: boolean;
  dashboards: Array<{
    id: string;
    name: string;
    canEdit: boolean;
    favorite: boolean;
    collaborators: DashboardCollaborator[];
    dataSourceIds: string[];
    updatedAt: string;
  }>;
  dataSources: Array<{ id: string; name: string }>;
}

export default function DashboardIndex() {
  const callApi = useApi();
  const {
    data,
    error: queryError,
    refetch,
    setData,
    cancel,
  } = useApiQuery<Bootstrap>({ action: 'bootstrap' });
  const error = queryError?.message;
  const [createError, setCreateError] = useState<string>();
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  usePageTitle('Dashboards');
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);
  useWebMcpTools({ canCreate: Boolean(data), isAdmin: data?.isAdmin, onMutation: refresh });
  // Saves run one after another so the stored star always matches the last click. They skip
  // useApi's reload after each mutation: a reload between two quick clicks would undo the second
  // click's optimistic star. The list reloads once the last save settles instead, which also puts
  // an unstarred row back in its stored place.
  const favoriteSaves = useRef<Promise<unknown>>(Promise.resolve());
  async function toggleFavorite(dashboardId: string, favorite: boolean) {
    await cancel();
    setData(
      (current) =>
        current && {
          ...current,
          dashboards: current.dashboards
            .map((dashboard) =>
              dashboard.id === dashboardId ? { ...dashboard, favorite } : dashboard,
            )
            .sort((a, b) => Number(b.favorite) - Number(a.favorite)),
        },
    );
    const settled = favoriteSaves.current
      .then(() => apiClient.callApi({ action: 'setDashboardFavorite', dashboardId, favorite }))
      .catch(() => undefined);
    favoriteSaves.current = settled;
    await settled;
    if (favoriteSaves.current === settled) await refresh();
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    if (creating || !name.trim()) return;
    setCreating(true);
    setCreateError(undefined);
    try {
      const dashboard = await callApi<{ id: string }>({
        action: 'createDashboard',
        name: name.trim(),
        dataSourceIds: [],
        timezone: 'Europe/Berlin',
      });
      window.location.assign(`/dashboards/${dashboard.id}`);
    } catch (caught) {
      setCreateError(caught instanceof Error ? caught.message : String(caught));
      setCreating(false);
    }
  }
  return (
    <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      {error ? (
        <ErrorState error={error} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-muted-foreground">{data.workspace.name}</p>
              <h1 className="text-3xl font-semibold tracking-tight">Dashboards</h1>
            </div>
            <Dialog
              open={createOpen}
              onOpenChange={(open) => {
                if (creating) return;
                setCreateOpen(open);
                setName('');
                setCreateError(undefined);
              }}
            >
              <DialogTrigger render={<Button className="ml-auto" />}>
                <PlusIcon data-icon="inline-start" />
                New dashboard
              </DialogTrigger>
              <DialogContent showCloseButton={!creating}>
                <DialogHeader>
                  <DialogTitle>New dashboard</DialogTitle>
                  <DialogDescription>Start with an empty dashboard.</DialogDescription>
                </DialogHeader>
                <form onSubmit={create}>
                  <FieldGroup>
                    <Field>
                      <FieldLabel htmlFor="dashboard-name">Name</FieldLabel>
                      <Input
                        id="dashboard-name"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder="Campaign overview"
                        required
                        disabled={creating}
                      />
                    </Field>
                    {createError ? (
                      <p role="alert" className="text-sm text-destructive">
                        {createError}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={creating}
                        onClick={() => setCreateOpen(false)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" disabled={creating || !name.trim()}>
                        {creating ? 'Creating…' : 'Create'}
                      </Button>
                    </div>
                  </FieldGroup>
                </form>
              </DialogContent>
            </Dialog>
          </div>
          {data.dashboards.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Last edited</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.dashboards.map((dashboard) => (
                    <TableRow key={dashboard.id}>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="-ml-2"
                                  aria-label={dashboard.favorite ? 'Unstar' : 'Star'}
                                  aria-pressed={dashboard.favorite}
                                  onClick={() => toggleFavorite(dashboard.id, !dashboard.favorite)}
                                />
                              }
                            >
                              <StarIcon
                                aria-hidden="true"
                                className={
                                  dashboard.favorite
                                    ? 'fill-amber-400 text-amber-400'
                                    : 'text-muted-foreground'
                                }
                              />
                            </TooltipTrigger>
                            <TooltipContent>
                              {dashboard.favorite ? 'Unstar' : 'Star'}
                            </TooltipContent>
                          </Tooltip>
                          <Link
                            className="font-medium hover:underline"
                            to="/dashboards/$dashboardId"
                            params={{ dashboardId: dashboard.id }}
                          >
                            {dashboard.name}
                          </Link>
                        </div>
                      </TableCell>
                      <TableCell>{new Date(dashboard.updatedAt).toLocaleString()}</TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-3">
                          <DashboardCollaborators users={dashboard.collaborators} size="sm" />
                          {dashboard.canEdit ? (
                            <DashboardOverviewActions
                              dashboard={dashboard}
                              dataSources={data.dataSources}
                              onMutation={refresh}
                            />
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No dashboards yet</EmptyTitle>
                <EmptyDescription>
                  Create one here or ask an agent to build it through the site tools.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent />
            </Empty>
          )}
        </div>
      )}
    </main>
  );
}

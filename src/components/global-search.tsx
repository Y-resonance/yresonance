import { useAuth } from '#/platform/index.ui';
import { useNavigate } from '@tanstack/react-router';
import {
  BookOpenIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DatabaseIcon,
  LayoutDashboardIcon,
  SearchIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApiQuery } from '#/api/query';
import { browserAnalytics } from '#/analytics/browser';
import { Button } from '#/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '#/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '#/components/ui/dialog';
import { Pagination, PaginationContent, PaginationItem } from '#/components/ui/pagination';

interface SearchData {
  dashboards: Array<{ id: string; name: string }>;
  dataSources: Array<{ id: string; name: string }>;
}

const pageSize = 10;

export function GlobalSearch() {
  const { isLoaded, isSignedIn, orgId } = useAuth();
  const workspace = Boolean(isLoaded && isSignedIn && orgId);
  const label = workspace ? 'Search dashboards, datasources and docs' : 'Search docs';
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [requestedPage, setPage] = useState(1);
  const {
    data: cached,
    error: queryError,
    refetch,
  } = useApiQuery<SearchData>(
    { action: 'bootstrap' },
    { enabled: open && workspace, staleTime: 0 },
  );
  const docs = useQuery({
    queryKey: ['docs-search'],
    queryFn: async () => (await import('virtual:docs-search')).entries,
    enabled: open,
    staleTime: Infinity,
  });
  const error = workspace && queryError?.message;
  const data = workspace && !error ? cached : undefined;
  const loading = (workspace && !data && !error) || docs.isLoading;

  const changeOpen = useCallback((nextOpen: boolean, source = 'navbar') => {
    if (nextOpen) {
      setQuery('');
      setPage(1);
      browserAnalytics()?.capture('global_search_opened', { source });
    }
    setOpen(nextOpen);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault();
        if (!event.repeat) changeOpen(!open, 'keyboard');
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, changeOpen]);

  const search = query.trim().toLocaleLowerCase();
  const resources = [
    ...(data?.dashboards ?? []).map((item) => ({ ...item, kind: 'dashboard' as const })),
    ...(data?.dataSources ?? []).map((item) => ({ ...item, kind: 'datasource' as const })),
  ].filter((item) => item.name.toLocaleLowerCase().includes(search));
  const matches = (docs.data ?? [])
    .filter((item) => (search ? item.text.includes(search) : !workspace && !item.hash))
    .map((item) => ({
      ...item,
      kind: 'docs' as const,
      id: item.slug + (item.hash ? '#' + item.hash : ''),
    }));
  const results = [...resources, ...matches];
  const pageCount = Math.max(1, Math.ceil(results.length / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const visible = results.slice((page - 1) * pageSize, page * pageSize);

  function select(item: (typeof results)[number]) {
    browserAnalytics()?.capture('global_search_selected', {
      resource_type: item.kind,
      resource_id: item.id,
      query_length: query.trim().length,
      result_count: results.length,
      page,
    });
    setOpen(false);
    if (item.kind === 'dashboard') {
      void navigate({ to: '/dashboards/$dashboardId', params: { dashboardId: item.id } });
    } else if (item.kind === 'docs') {
      void navigate({ to: '/docs/$', params: { _splat: item.slug }, hash: item.hash });
    } else {
      void navigate({ to: '/datasources/$datasourceId', params: { datasourceId: item.id } });
    }
  }

  function changePage(nextPage: number) {
    setPage(nextPage);
    browserAnalytics()?.capture('global_search_page_changed', {
      page: nextPage,
      result_count: results.length,
    });
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => changeOpen(nextOpen)}>
      <DialogTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            aria-label={label}
            className="sm:w-52 sm:justify-start"
          />
        }
      >
        <SearchIcon data-icon="inline-start" />
        <span className="hidden sm:inline">Search...</span>
        <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">⌘K</span>
      </DialogTrigger>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg" showCloseButton={false}>
        <DialogTitle className="sr-only">{label}</DialogTitle>
        <DialogDescription className="sr-only">
          Use arrow keys to select a result and Enter to open it.
        </DialogDescription>
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            placeholder={label + '...'}
            value={query}
            onValueChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
          />
          <CommandList key={`${query}:${page}`} aria-busy={loading}>
            {error || docs.error ? (
              <div className="flex flex-col items-center gap-2 p-4" role="alert">
                <p>{error || 'Docs search unavailable'}</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (error) void refetch();
                    if (docs.error) void docs.refetch();
                  }}
                >
                  Retry
                </Button>
              </div>
            ) : loading ? (
              <p className="p-4 text-sm text-muted-foreground" role="status">
                Loading...
              </p>
            ) : (
              <CommandEmpty>No results found.</CommandEmpty>
            )}
            {(['dashboard', 'datasource', 'docs'] as const).map((kind) => {
              const items = visible.filter((item) => item.kind === kind);
              if (!items.length) return null;
              const Icon =
                kind === 'dashboard'
                  ? LayoutDashboardIcon
                  : kind === 'docs'
                    ? BookOpenIcon
                    : DatabaseIcon;
              return (
                <CommandGroup
                  key={kind}
                  heading={
                    kind === 'dashboard' ? 'Dashboards' : kind === 'docs' ? 'Docs' : 'Datasources'
                  }
                >
                  {items.map((item) => (
                    <CommandItem
                      key={item.id}
                      value={`${kind}:${item.id}`}
                      onSelect={() => select(item)}
                    >
                      <Icon />
                      <span className="min-w-0">
                        <span className="block truncate">{item.name}</span>
                        {item.kind === 'docs' && item.context && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {item.context}
                          </span>
                        )}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
        {pageCount > 1 ? (
          <Pagination aria-label="Search results pages" className="p-2">
            <PaginationContent>
              <PaginationItem>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page === 1}
                  onClick={() => changePage(page - 1)}
                  aria-label="Previous results page"
                >
                  <ChevronLeftIcon data-icon="inline-start" />
                  Previous
                </Button>
              </PaginationItem>
              <PaginationItem>
                <span className="px-2 text-xs text-muted-foreground" role="status">
                  Page {page} of {pageCount}
                </span>
              </PaginationItem>
              <PaginationItem>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page === pageCount}
                  onClick={() => changePage(page + 1)}
                  aria-label="Next results page"
                >
                  Next
                  <ChevronRightIcon data-icon="inline-end" />
                </Button>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

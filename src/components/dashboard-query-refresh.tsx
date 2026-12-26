import type { DashboardPayload } from './dashboard-payload';
import type { DashboardPage } from '#/domain/schema';
import { dialectNames } from '#/query/dialect';
import { DashboardActionTooltip } from '#/components/dashboard-action-tooltip';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from './ui/button';

const RefreshContext = createContext({
  revision: 0,
  inputsRevision: 0,
  changePending: (_delta: number) => {},
});

const RefreshButtonContext = createContext({
  pending: 0,
  refresh: () => {},
});

// `inputsRevision` re-runs widget queries without bypassing the result cache. Bump it when
// something widgets cannot see in their own definition changed, such as the dashboard timezone
// or datasource fields.
export function DashboardQueryRefresh({
  children,
  inputsRevision = 0,
}: {
  children: ReactNode;
  inputsRevision?: number;
}) {
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(0);
  const changePending = useCallback((delta: number) => setPending((count) => count + delta), []);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  return (
    <RefreshContext.Provider value={{ revision, inputsRevision, changePending }}>
      <RefreshButtonContext.Provider value={{ pending, refresh }}>
        {children}
      </RefreshButtonContext.Provider>
    </RefreshContext.Provider>
  );
}

export function DashboardRefreshButton({
  page,
  dataSources,
}: {
  page?: DashboardPage;
  dataSources: DashboardPayload['dataSources'];
}) {
  const sourceIds = new Set(
    page?.widgets.flatMap(({ definition }) =>
      'dateRangeFieldId' in definition ? [definition.dataSourceId] : [],
    ),
  );
  const engines = new Set(
    dataSources
      .filter((source) => source.dialect && sourceIds.has(source.id))
      .map((source) => dialectNames[source.dialect]),
  );
  const label = engines.size
    ? `Refresh data from ${new Intl.ListFormat('en').format(engines)}`
    : 'Refresh data';
  const { pending, refresh } = useContext(RefreshButtonContext);
  return (
    <DashboardActionTooltip label={label}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        className="text-muted-foreground"
        disabled={pending > 0}
        onClick={refresh}
      >
        <RefreshCw className={pending > 0 ? 'motion-safe:animate-spin' : undefined} />
      </Button>
    </DashboardActionTooltip>
  );
}

export function useDashboardQueryRefresh() {
  return useContext(RefreshContext);
}

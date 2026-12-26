import { ReportTable, ColumnHandle, type SaveTable } from './report-table';
import { ChartDataLabel } from './chart-data-label';
import { WidgetMenu, useExportControls, useExportSnapshot } from './export/actions';
import type { WidgetQueryResult } from '#/domain/export-data';
import { browserAnalytics } from '#/analytics/browser';
import { callApi as requestApi } from '#/api/client';
import { useDebouncedValue } from '#/lib/use-debounced-value';
import { withoutCardPresentation } from '#/domain/cache';
import { stableStringify } from '#/domain/hash';
import { activeDashboardPage } from '#/domain/dashboard-pages';
import { dashboardControlWidgets } from '#/domain/schema';

import { useDashboardQueryRefresh } from './dashboard-query-refresh';
import { DASHBOARD_GRID } from '#/domain/layout';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Label,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from 'recharts';
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ChevronsUpDown,
  CircleCheck,
  ImageIcon,
  X,
} from 'lucide-react';
import {
  drillPathSchema,
  type ComboMetric,
  type ControlState,
  type DashboardDocument,
  type DashboardHeader,
  type DashboardTheme,
  type DashboardWidget,
  type DateRange,
  type DrillPath,
  type WidgetSort,
} from '#/domain/schema';
import { drillLevels } from '#/domain/drill-down';
import {
  validViewerSort,
  nextSavedSort,
  nextViewerSort,
  sameSortTarget,
  sortColumnName,
} from '#/domain/table-sort';
import { numericMetricValue, type QueryResultColumn } from '#/domain/query-result';
import { useApiQuery } from '#/api/query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card';
import { Button } from '#/components/ui/button';
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '#/components/ui/chart';
import { Badge } from '#/components/ui/badge';
import { Command, CommandGroup, CommandInput, CommandList } from '#/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover';
import { Skeleton } from '#/components/ui/skeleton';
import { widgetQueryRequest } from '#/domain/widget-query';
import { cn } from '#/lib/utils';
import { textBoxClasses, textStyleClasses, valueStyleClasses } from '#/domain/text-style';
import { RichText } from '#/components/rich-text';
import { colorsPerCategory, paletteColor } from '#/domain/chart-colors';
import {
  cssColor,
  dashboardCanvasScheme,
  dashboardCanvasStyle,
  fitDimensionColumnWidth,
  resolveTableStyle,
  widgetBox,
  type WidgetBox,
} from '#/domain/appearance';
import {
  controlDefaultValues,
  toggleControlValue,
  reconcileDashboardControls,
} from '#/domain/control-state';
import {
  colorScaleBounds,
  colorScalePosition,
  pieBreakdownRows,
  pivotBreakdownRows,
  pivotWidthKey,
  pivotTableRows,
  type ScaleBounds,
  withComparisonSeries,
} from '#/domain/widget-results';
import { DateRangePicker } from '#/components/date-range-picker';
import { imageAssetUrl, imageSizes, imageSrcSet, type ImageAsset } from '#/domain/image-assets';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '#/components/ui/table';

/** Renders a dashboard page for viewers. `assets` sizes its image widgets (see getDashboard). */
export function DashboardView({
  assets,
  ...props
}: Parameters<typeof DashboardGrid>[0] & { assets?: ImageAsset[] }) {
  return (
    <DashboardAssetsProvider assets={assets}>
      <DashboardGrid {...props} />
    </DashboardAssetsProvider>
  );
}

function DashboardGrid({
  dashboard,
  pageId,
  shareToken,
  dateRange,
  onDateRangeChange,
  preview,
  sorts,
  onSortsChange,
  onSaveSort,
}: {
  dashboard: DashboardDocument;
  pageId?: string;
  shareToken?: string;
  dateRange?: DateRange;
  onDateRangeChange?: (range: DateRange) => void;
  // Queries run from the shown definitions rather than the stored ones, as for an earlier version.
  preview?: boolean;
  // Viewer table sorts by widget id, kept in the URL. Columns a table no longer shows are ignored.
  sorts?: Record<string, WidgetSort>;
  onSortsChange?: (sorts: Record<string, WidgetSort>) => void;
  // Set for editors: a header click saves the table's default sort instead of a viewer sort.
  onSaveSort?: (widget: DashboardWidget, sort: WidgetSort | undefined) => Promise<void>;
}) {
  const defaultDateRange = dashboardDateControlRange(dashboard);
  const [controlState, setControlState] = useState<ControlState>(() => ({
    ...initialControlState(dashboard),
    ...(dateRange && defaultDateRange ? { dateRange } : {}),
  }));
  useExportControls(controlState);
  const [controlsOpen, setControlsOpen] = useState(true);
  useEffect(() => {
    setControlState((current) => reconcileDashboardControls(dashboard, current));
  }, [dashboard.pages]);
  useEffect(() => {
    if (!defaultDateRange) return;
    setControlState((current) => ({ ...current, dateRange: dateRange ?? defaultDateRange }));
  }, [dateRange, defaultDateRange]);
  // Viewers don't get a widget still waiting for its image. Rows come from stored positions, so one
  // between other widgets still leaves its gap.
  const widgets = (activeDashboardPage(dashboard, pageId)?.widgets ?? []).filter(
    ({ definition }) => definition.type !== 'image' || definition.assetId,
  );
  // DOM order follows reading order for the stacked phone layout and screen readers. On larger
  // screens overlapping widgets paint in stored order instead, so later widgets sit on top.
  const ordered = [...widgets].sort(
    (left, right) => left.layout.y - right.layout.y || left.layout.x - right.layout.x,
  );
  // Fixed backgrounds pin their colour mode (see backgroundScheme). Records how often a page renders
  // in a mode that is not the viewer's own.
  useEffect(() => {
    const canvasScheme = dashboardCanvasScheme(dashboard.theme);
    const pinnedWidgets = widgets.filter(
      (widget) => widgetBox(dashboard.theme, widget.definition.appearance)['data-scheme'],
    ).length;
    if (!canvasScheme && !pinnedWidgets) return;
    browserAnalytics()?.capture('dashboard_scheme_pinned', {
      dashboard_id: dashboard.id,
      canvas_scheme: canvasScheme ?? 'follow',
      viewer_scheme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      pinned_widget_count: pinnedWidgets,
      shared: Boolean(shareToken),
    });
  }, [dashboard.id, pageId]);
  const controls = ordered.filter((widget) => isControlWidget(widget));
  const cards = ordered.filter((widget) => !isControlWidget(widget));
  const gridRows = contentSizedRows(widgets);
  const renderWidget = (widget: DashboardWidget) => (
    <div
      key={widget.id}
      data-widget-id={widget.id}
      className={cn(
        'relative min-w-0 md:z-(--grid-layer) md:[grid-column:var(--grid-column)] md:[grid-row:var(--grid-row)] [&>[data-slot=card]]:h-full',
        // Content-sized rows would otherwise also follow a fixed widget's natural height, such as a
        // chart's aspect ratio, and stretch the auto-height widget beside it.
        gridRows && !hasAutoHeight(widget) && 'md:[contain:size]',
      )}
      style={
        {
          '--grid-column': `${widget.layout.x + 1} / span ${Math.min(widget.layout.width, 12)}`,
          '--grid-row': `${widget.layout.y + 1} / span ${widget.layout.height}`,
          '--grid-layer': widgets.indexOf(widget),
        } as CSSProperties
      }
    >
      {!preview && <WidgetMenu widget={widget} />}
      <Widget
        widget={widget}
        dashboardId={dashboard.id}
        theme={dashboard.theme}
        timezone={dashboard.timezone}
        defaultDateRange={defaultDateRange}
        shareToken={shareToken}
        preview={preview}
        controlState={controlState}
        setControlState={setControlState}
        onDateRangeChange={onDateRangeChange}
        viewerSort={sorts?.[widget.id]}
        onViewerSort={
          onSortsChange &&
          ((sort) => {
            const { [widget.id]: _replaced, ...others } = sorts ?? {};
            onSortsChange(sort ? { ...others, [widget.id]: sort } : others);
          })
        }
        onSaveSort={onSaveSort && ((sort) => onSaveSort(widget, sort))}
      />
    </div>
  );
  const grid = (
    <div
      data-report-grid=""
      data-scheme={dashboardCanvasScheme(dashboard.theme)}
      className={cn(
        'grid grid-cols-1 gap-4 md:isolate md:auto-rows-[var(--grid-row-height)] md:grid-cols-12 md:gap-[var(--grid-gap)] md:p-[var(--grid-gap)]',
        gridRows && 'md:[grid-template-rows:var(--grid-rows)]',
      )}
      style={
        {
          ...dashboardCanvasStyle(dashboard.theme),
          '--grid-row-height': `${DASHBOARD_GRID.rowHeight}px`,
          '--grid-gap': `${DASHBOARD_GRID.margin[0]}px`,
          ...(gridRows ? { '--grid-rows': gridRows } : {}),
        } as CSSProperties
      }
    >
      {/*
        Below md the controls sit in a sticky bar above the widgets. `md:contents` dissolves both
        wrappers on larger screens so each control keeps its stored grid placement, and each control
        stays mounted exactly once either way.
      */}
      {controls.length ? (
        <div
          className="sticky top-(--app-header-height,0px) z-30 -mx-4 border-b bg-background/95 px-4 py-3 backdrop-blur-sm sm:-mx-6 sm:px-6 md:contents"
          role="region"
          aria-label="Dashboard controls"
        >
          <div className="flex items-center justify-between gap-2 md:hidden">
            <h2 className="text-sm font-medium">Controls</h2>
            <Button
              variant="outline"
              size="sm"
              aria-expanded={controlsOpen}
              aria-controls="dashboard-controls"
              onClick={() => setControlsOpen((open) => !open)}
            >
              {controlsOpen ? 'Hide controls' : 'Show controls'}
            </Button>
          </div>
          <div
            id="dashboard-controls"
            className={
              controlsOpen
                ? 'mt-3 flex max-h-[45vh] flex-col gap-3 overflow-y-auto md:contents'
                : 'hidden md:contents'
            }
          >
            {controls.map(renderWidget)}
          </div>
        </div>
      ) : null}
      {cards.map(renderWidget)}
    </div>
  );
  if (!hasDashboardHeader(dashboard.theme?.header)) return grid;
  return (
    <div className="flex flex-col">
      <DashboardHeaderBar dashboard={dashboard} shareToken={shareToken} />
      {grid}
    </div>
  );
}

export function hasDashboardHeader(header: DashboardHeader | undefined) {
  return Boolean(header?.logo || header?.tagline);
}

// Rendered logo height. Wide logos stay compact; tall ones get narrow.
const headerLogoHeight = 40;

/**
 * The dashboard's logo and tagline, above every page. It sits on the canvas background so it reads
 * as part of the report rather than as app chrome.
 */
export function DashboardHeaderBar({
  dashboard,
  shareToken,
}: {
  dashboard: Pick<DashboardDocument, 'id' | 'theme'>;
  shareToken?: string;
}) {
  const header = dashboard.theme?.header;
  const logo = header?.logo;
  return (
    <header
      aria-label="Report header"
      data-scheme={dashboardCanvasScheme(dashboard.theme)}
      className="flex min-h-14 items-center justify-between gap-4 py-2 md:px-2"
      style={dashboardCanvasStyle(dashboard.theme)}
    >
      {logo ? (
        <ThemedImage
          dashboardId={dashboard.id}
          shareToken={shareToken}
          assetId={logo.assetId}
          darkAssetId={logo.darkAssetId}
          alt={logo.alt}
          sizes={(asset) => `${Math.ceil((headerLogoHeight * asset.width) / asset.height)}px`}
          className="h-10 w-auto max-w-[50%] min-w-0 object-contain object-left"
        />
      ) : (
        <span />
      )}
      {header?.tagline ? (
        <p className="min-w-0 text-right text-sm text-muted-foreground">{header.tagline}</p>
      ) : null}
    </header>
  );
}

export function hasAutoHeight(widget: DashboardWidget) {
  return 'autoHeight' in widget.definition && Boolean(widget.definition.autoHeight);
}

/**
 * Row tracks for a page with auto-height widgets, or undefined to keep fixed rows. A row only
 * auto-height widgets cover follows their content, so they shrink and grow; a row a fixed widget
 * shares can grow for the auto-height content but never get shorter than it is today, and every
 * other row keeps its height. Fixed widgets are size-contained, so only auto-height content counts.
 * Widgets below an auto-height widget move with it, so nothing is clipped or covered.
 */
export function contentSizedRows(widgets: DashboardWidget[]) {
  if (!widgets.some(hasAutoHeight)) return undefined;
  const bottom = Math.max(...widgets.map((widget) => widget.layout.y + widget.layout.height));
  return Array.from({ length: bottom }, (_, row) => {
    const covering = widgets.filter(
      (widget) => widget.layout.y <= row && row < widget.layout.y + widget.layout.height,
    );
    const auto = covering.filter(hasAutoHeight).length;
    if (!auto) return 'var(--grid-row-height)';
    return auto === covering.length ? 'auto' : 'minmax(var(--grid-row-height), auto)';
  }).join(' ');
}

function isControlWidget(widget: DashboardWidget) {
  return widget.definition.type === 'control' || widget.definition.type === 'dateControl';
}

// Dimensions of the images the open dashboard shows, from `getDashboard`. Image widgets read them
// for `srcset` and their reserved size; viewers without an entry still get the original.
const DashboardAssetsContext = createContext<ReadonlyMap<string, ImageAsset>>(new Map());

export function DashboardAssetsProvider({
  assets,
  children,
}: {
  assets: ImageAsset[] | undefined;
  children: ReactNode;
}) {
  const byId = useMemo(() => new Map((assets ?? []).map((asset) => [asset.id, asset])), [assets]);
  return <DashboardAssetsContext value={byId}>{children}</DashboardAssetsContext>;
}

export function Widget({
  snapshot,
  widget,
  dashboardId,
  theme,
  timezone,
  defaultDateRange,
  shareToken,
  preview,
  builder,
  controlState,
  setControlState,
  onDateRangeChange,
  viewerSort,
  onViewerSort,
  onSaveSort,
  onResizeColumn,
}: {
  snapshot?: WidgetQueryResult;
  widget: DashboardWidget;
  dashboardId: string;
  theme: DashboardTheme | undefined;
  timezone: string;
  defaultDateRange?: DateRange;
  shareToken?: string;
  preview?: boolean;
  // Clicks on builder widgets select them, so links stay inert there.
  builder?: boolean;
  controlState: ControlState;
  setControlState: (state: ControlState) => void;
  onDateRangeChange?: (range: DateRange) => void;
} & TableInteractions) {
  // Every widget kind is a card, so the resolved background, border and colour mode land on it.
  const box = widgetBox(theme, widget.definition.appearance);
  if (widget.definition.type === 'image')
    return (
      <ImageWidget
        widget={widget}
        definition={widget.definition}
        dashboardId={dashboardId}
        shareToken={shareToken}
        builder={Boolean(builder)}
        box={box}
      />
    );
  if (widget.definition.type === 'text')
    return (
      <Card {...box}>
        {/* The card is stretched to its grid row, so the content takes the leftover height and the
            stored vertical alignment decides where the text sits in it. */}
        <CardContent
          className={cn('flex flex-1 flex-col', textBoxClasses(widget.definition.textStyle))}
        >
          <RichText
            markdown={widget.definition.content.document}
            className={textStyleClasses(widget.definition.textStyle)}
          />
        </CardContent>
      </Card>
    );
  if (widget.definition.type === 'dateControl')
    return (
      <DateControl
        box={box}
        timezone={timezone}
        defaultDateRange={defaultDateRange}
        controlState={controlState}
        setControlState={setControlState}
        onDateRangeChange={onDateRangeChange}
      />
    );
  if (widget.definition.type === 'control')
    return (
      <FilterControl
        box={box}
        widgetId={widget.id}
        definitionHash={widget.definitionHash}
        definition={widget.definition}
        dashboardId={dashboardId}
        shareToken={shareToken}
        controlState={controlState}
        setControlState={setControlState}
      />
    );
  if (snapshot && 'title' in widget.definition)
    return (
      <Card className="h-full min-h-0" {...box}>
        <CardHeader className="shrink-0">
          <CardTitle className={cn('pr-8', textStyleClasses(widget.definition.titleStyle))}>
            {widget.definition.title}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col overflow-auto">
          <div className="min-h-0 flex-1">
            <Result
              {...snapshot}
              definition={widget.definition}
              theme={theme}
              page={0}
              hasMore={false}
              setPage={() => {}}
            />
          </div>
        </CardContent>
      </Card>
    );
  return (
    <QueryCard
      box={box}
      theme={theme}
      widget={widget}
      dashboardId={dashboardId}
      shareToken={shareToken}
      preview={preview}
      controlState={controlState}
      viewerSort={viewerSort}
      onViewerSort={onViewerSort}
      onSaveSort={onSaveSort}
      onResizeColumn={onResizeColumn}
    />
  );
}

// Viewers keep their own sort. Only the builder supplies column resizing.
interface TableInteractions {
  onResizeColumn?: SaveTable;
  viewerSort?: WidgetSort;
  onViewerSort?: (sort: WidgetSort | undefined) => void;
  onSaveSort?: (sort: WidgetSort | undefined) => Promise<void>;
}

export function DashboardWidgetView({
  dashboard,
  widget,
  preview = false,
  controlState,
  setControlState,
  onSaveSort,
  onResizeColumn,
}: {
  dashboard: DashboardDocument;
  widget: DashboardWidget;
  preview?: boolean;
  controlState: ControlState;
  setControlState: (state: ControlState) => void;
  onSaveSort?: TableInteractions['onSaveSort'];
  onResizeColumn?: SaveTable;
}) {
  return (
    <>
      {!preview && <WidgetMenu widget={widget} builder />}
      <Widget
        widget={widget}
        dashboardId={dashboard.id}
        theme={dashboard.theme}
        timezone={dashboard.timezone}
        defaultDateRange={dashboardDateControlRange(dashboard)}
        preview={preview}
        builder
        controlState={controlState}
        setControlState={setControlState}
        onSaveSort={onSaveSort}
        onResizeColumn={onResizeColumn}
      />
    </>
  );
}

function ImageWidget({
  widget,
  definition,
  dashboardId,
  shareToken,
  builder,
  box,
}: {
  widget: DashboardWidget;
  definition: Extract<DashboardWidget['definition'], { type: 'image' }>;
  dashboardId: string;
  shareToken?: string;
  builder: boolean;
  box: WidgetBox;
}) {
  const assets = useContext(DashboardAssetsContext);
  const { assetId, title } = definition;
  return (
    <Card className="h-full min-h-0" {...box}>
      {title ? (
        <CardHeader className="shrink-0">
          <CardTitle>{title}</CardTitle>
        </CardHeader>
      ) : null}
      <CardContent className="flex min-h-0 flex-1">
        {!assetId ? (
          // Icon beside the label so the placeholder still fits a one-row image.
          <div className="flex size-full min-w-0 items-center justify-center gap-1.5 rounded-md bg-muted px-2 text-sm text-muted-foreground">
            <ImageIcon aria-hidden className="size-5 shrink-0" />
            <span className="truncate">Choose an image</span>
          </div>
        ) : builder && !assets.has(assetId) ? (
          // The asset route refuses an image until the saved dashboard shows it, and getDashboard
          // lists it from then on. Requesting it earlier could leave a broken image behind.
          <Skeleton className="size-full" />
        ) : (
          <ImageContent
            widget={widget}
            definition={definition}
            assetId={assetId}
            // Same wait as above for a dark image that was just picked; light stands in meanwhile.
            darkAssetId={
              builder && definition.darkAssetId && !assets.has(definition.darkAssetId)
                ? undefined
                : definition.darkAssetId
            }
            dashboardId={dashboardId}
            shareToken={shareToken}
            linked={!builder}
          />
        )}
      </CardContent>
    </Card>
  );
}

function ImageContent({
  widget,
  definition,
  assetId,
  darkAssetId,
  dashboardId,
  shareToken,
  linked,
}: {
  widget: DashboardWidget;
  definition: Extract<DashboardWidget['definition'], { type: 'image' }>;
  assetId: string;
  darkAssetId: string | undefined;
  dashboardId: string;
  shareToken?: string;
  linked: boolean;
}) {
  const image = (
    <ThemedImage
      dashboardId={dashboardId}
      shareToken={shareToken}
      assetId={assetId}
      darkAssetId={darkAssetId}
      alt={definition.alt}
      sizes={(asset) => imageSizes(widget.layout, asset, definition.fit)}
      className={cn(
        'size-full min-h-0',
        definition.fit === 'cover' ? 'object-cover' : 'object-contain',
      )}
    />
  );
  if (!linked || !definition.href) return image;
  return (
    <a
      href={definition.href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex size-full min-h-0"
    >
      {image}
    </a>
  );
}

/**
 * An uploaded image, and with a dark variant that one instead wherever dark mode applies, pinned
 * widget and canvas schemes included. The hidden variant is lazy, so viewers download only one.
 */
function ThemedImage({
  dashboardId,
  shareToken,
  assetId,
  darkAssetId,
  alt,
  sizes,
  className,
}: {
  dashboardId: string;
  shareToken?: string;
  assetId: string;
  darkAssetId?: string;
  alt: string | undefined;
  sizes: (asset: ImageAsset) => string;
  className: string;
}) {
  const assets = useContext(DashboardAssetsContext);
  const image = (id: string, mode?: 'light' | 'dark') => {
    const asset = assets.get(id);
    const url = (width?: number) => imageAssetUrl(dashboardId, id, { width, shareToken });
    return (
      <img
        key={id}
        src={url()}
        alt={alt}
        loading="lazy"
        decoding="async"
        {...(asset
          ? {
              srcSet: imageSrcSet(asset.width, url),
              sizes: sizes(asset),
              width: asset.width,
              height: asset.height,
            }
          : {})}
        className={cn(
          className,
          mode === 'light' && 'dark:hidden',
          mode === 'dark' && 'hidden dark:block',
        )}
      />
    );
  };
  if (!darkAssetId) return image(assetId);
  return (
    <>
      {image(assetId, 'light')}
      {image(darkAssetId, 'dark')}
    </>
  );
}

function DateControl({
  box,
  timezone,
  defaultDateRange,
  controlState,
  setControlState,
  onDateRangeChange,
}: {
  box: WidgetBox;
  timezone: string;
  defaultDateRange?: DateRange;
  controlState: ControlState;
  setControlState: (state: ControlState) => void;
  onDateRangeChange?: (range: DateRange) => void;
}) {
  const range = controlState.dateRange;
  if (!range) return null;
  return (
    <Card size="sm" className="h-full px-3 py-3 ring-inset" {...box}>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 md:flex-row md:items-center md:gap-3">
        <CardTitle className="shrink-0">Date range</CardTitle>
        <div className="min-w-0 flex-1 md:max-w-80">
          <DateRangePicker
            range={range}
            timezone={timezone}
            defaultRange={defaultDateRange}
            onChange={(next) => {
              setControlState({ ...controlState, dateRange: next });
              onDateRangeChange?.(next);
            }}
          />
        </div>
      </div>
    </Card>
  );
}

function FilterControl({
  box,
  widgetId,
  definitionHash,
  definition,
  dashboardId,
  shareToken,
  controlState,
  setControlState,
}: {
  box: WidgetBox;
  widgetId: string;
  definitionHash: string;
  definition: Extract<DashboardWidget['definition'], { type: 'control' }>;
  dashboardId: string;
  shareToken?: string;
  controlState: ControlState;
  setControlState: (state: ControlState) => void;
}) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const debouncedSearch = useDebouncedValue(search);
  const optionsQuery = useApiQuery<{ values: unknown[] }>(
    {
      action: 'getControlOptions',
      dashboardId,
      controlId: widgetId,
      shareToken,
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
    },
    { revision: definitionHash },
  );
  const values = optionsQuery.data?.values ?? [];
  const status = optionsQuery.isError
    ? 'error'
    : optionsQuery.isPending || search !== debouncedSearch
      ? 'loading'
      : 'ready';
  const selected = (controlState.values?.[widgetId] ?? []).map(String);
  const updateSelected = (next: string[]) =>
    setControlState({
      ...controlState,
      values: { ...controlState.values, [widgetId]: next },
    });
  const select = (value: string) => {
    if (!definition.allowMultiple) {
      updateSelected(toggleControlValue(selected, value, false));
      setOpen(false);
      return;
    }
    updateSelected(toggleControlValue(selected, value, true));
  };
  return (
    <Card size="sm" className="h-full px-3 py-3 ring-inset" {...box}>
      <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 md:flex-row md:items-center md:gap-3">
        <CardTitle className="shrink-0">{definition.userDefinedName ?? 'Filter'}</CardTitle>
        <div className="flex min-w-0 flex-1 flex-col gap-2 md:max-w-80">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className="w-full justify-between font-normal"
                  aria-label={`Choose ${definition.userDefinedName ?? 'filter'} values`}
                />
              }
            >
              {selected.length
                ? definition.allowMultiple
                  ? `${selected.length} selected`
                  : selected[0]
                : 'All values'}
              <ChevronsUpDown className="size-4 opacity-50" />
            </PopoverTrigger>
            <PopoverContent className="w-(--anchor-width) p-0" align="start">
              <Command shouldFilter={false} label={definition.userDefinedName ?? 'Filter values'}>
                <CommandInput
                  value={search}
                  onValueChange={setSearch}
                  placeholder="Search values…"
                />
                <CommandList aria-multiselectable={definition.allowMultiple || undefined}>
                  {status === 'loading' ? (
                    <div role="status" className="py-6 text-center text-sm text-muted-foreground">
                      Loading…
                    </div>
                  ) : status === 'error' ? (
                    <div role="alert" className="flex flex-col items-center gap-2 py-6 text-sm">
                      <p>Could not load values.</p>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void optionsQuery.refetch()}
                      >
                        Retry
                      </Button>
                    </div>
                  ) : values.length ? (
                    <CommandGroup>
                      {values.map((value) => {
                        const option = String(value);
                        const checked = selected.includes(option);
                        return (
                          <button
                            type="button"
                            role="option"
                            key={option}
                            aria-selected={checked}
                            className="flex min-h-10 w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                            onKeyDown={handleFilterOptionKeyDown}
                            onClick={() => select(option)}
                          >
                            {option}
                            <span aria-hidden="true" className="ml-auto">
                              {checked ? '✓' : ''}
                            </span>
                          </button>
                        );
                      })}
                    </CommandGroup>
                  ) : (
                    <div className="py-6 text-center text-sm">No values found.</div>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
          {selected.length ? (
            <div className="flex flex-wrap gap-1.5">
              {selected.map((value) => (
                <Badge key={value} variant="secondary" className="gap-1 pr-1">
                  {value}
                  <button
                    type="button"
                    className="flex size-6 items-center justify-center rounded-sm hover:bg-muted"
                    aria-label={`Remove ${value}`}
                    onClick={() => updateSelected(selected.filter((item) => item !== value))}
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              <Button variant="ghost" size="xs" onClick={() => updateSelected([])}>
                Clear
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function handleFilterOptionKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
  if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.stopPropagation();
  if (event.key === 'Enter' || event.key === ' ') return;
  event.preventDefault();
  const options = [
    ...(event.currentTarget
      .closest('[role="listbox"]')
      ?.querySelectorAll<HTMLElement>('[role="option"]') ?? []),
  ];
  const index = options.indexOf(event.currentTarget);
  const direction = event.key === 'ArrowDown' ? 1 : -1;
  options[(index + direction + options.length) % options.length]?.focus();
}

// Start visible cards first. Once a card has loaded, scrolling away must not
// cancel its query or cause another request on the way back.
function useCardVisibility() {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const { top, bottom } = card.getBoundingClientRect();
    if ((top < window.innerHeight && bottom > 0) || !window.IntersectionObserver) {
      setReady(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setReady(true);
        observer.disconnect();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, []);
  return { ref, ready };
}

function WidgetSkeleton({ type }: { type: DashboardWidget['definition']['type'] }) {
  if (type === 'scorecard' || type === 'gauge') return <Skeleton className="h-9 w-2/5" />;
  if (type === 'table')
    return (
      <div className="grid grid-cols-3 gap-x-6 gap-y-4 overflow-hidden">
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="h-4" />
        ))}
      </div>
    );
  if (type === 'pie')
    return <Skeleton className="mx-auto aspect-square h-full max-w-full rounded-full" />;
  return (
    <div className="flex h-full items-end gap-3">
      {[40, 65, 50, 80, 60, 90].map((height) => (
        <Skeleton key={height} className="flex-1" style={{ height: height + '%' }} />
      ))}
    </div>
  );
}

function SlowQuery() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <CardDescription role="status">Still waiting for data…</CardDescription> : null;
}

function QueryCard({
  box,
  theme,
  widget,
  dashboardId,
  shareToken,
  preview,
  controlState,
  viewerSort: requestedSort,
  onViewerSort,
  onSaveSort,
  onResizeColumn,
}: {
  box: WidgetBox;
  theme: DashboardTheme | undefined;
  widget: DashboardWidget;
  dashboardId: string;
  shareToken?: string;
  preview?: boolean;
  controlState: ControlState;
} & TableInteractions) {
  const definition = widget.definition;
  const viewerSort = validViewerSort(definition, requestedSort);
  const sortKey = stableStringify(viewerSort ?? null);
  const [sortSave, setSortSave] = useState<{
    status: 'saving' | 'saved' | 'failed';
    message: string;
  }>();
  useEffect(() => {
    if (!sortSave || sortSave.status === 'saving') return;
    const timeout = setTimeout(() => setSortSave(undefined), 4_000);
    return () => clearTimeout(timeout);
  }, [sortSave]);
  // Compare query inputs by content, since saves and refreshes replace their objects. Restyling
  // the card never re-runs the query or resets paging and drill state.
  const definitionKey = stableStringify(withoutCardPresentation(definition));
  // Empty selections are left out so a control that only gains an empty entry does not re-run
  // the query. Controls with defaults always carry values, so no default is hidden by this.
  const controlsKey = stableStringify({
    dateRange: controlState.dateRange,
    values: Object.fromEntries(
      Object.entries(controlState.values ?? {}).filter(([, values]) => values.length > 0),
    ),
  });
  const { revision, inputsRevision, changePending } = useDashboardQueryRefresh();
  const refreshed = useRef(revision);
  const [page, setPage] = useState(0);
  // Clicked values per drilled level. Kept across control changes, dropped when the widget changes.
  const [drillPath, setDrillPath] = useState<DrillStep[]>([]);
  useEffect(() => setPage(0), [controlsKey, dashboardId, definitionKey, sortKey, widget.id]);
  // Keeps the same array when nothing is drilled, so mounting does not trigger a second query.
  useEffect(
    () => setDrillPath((path) => (path.length ? [] : path)),
    [dashboardId, definitionKey, widget.id],
  );
  const request = widgetQueryRequest({
    dashboardId,
    widget,
    controlState,
    drillPath: drillPath.length ? drillPath.map((step) => step.value) : undefined,
    sort: viewerSort,
    preview: preview ?? false,
    shareToken,
    page,
    refresh: false,
  });
  const { ref, ready } = useCardVisibility();
  const resultQuery = useApiQuery<WidgetQueryResult>(request, {
    enabled: ready || revision !== refreshed.current,
    revision: [
      revision,
      inputsRevision,
      definitionKey,
      controlsKey,
      widget.definitionHash,
      widget.layout.width,
    ],
    queryFn: async (signal) => {
      const result = await requestApi<WidgetQueryResult>(
        widgetQueryRequest({
          dashboardId,
          widget,
          controlState,
          drillPath: drillPath.length ? drillPath.map((step) => step.value) : undefined,
          sort: viewerSort,
          preview: preview ?? false,
          shareToken,
          page,
          refresh: revision !== refreshed.current,
        }),
        {
          signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
        },
      );
      refreshed.current = revision;
      return result;
    },
  });
  // Keep the previous page or refresh usable on failure, but never reuse rows for
  // a different filter, definition, or drill level. A new sort keeps the old rows until the
  // sorted ones arrive, like paging, so the header a keyboard user just pressed stays focused.
  const resultContext = stableStringify([
    dashboardId,
    shareToken,
    definition.type === 'table'
      ? stableStringify(withoutCardPresentation({ ...definition, sort: undefined }))
      : definitionKey,
    controlsKey,
    drillPath,
    preview,
  ]);
  const previousResult = useRef<{ context: string; data: WidgetQueryResult }>(undefined);
  if (resultQuery.data) previousResult.current = { context: resultContext, data: resultQuery.data };
  const displayed =
    resultQuery.data ??
    (previousResult.current?.context === resultContext ? previousResult.current.data : undefined);
  const {
    rows,
    columns,
    comparisonRows,
    summaryRow,
    scaleBounds,
    hasMore = false,
  } = displayed ?? {};
  // An unvisited card has no snapshot. Export can query it like a widget on another page.
  useExportSnapshot(
    widget.id,
    !ready && resultQuery.isPending && !resultQuery.isFetching
      ? undefined
      : {
          drillPath: request.drillPath,
          result:
            resultQuery.isFetching || resultQuery.error || preview ? undefined : resultQuery.data,
        },
  );
  const error = resultQuery.error?.message;
  useEffect(() => {
    if (!resultQuery.isFetching) return;
    changePending(1);
    return () => changePending(-1);
  }, [resultQuery.isFetching, changePending]);
  if (!('title' in definition) || definition.type === 'image') return null;
  const canDrill = drillPath.length < drillLevels(definition).length - 1;
  // Dropping the old level's rows shows a skeleton and keeps a second click from drilling into a
  // value of the level that is being left.
  const changeDrillPath = (next: DrillStep[]) => {
    setDrillPath(next);
  };
  const shownSort = viewerSort ?? (definition.type === 'table' ? definition.sort?.[0] : undefined);
  // Editors save the default every viewer sees; viewers only reorder their own view.
  const sortBy =
    definition.type !== 'table'
      ? undefined
      : onSaveSort
        ? (target: WidgetSort['target']) => {
            // The next step depends on the saved sort, which is only shown after the save.
            if (sortSave?.status === 'saving') return;
            const next = nextSavedSort(shownSort, target);
            setSortSave({ status: 'saving', message: 'Saving default sort…' });
            onSaveSort(next).then(
              () => {
                trackTableSort(target, next, 'saved');
                setSortSave({
                  status: 'saved',
                  message: next ? 'Saved as default sort' : 'Default sort removed',
                });
              },
              (caught: unknown) =>
                setSortSave({
                  status: 'failed',
                  message: caught instanceof Error ? caught.message : 'The sort was not saved.',
                }),
            );
          }
        : onViewerSort
          ? (target: WidgetSort['target']) => {
              const next = nextViewerSort(definition, viewerSort, target);
              trackTableSort(target, next, 'viewer');
              onViewerSort(next);
            }
          : undefined;
  function trackTableSort(
    target: WidgetSort['target'],
    next: WidgetSort | undefined,
    scope: 'saved' | 'viewer',
  ) {
    browserAnalytics()?.capture('table_sorted', {
      dashboard_id: dashboardId,
      widget_id: widget.id,
      column: sortColumnName(target),
      column_kind: target.kind,
      // `none` is dimension order for a saved sort and the editor's default for a viewer sort.
      direction: next?.direction ?? 'none',
      scope,
      shared: Boolean(shareToken),
    });
  }
  return (
    <Card ref={ref} className="h-full min-h-0" {...box}>
      <CardHeader className="shrink-0">
        <CardTitle className={cn('pr-8', textStyleClasses(definition.titleStyle))}>
          {definition.title}
        </CardTitle>
        {drillPath.length ? <DrillBreadcrumb path={drillPath} onChange={changeDrillPath} /> : null}
        {resultQuery.isFetching && !displayed && <SlowQuery key={resultContext} />}
        {error && displayed ? <CardDescription>{error}</CardDescription> : null}
        {definition.type === 'table' ? (
          <p
            role="status"
            className={cn(
              'text-xs empty:hidden',
              sortSave?.status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
            )}
          >
            {sortSave?.message}
          </p>
        ) : null}
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col overflow-auto">
        {!rows || !columns ? (
          error ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-destructive">{error}</p>
              <Button variant="outline" size="sm" onClick={() => void resultQuery.refetch()}>
                Retry
              </Button>
            </div>
          ) : (
            <WidgetSkeleton type={definition.type} />
          )
        ) : (
          <div className="min-h-0 flex-1">
            <Result
              definition={definition}
              theme={theme}
              rows={rows}
              columns={columns}
              comparisonRows={comparisonRows}
              summaryRow={summaryRow}
              scaleBounds={scaleBounds}
              page={page}
              hasMore={hasMore}
              setPage={setPage}
              onDrill={canDrill ? (step) => changeDrillPath([...drillPath, step]) : undefined}
              sort={shownSort}
              onSort={sortBy}
              onResizeColumn={onResizeColumn}
            />
            {error ? (
              <Button variant="outline" size="sm" onClick={() => void resultQuery.refetch()}>
                Retry
              </Button>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface DrillStep {
  value: DrillPath[number];
  label: string;
}

const ariaSort = { asc: 'ascending', desc: 'descending' } as const;

// A table heading, with an arrow while the table is sorted by it. A button when it can be sorted.
function SortHeading({
  label,
  direction,
  onSort,
}: {
  label: string;
  direction?: WidgetSort['direction'];
  onSort?: () => void;
}) {
  const Arrow = direction === 'asc' ? ArrowUp : ArrowDown;
  const content = (
    <>
      <span className="min-w-0">{label}</span>
      {direction ? <Arrow aria-hidden className="size-3 shrink-0" /> : null}
    </>
  );
  if (!onSort)
    return direction ? (
      <span className="inline-flex max-w-full items-center gap-1">{content}</span>
    ) : (
      label
    );
  return (
    <button
      type="button"
      className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm text-left underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onSort}
    >
      {content}
    </button>
  );
}

function DrillBreadcrumb({
  path,
  onChange,
}: {
  path: DrillStep[];
  onChange: (path: DrillStep[]) => void;
}) {
  return (
    <nav aria-label="Drill-down" className="-ml-2 flex flex-wrap items-center text-xs">
      <Button variant="ghost" size="xs" onClick={() => onChange([])}>
        All
      </Button>
      {path.map((step, index) => (
        <Fragment key={index}>
          <ChevronRight className="size-3 text-muted-foreground" aria-hidden />
          {index === path.length - 1 ? (
            <span aria-current="location" className="px-2 font-medium">
              {step.label}
            </span>
          ) : (
            <Button variant="ghost" size="xs" onClick={() => onChange(path.slice(0, index + 1))}>
              {step.label}
            </Button>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

// BigQuery can return INT64 values as strings beyond Number's exact range.
function comparableGaugeValue(value: unknown) {
  return typeof value === 'string' && /^[+-]?\d+$/u.test(value.trim())
    ? BigInt(value)
    : Number(value);
}

export function Result({
  definition,
  theme,
  rows,
  columns,
  comparisonRows,
  summaryRow,
  scaleBounds,
  page,
  hasMore,
  setPage,
  onDrill,
  sort,
  onSort,
  onResizeColumn,
}: {
  definition: Extract<DashboardWidget['definition'], { title: string }>;
  // Supplies the theme's table defaults.
  theme?: DashboardTheme;
  rows: Record<string, unknown>[];
  columns: QueryResultColumn[];
  comparisonRows?: Record<string, unknown>[];
  summaryRow?: Record<string, unknown>;
  // Whole-result bounds for paged tables. Without them the scale spans the rows shown.
  scaleBounds?: Record<string, ScaleBounds>;
  page: number;
  hasMore: boolean;
  setPage: (page: number) => void;
  /** Set while the chart has a deeper drill level; called with the clicked dimension value. */
  onDrill?: (step: DrillStep) => void;
  /** The table's shown sort, marked on its header. */
  sort?: WidgetSort;
  onResizeColumn?: SaveTable;
  /** Makes table headers clickable; called with the clicked column. */
  onSort?: (target: WidgetSort['target']) => void;
}) {
  const dimensionColumns = columns.filter((column) => column.kind === 'dimension');
  const metricColumns = columns.filter((column) => column.kind === 'metric');
  if (definition.type === 'scorecard' || definition.type === 'gauge') {
    const metric = metricColumns[0]!;
    const value = rows[0]?.[metric.key];
    const previous = comparisonRows?.[0]?.[metric.key];
    const maximum =
      definition.type === 'gauge'
        ? definition.upperLimit?.kind === 'manual'
          ? definition.upperLimit.value
          : rows[0]?.upper_limit
        : undefined;
    const parsedMaximum = maximum == null ? undefined : Number(maximum);
    const numericMaximum =
      parsedMaximum !== undefined && Number.isFinite(parsedMaximum) && parsedMaximum > 0
        ? parsedMaximum
        : undefined;
    const valueClasses = valueStyleClasses(
      definition.valueStyle,
      numericMaximum === undefined ? 'single' : 'goal',
    );
    const goalReached =
      numericMaximum !== undefined && comparableGaugeValue(value) >= comparableGaugeValue(maximum);
    return (
      <div className={cn('@container space-y-2', valueClasses.box)}>
        {numericMaximum !== undefined ? (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm wrap-anywhere">
            <span>{metric.label}</span>
            <p
              className={cn(
                'flex-auto text-right font-semibold',
                valueClasses.value,
                valueClasses.box,
              )}
            >
              {formatValue(value, metric)} / {formatValue(maximum, metric)}
              {goalReached && (
                <CircleCheck
                  role="img"
                  aria-label="Goal reached"
                  className="ml-1 inline size-[1.15em] align-text-bottom text-emerald-600 dark:text-emerald-400"
                />
              )}
            </p>
          </div>
        ) : (
          <p className={cn('font-semibold tracking-tight', valueClasses.value)}>
            {formatValue(value, metric)}
          </p>
        )}
        {previous !== undefined ? (
          <p className="text-sm text-muted-foreground">Previous: {formatValue(previous, metric)}</p>
        ) : null}
        {numericMaximum !== undefined ? (
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            aria-label={`${String(value)} of ${String(maximum)}`}
          >
            <div
              className={cn(
                'h-full',
                goalReached ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-primary',
              )}
              style={{
                width: `${Math.min(100, Math.max(0, (Number(value) / numericMaximum) * 100))}%`,
              }}
            />
          </div>
        ) : null}
      </div>
    );
  }
  if (definition.type === 'table') {
    const rowColumns = dimensionColumns.slice(0, definition.dimensions.length);
    const pivotColumn = definition.pivotDimension
      ? dimensionColumns[definition.dimensions.length]
      : undefined;
    const pivotSeries = pivotColumn
      ? pivotTableRows(
          [...rows, ...(comparisonRows ?? [])],
          rowColumns.map((column) => column.key),
          pivotColumn.key,
          metricColumns.map((column) => column.key),
        ).series.map((series) => ({
          ...series,
          label: customDateLabel(series.label, pivotColumn) ?? series.label,
        }))
      : undefined;
    const tableRows = pivotColumn
      ? pivotTableRows(
          rows,
          rowColumns.map((column) => column.key),
          pivotColumn.key,
          metricColumns.map((column) => column.key),
          pivotSeries,
        ).rows
      : rows;
    const tableComparisonRows = pivotColumn
      ? pivotTableRows(
          comparisonRows ?? [],
          rowColumns.map((column) => column.key),
          pivotColumn.key,
          metricColumns.map((column) => column.key),
          pivotSeries,
        ).rows
      : comparisonRows;
    const metricBounds =
      scaleBounds ??
      colorScaleBounds(
        rows,
        metricColumns.map((column) => column.key),
      );
    const tableMetricColumns = pivotSeries
      ? pivotSeries.flatMap((series) =>
          metricColumns.map((column) => ({
            ...column,
            key: `${series.key}_${column.key}`,
            bounds: metricBounds[column.key],
          })),
        )
      : metricColumns.map((column) => ({ ...column, bounds: metricBounds[column.key] }));
    const tableColumns: Array<QueryResultColumn & { bounds?: ScaleBounds }> = [
      ...rowColumns,
      ...tableMetricColumns,
    ];
    const widths = [
      ...definition.dimensions.map((d) => d.resizedWidth),
      ...(pivotSeries
        ? pivotSeries.flatMap((series) =>
            definition.metrics.map(
              (metric, i) =>
                (metric.pivotWidths ?? metricColumns[i]?.pivotWidths)?.[
                  pivotWidthKey(definition.pivotDimension!.fieldId, series.value)
                ],
            ),
          )
        : definition.metrics.map((metric) => metric.resizedWidth)),
    ];
    const summary = definition.showSummaryRow ? summaryRow : undefined;
    const style = resolveTableStyle(theme, definition.tableStyle);
    const fit = style.columnSizing === 'fit';
    const compact = style.density === 'compact';
    const dimensionWidth =
      style.dimensionColumnWidth ?? (fit ? fitDimensionColumnWidth : undefined);
    const headClass = compact ? 'h-6 px-1.5 py-0.5' : 'h-8 py-1';
    const cellClass = compact ? 'h-6 px-1.5 py-0.5' : 'h-7 px-2 py-1';
    // Keep metric words intact while allowing names to shrink below their headings.
    const headTextClass = fit && 'whitespace-normal align-bottom';
    // An inset shadow instead of a border, because borders on a sticky header scroll away.
    const separator = style.headerSeparatorWidth
      ? {
          boxShadow: `inset 0 -${style.headerSeparatorWidth}px 0 ${cssColor(
            style.headerSeparatorColor ?? 'theme:brand',
            theme,
          )}`,
        }
      : undefined;
    const nameWidth = (index: number) =>
      definition.dimensions[index]?.columnWidth ?? dimensionWidth;
    const dimensionStyle = (index: number): CSSProperties =>
      fit
        ? { width: `min(${nameWidth(index)}px, ${50 / rowColumns.length}cqw)`, minWidth: 48 }
        : { maxWidth: nameWidth(index) };
    const metricStyle = (index: number): CSSProperties => ({
      minWidth: definition.metrics[index]?.columnWidth,
    });
    // Header clicks sort by a row dimension or, outside pivots, a metric.
    const sortTarget = (column: QueryResultColumn): WidgetSort['target'] | undefined => {
      const dimension = rowColumns.indexOf(column);
      if (dimension >= 0)
        return { kind: 'dimension', fieldId: definition.dimensions[dimension]!.fieldId };
      const metric = metricColumns.indexOf(column);
      return metric >= 0 && !pivotSeries ? { kind: 'metric', index: metric } : undefined;
    };
    const sortHead = (
      column: QueryResultColumn,
      index: number,
      series?: { label: string; value: string },
    ) => {
      const target = sortTarget(column);
      const direction =
        target && sort && sameSortTarget(sort.target, target) ? sort.direction : undefined;
      return {
        'aria-sort': direction && ariaSort[direction],
        children: (
          <>
            <SortHeading
              label={column.label}
              direction={direction}
              onSort={target && onSort ? () => onSort(target) : undefined}
            />
            {onResizeColumn && (
              <ColumnHandle
                index={index}
                label={series ? series.label + ' ' + column.label : column.label}
                definition={definition}
                pivotValue={series?.value}
                savedWidths={widths}
                save={onResizeColumn}
              />
            )}
          </>
        ),
      };
    };
    const cellTitle = (index: number, value: ReactNode) => {
      if (widths[index] === undefined) return;
      // formatValue renders only the missing metric marker as styled JSX.
      return typeof value === 'string' ? value : 'null';
    };
    // Exclude long names from intrinsic table sizing. The browser measures the actual
    // formatted metrics (including totals) and the table container scrolls if needed.
    const truncated = (index: number, value: ReactNode) =>
      index < rowColumns.length && nameWidth(index) ? (
        <div
          data-name=""
          className={cn('truncate', fit && 'w-0 min-w-full')}
          title={typeof value === 'string' ? value : undefined}
          style={fit ? undefined : { maxWidth: nameWidth(index) }}
        >
          {value}
        </div>
      ) : (
        value
      );
    const plainCell = (
      column: QueryResultColumn,
      index: number,
      value: ReactNode,
      padding?: string,
    ) => (
      <TableCell
        key={column.key}
        title={cellTitle(index, value)}
        className={cn(padding, column.kind === 'metric' && 'text-right tabular-nums')}
      >
        {truncated(index, value)}
      </TableCell>
    );
    return (
      <div className={cn('space-y-3', fit && '@container')}>
        <ReportTable widths={widths} className={tableTextClasses[style.textSize]}>
          <TableHeader
            className={cn('sticky top-0 z-10 bg-card', separator && '[&_tr:last-child]:border-b-0')}
          >
            <TableRow>
              {rowColumns.map((column, index) => (
                <TableHead
                  key={column.key}
                  rowSpan={pivotSeries ? 2 : undefined}
                  className={cn(headClass, headTextClass, fit && '[overflow-wrap:anywhere]')}
                  style={{ ...separator, ...dimensionStyle(index) }}
                  data-leaf=""
                  {...sortHead(column, index)}
                />
              ))}
              {pivotSeries
                ? pivotSeries.map((series) => (
                    <TableHead
                      key={series.key}
                      colSpan={metricColumns.length}
                      className={cn(headClass, headTextClass, 'border-l text-center')}
                    >
                      {series.label}
                    </TableHead>
                  ))
                : metricColumns.map((column, index) => (
                    <TableHead
                      key={column.key}
                      className={cn(headClass, headTextClass, 'text-right')}
                      style={{ ...separator, ...metricStyle(index) }}
                      data-leaf=""
                      {...sortHead(column, rowColumns.length + index)}
                    />
                  ))}
            </TableRow>
            {pivotSeries ? (
              <TableRow>
                {pivotSeries.flatMap((series, group) =>
                  metricColumns.map((column, index) => (
                    <TableHead
                      key={`${series.value}_${column.key}`}
                      className={cn(
                        compact ? 'h-6 px-1.5 py-0.5' : 'h-7 py-1',
                        headTextClass,
                        'border-l text-right',
                      )}
                      style={{ ...separator, ...metricStyle(index) }}
                      data-leaf=""
                      {...sortHead(
                        column,
                        rowColumns.length + group * metricColumns.length + index,
                        series,
                      )}
                    />
                  )),
                )}
              </TableRow>
            ) : null}
          </TableHeader>
          <TableBody>
            {tableRows.map((row, index) => {
              const grouping = Number(row.__grouping ?? 0);
              const grandTotal = grouping > 0 && row.dimension_1 == null;
              const subtotal = grouping > 0 && !grandTotal;
              const startsGroup =
                index > 0 && !grandTotal && row.dimension_1 !== tableRows[index - 1]?.dimension_1;
              return (
                <TableRow
                  key={index}
                  className={cn(
                    startsGroup && 'border-t-2 border-t-foreground/20',
                    // Totals carry the numbers people actually read off the table, so they get a
                    // rule above them and a heavier weight rather than a faint tint alone.
                    subtotal && 'border-t border-t-foreground/20 bg-muted font-semibold',
                    grandTotal &&
                      'table-grand-total sticky bottom-0 z-10 bg-muted font-semibold hover:bg-muted',
                  )}
                >
                  {tableColumns.map((column, columnIndex) => {
                    let value = formatValue(row[column.key], column);
                    if (grandTotal && columnIndex === 0) value = 'Grand total';
                    else if (subtotal && columnIndex === definition.dimensions.length - 1)
                      value = 'Total';
                    else if ((subtotal || grandTotal) && row[column.key] == null) value = '';
                    const scale = column.colorScale;
                    const position =
                      scale && !subtotal && !grandTotal
                        ? colorScalePosition(row[column.key], column.bounds, scale.invert)
                        : undefined;
                    return (
                      <TableCell
                        key={column.key}
                        title={cellTitle(columnIndex, value)}
                        className={cn(
                          cellClass,
                          column.kind === 'metric' && 'text-right tabular-nums',
                          conditionalFormatClass(row[column.key], column),
                        )}
                        style={
                          scale?.style === 'heatmap' && position !== undefined
                            ? { backgroundColor: colorScaleTint(scale.color, position * 45) }
                            : undefined
                        }
                      >
                        {scale?.style === 'bar' && position !== undefined && fit ? (
                          // Shared columns can be too narrow for a bar beside the value, so the
                          // bar sits behind it instead.
                          <div className="relative">
                            <span
                              aria-hidden
                              data-slot="color-scale-bar"
                              className="absolute inset-y-0 left-0 rounded-sm"
                              style={{
                                width: `${position * 100}%`,
                                backgroundColor: colorScaleTint(scale.color, 35),
                              }}
                            />
                            <div className="relative">{value}</div>
                          </div>
                        ) : scale?.style === 'bar' && position !== undefined ? (
                          <div className="flex items-center gap-2">
                            <span aria-hidden className="h-3 min-w-8 flex-1">
                              <span
                                data-slot="color-scale-bar"
                                className="block h-full rounded-sm"
                                style={{
                                  width: `${position * 100}%`,
                                  backgroundColor: colorScaleTint(scale.color, 60),
                                }}
                              />
                            </span>
                            {value}
                          </div>
                        ) : (
                          truncated(columnIndex, value)
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              );
            })}
            {summary && !pivotSeries ? (
              <TableRow className="border-t-2 border-t-foreground/40 bg-muted font-semibold">
                {columns.map((column, index) =>
                  plainCell(
                    column,
                    index,
                    index === 0 && definition.dimensions.length > 0
                      ? 'Summary'
                      : index < definition.dimensions.length
                        ? ''
                        : formatValue(summary[column.key], column),
                    cellClass,
                  ),
                )}
              </TableRow>
            ) : null}
          </TableBody>
          {tableComparisonRows?.length ? (
            <TableBody>
              <TableRow>
                <TableHead
                  scope="rowgroup"
                  colSpan={tableColumns.length}
                  className="pt-3 pb-2 text-sm"
                >
                  {definition.comparison?.mode === 'previousYear'
                    ? 'Previous year'
                    : 'Previous period'}
                </TableHead>
              </TableRow>
              {tableComparisonRows.map((row, index) => (
                <TableRow key={index}>
                  {tableColumns.map((column, index) =>
                    plainCell(
                      column,
                      index,
                      formatValue(row[column.key], column),
                      compact ? cellClass : undefined,
                    ),
                  )}
                </TableRow>
              ))}
            </TableBody>
          ) : null}
        </ReportTable>
        {/* Hidden while every row fits on one page. A page number rather than a row range,
            because subtotal and grand total rows take page slots and would skew the count. */}
        {definition.resultLimit.mode === 'pagination' && (page > 0 || hasMore) ? (
          <div data-table-pager="" className="flex items-center justify-between text-sm">
            <span>Page {page + 1}</span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!hasMore}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }
  if (
    (!rows.length && !comparisonRows?.length) ||
    !dimensionColumns.length ||
    !metricColumns.length
  )
    return <p className="text-sm text-muted-foreground">No rows for this date range.</p>;
  let dimension = dimensionColumns[0]!;
  const drillColumn = dimension;
  let currentRows = normalizeMetricValues(rows, metricColumns);
  let previousRows = normalizeMetricValues(comparisonRows ?? [], metricColumns);
  let chartMetrics = metricColumns;
  if (definition.type === 'bar' && definition.breakdownDimension && dimensionColumns[1]) {
    const breakdownSeries = pivotBreakdownRows([...currentRows, ...previousRows]).series;
    currentRows = pivotBreakdownRows(currentRows, breakdownSeries).rows;
    previousRows = pivotBreakdownRows(previousRows, breakdownSeries).rows;
    chartMetrics = breakdownSeries.map((series) => ({
      ...metricColumns[0]!,
      key: series.key,
      label: customDateLabel(series.label, dimensionColumns[1]!) ?? series.label,
    }));
  }
  if (definition.type === 'pie' && definition.breakdownDimension && dimensionColumns[1]) {
    currentRows = pieBreakdownRows(
      currentRows,
      (value, index) => customDateLabel(value, dimensionColumns[index]!) ?? String(value),
    );
    dimension = {
      ...dimension,
      key: 'label',
      dataType: dimensionColumns.some((column) => column.dateFormat) ? 'text' : dimension.dataType,
    };
  }
  const comparison =
    definition.type !== 'pie' && previousRows.length
      ? withComparisonSeries(
          currentRows,
          previousRows,
          'key',
          chartMetrics.map((metric) => metric.key),
        )
      : undefined;
  let chartRows = comparison?.rows ?? currentRows;
  const comboMetrics = definition.type === 'combo' ? definition.metrics : undefined;
  // With both combo axes in use, the legend and tooltip say which scale a series is read against.
  const axisSuffix = (index: number) => {
    const axis = comboMetrics?.[index]?.axis;
    return axis && new Set(comboMetrics.map((metric) => metric.axis)).size > 1
      ? ` (${axis} axis)`
      : '';
  };
  const sourceSeries = [
    ...chartMetrics.map((column, index) => ({
      sourceKey: column.key,
      column,
      colorIndex: index,
      yAxisId: comboMetrics?.[index]?.axis ?? lineMetricAxis(index),
      mark: comboMetrics?.[index]?.mark ?? 'line',
      isComparison: false,
      label: `${column.label}${axisSuffix(index)}`,
    })),
    ...(comparison?.series.map((sourceKey, index) => {
      const column = chartMetrics[index]!;
      return {
        sourceKey,
        column,
        colorIndex: index,
        yAxisId: comboMetrics?.[index]?.axis ?? lineMetricAxis(index),
        mark: comboMetrics?.[index]?.mark ?? 'line',
        isComparison: true,
        label: `Previous ${column.label}${axisSuffix(index)}`,
      };
    }) ?? []),
  ];
  const occupiedKeys = new Set(chartRows.flatMap((row) => Object.keys(row)));
  const series = sourceSeries.map((item, index) => {
    let key = `chart_series_${index}`;
    while (occupiedKeys.has(key)) key = `_${key}`;
    occupiedKeys.add(key);
    return { ...item, key };
  });
  chartRows = chartRows.map((row) => ({
    ...row,
    ...Object.fromEntries(series.map((item) => [item.key, row[item.sourceKey]])),
  }));
  let pieLegendKey = dimension.key;
  let pieConfig = {};
  if (definition.type === 'pie') {
    pieLegendKey = 'chart_slice';
    while (occupiedKeys.has(pieLegendKey)) pieLegendKey = `_${pieLegendKey}`;
    chartRows = chartRows.map((row, index) => {
      const key = `chart_slice_${index}`;
      return {
        ...row,
        [pieLegendKey]: key,
        fill: `var(--color-${key})`,
      };
    });
    pieConfig = Object.fromEntries(
      chartRows.map((row, index) => [
        `chart_slice_${index}`,
        {
          label: formatAxisValue(row[dimension.key], dimension),
          color: paletteColor(index),
        },
      ]),
    );
  }
  // Recharts colours a bar chart per series, so a single-series chart draws every bar the same.
  // 'category' hands each row its own palette slot instead, through the config so the colours stay
  // theme-aware like every other series colour.
  const barCellColors =
    definition.type === 'bar' && colorsPerCategory(definition.colorBy, series.length)
      ? chartRows.map((_, index) => `chart_bar_${index}`)
      : undefined;
  let barConfig = {};
  if (barCellColors) {
    // The row carries the colour too so the tooltip swatch matches the bar it points at.
    chartRows = chartRows.map((row, index) => ({
      ...row,
      fill: `var(--color-${barCellColors[index]})`,
    }));
    barConfig = Object.fromEntries(
      barCellColors.map((key, index) => [key, { color: paletteColor(index) }]),
    );
  }
  const config = {
    ...Object.fromEntries(
      series.map((item) => [item.key, { label: item.label, color: paletteColor(item.colorIndex) }]),
    ),
    ...pieConfig,
    ...barConfig,
  };
  // Takes the clicked row itself: Recharts indexes bars and slices after dropping empty ones, so
  // their click index does not point into chartRows. Empty (null) dimension values cannot be
  // drilled into, because an equality filter never matches them.
  const drill = onDrill
    ? (row: Record<string, unknown> | undefined) => {
        const value = drillPathSchema.element.safeParse(row?.[drillColumn.key]);
        if (value.success)
          onDrill({ value: value.data, label: formatDimensionLabel(value.data, drillColumn) });
      }
    : undefined;
  const drillClass = drill ? 'cursor-pointer' : undefined;
  const showLabels = definition.showDataLabels ?? definition.type === 'pie';
  const chartMargin = showLabels
    ? { top: definition.type === 'combo' ? 38 : 24, right: 5, bottom: 5, left: 5 }
    : undefined;
  const labels = (item: (typeof series)[number]) =>
    showLabels ? (
      <LabelList
        dataKey={item.key}
        content={({ viewBox, index, value }) => {
          const row = index === undefined ? undefined : chartRows[index];
          if (!viewBox || !row || value == null) return <></>;
          return (
            <ChartDataLabel
              box={viewBox}
              category={formatAxisValue(row[dimension.key], dimension)}
              offset={definition.type === 'combo' && item.mark === 'line' ? 24 : 7}
              value={formatValue(value, item.column)}
              color={definition.type === 'pie' ? String(row.fill) : undefined}
            />
          );
        }}
      />
    ) : null;
  const tooltip = (
    <ChartTooltip
      content={
        <ChartTooltipContent
          // Recharts hands over the raw dimension value as the label, which for dates is the stored
          // timestamp. Read it back off the row so it can be rendered in the visitor's locale.
          labelFormatter={(_, items) => {
            const row = items?.[0]?.payload as Record<string, unknown> | undefined;
            return formatDimensionLabel(row?.[dimension.key], dimension);
          }}
          valueFormatter={(value, name) =>
            formatValue(
              value,
              series.find((item) => item.key === String(name))?.column ?? metricColumns[0]!,
            )
          }
        />
      }
    />
  );
  if (definition.type === 'pie')
    return (
      <ChartContainer
        role="img"
        aria-label={`${definition.title} chart`}
        className={cn(
          'h-72 w-full md:h-full md:min-h-0',
          showLabels && chartRows.every((row) => row[series[0]!.key] != null) && 'labeled-pie',
          drillClass,
        )}
        config={config}
      >
        <PieChart>
          {tooltip}
          <Pie
            onClick={drill ? (item) => drill(item.payload) : undefined}
            data={chartRows}
            dataKey={series[0]?.key ?? ''}
            nameKey={pieLegendKey}
            fill={`var(--color-${series[0]?.key ?? ''})`}
            outerRadius={showLabels ? '62%' : '80%'}
            isAnimationActive={false}
          >
            {series[0] && labels(series[0])}
          </Pie>
          <ChartLegend content={<ChartLegendContent nameKey={pieLegendKey} />} />
        </PieChart>
      </ChartContainer>
    );
  if (definition.type === 'bar')
    return (
      <ChartContainer
        role="img"
        aria-label={`${definition.title} chart`}
        className={cn('h-72 w-full md:h-full md:min-h-0', drillClass)}
        config={config}
      >
        <BarChart data={chartRows} margin={chartMargin}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey={dimension.key}
            tickFormatter={(value) => formatAxisValue(value, dimension)}
          />
          <YAxis tickFormatter={(value) => formatAxisValue(value, metricColumns[0]!)} />
          {tooltip}
          {series.map((item) => (
            <Bar
              key={item.key}
              onClick={drill ? (item) => drill(item.payload) : undefined}
              dataKey={item.key}
              fill={`var(--color-${item.key})`}
              fillOpacity={item.isComparison ? 0.5 : 1}
              radius={6}
              isAnimationActive={false}
            >
              {labels(item)}
              {barCellColors?.map((key) => (
                <Cell key={key} fill={`var(--color-${key})`} />
              ))}
            </Bar>
          ))}
          {/* A legend naming the single metric would contradict bars that each carry their own
              colour, and the x-axis already labels them. */}
          {barCellColors ? null : <ChartLegend content={<ChartLegendContent />} />}
        </BarChart>
      </ChartContainer>
    );
  if (comboMetrics) {
    const axes = comboChartAxes(comboMetrics, chartMetrics);
    // Bars render first so lines stay visible on top of them.
    const ordered = [
      ...series.filter((item) => item.mark === 'bar'),
      ...series.filter((item) => item.mark === 'line'),
    ];
    return (
      <ChartContainer
        role="img"
        aria-label={`${definition.title} chart`}
        className="h-72 w-full md:h-full md:min-h-0"
        config={config}
      >
        <ComposedChart data={chartRows} margin={chartMargin}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey={dimension.key}
            tickFormatter={(value) => formatAxisValue(value, dimension)}
          />
          {axes.map(({ axis, column, label }) => (
            <YAxis
              key={axis}
              yAxisId={axis}
              orientation={axis}
              width={axes.length > 1 ? 76 : undefined}
              tickFormatter={(value) => formatAxisValue(value, column)}
            >
              {axes.length > 1 ? (
                <Label
                  value={label}
                  angle={axis === 'left' ? -90 : 90}
                  position={axis === 'left' ? 'insideLeft' : 'insideRight'}
                  className="fill-muted-foreground text-[11px]"
                  style={{ textAnchor: 'middle' }}
                />
              ) : null}
            </YAxis>
          ))}
          {tooltip}
          {ordered.map((item) =>
            item.mark === 'bar' ? (
              <Bar
                key={item.key}
                dataKey={item.key}
                yAxisId={item.yAxisId}
                fill={`var(--color-${item.key})`}
                fillOpacity={item.isComparison ? 0.5 : 1}
                radius={6}
                isAnimationActive={false}
              >
                {labels(item)}
              </Bar>
            ) : (
              <Line
                key={item.key}
                dataKey={item.key}
                yAxisId={item.yAxisId}
                stroke={`var(--color-${item.key})`}
                strokeWidth={2}
                strokeDasharray={item.isComparison ? '4 4' : undefined}
                dot={false}
                isAnimationActive={false}
              >
                {labels(item)}
              </Line>
            ),
          )}
          <ChartLegend content={<ChartLegendContent />} />
        </ComposedChart>
      </ChartContainer>
    );
  }
  const axes = lineChartAxes(chartMetrics);
  return (
    <ChartContainer
      role="img"
      aria-label={`${definition.title} chart`}
      className={cn('h-72 w-full md:h-full md:min-h-0', drillClass)}
      config={config}
    >
      <LineChart
        margin={chartMargin}
        data={chartRows}
        // No active index means the click was outside the plot, for example on the legend.
        onClick={
          drill
            ? (state) =>
                state.activeIndex == null ? undefined : drill(chartRows[Number(state.activeIndex)])
            : undefined
        }
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey={dimension.key}
          tickFormatter={(value) => formatAxisValue(value, dimension)}
        />
        {axes.map(({ metric, yAxisId, orientation }) => (
          <YAxis
            key={metric.key}
            yAxisId={yAxisId}
            orientation={orientation}
            width={axes.length > 1 ? 76 : undefined}
            tickFormatter={(value) => formatAxisValue(value, metric)}
          >
            {/* Two scales are unreadable without saying which metric each one belongs to. A single
                axis needs no caption because the legend already names the metric. */}
            {axes.length > 1 ? (
              <Label
                value={metric.label}
                angle={orientation === 'left' ? -90 : 90}
                position={orientation === 'left' ? 'insideLeft' : 'insideRight'}
                className="fill-muted-foreground text-[11px]"
                style={{ textAnchor: 'middle' }}
              />
            ) : null}
          </YAxis>
        ))}
        {tooltip}
        {series.map((item) => (
          <Line
            key={item.key}
            dataKey={item.key}
            yAxisId={item.yAxisId}
            stroke={`var(--color-${item.key})`}
            strokeDasharray={item.isComparison ? '4 4' : undefined}
            dot={false}
            isAnimationActive={false}
          >
            {labels(item)}
          </Line>
        ))}
        <ChartLegend content={<ChartLegendContent />} />
      </LineChart>
    </ChartContainer>
  );
}

// Text sizes a table can use. '2xs' is the compact report size between xs and the 10px axis labels.
const tableTextClasses = { '2xs': 'text-[11px]', xs: 'text-xs', sm: 'text-sm' } as const;

function conditionalFormatClass(value: unknown, column: QueryResultColumn) {
  if (column.kind !== 'metric') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  const rule = column.conditionalFormat?.find((candidate) => {
    if (candidate.comparator === 'between')
      return number >= candidate.min && number <= candidate.max;
    if (candidate.comparator === 'gt') return number > candidate.value;
    if (candidate.comparator === 'gte') return number >= candidate.value;
    if (candidate.comparator === 'lt') return number < candidate.value;
    return number <= candidate.value;
  });
  if (!rule) return undefined;
  return {
    positive: 'bg-emerald-500/20',
    warning: 'bg-amber-500/25',
    negative: 'bg-red-500/20',
    neutral: 'bg-muted',
  }[rule.color];
}

// Same hues as threshold rules. Heatmaps stop at 45% so cell text keeps its contrast in both themes.
function colorScaleTint(
  color: NonNullable<QueryResultColumn['colorScale']>['color'],
  percent: number,
) {
  const hue = {
    positive: 'var(--color-emerald-500)',
    warning: 'var(--color-amber-500)',
    negative: 'var(--color-red-500)',
    neutral: 'var(--muted-foreground)',
  }[color];
  return `color-mix(in oklab, ${hue} ${Math.round(percent)}%, transparent)`;
}

export function lineMetricAxis(index: number) {
  return `metric_${Math.min(index, 1)}`;
}

export function lineChartAxes(metrics: QueryResultColumn[]) {
  return metrics.slice(0, 2).map((metric, index) => ({
    metric,
    yAxisId: lineMetricAxis(index),
    orientation: index === 0 ? ('left' as const) : ('right' as const),
  }));
}

// One y-axis per side that carries a combo metric. Validation keeps one data type per axis, so the
// first metric on a side formats its ticks and the caption names every metric drawn against it.
export function comboChartAxes(metrics: ComboMetric[], columns: QueryResultColumn[]) {
  return (['left', 'right'] as const).flatMap((axis) => {
    const onAxis = columns.filter((_, index) => metrics[index]?.axis === axis);
    return onAxis.length
      ? [{ axis, column: onAxis[0]!, label: onAxis.map((column) => column.label).join(', ') }]
      : [];
  });
}

export function initialControlState(dashboard: DashboardDocument): ControlState {
  const dateControl = dashboardControlWidgets(dashboard).find(
    (widget) => widget.definition.type === 'dateControl',
  );
  const values = Object.fromEntries(
    dashboardControlWidgets(dashboard).flatMap((widget) =>
      widget.definition.type === 'control' && controlDefaultValues(widget)?.length
        ? [[widget.id, controlDefaultValues(widget)]]
        : [],
    ),
  );
  return {
    ...(dateControl?.definition.type === 'dateControl'
      ? { dateRange: dateControl.definition.defaultDateRange ?? dashboard.defaultDateRange }
      : {}),
    ...(Object.keys(values).length ? { values } : {}),
  };
}

export function dashboardDateControlRange(dashboard: DashboardDocument) {
  const control = dashboardControlWidgets(dashboard).find(
    (widget) => widget.definition.type === 'dateControl',
  );
  return control?.definition.type === 'dateControl'
    ? (control.definition.defaultDateRange ?? dashboard.defaultDateRange)
    : undefined;
}

// Missing metric values render as an explicit marker rather than blank or 0, so a gap in the data
// (no rows, or a KPI that cannot be computed such as division by 0) is not misread as a real value.
export function formatValue(value: unknown, column: QueryResultColumn): ReactNode {
  const label = customDateLabel(value, column);
  if (label) return label;
  const number = numericMetricValue(value, column);
  if (number === undefined) {
    if (value != null) return String(value);
    return column.kind === 'metric' ? (
      <span className="italic text-muted-foreground">null</span>
    ) : (
      ''
    );
  }
  const radix = column.radix ?? 2;
  // Currency always keeps its cents; other types drop trailing zeroes unless fixedDecimals is set.
  const digits = {
    maximumFractionDigits: radix,
    ...(column.fixedDecimals || column.dataType === 'currency'
      ? { minimumFractionDigits: radix }
      : {}),
  };
  if (column.dataType === 'duration') return formatDuration(number, digits);
  if (column.dataType === 'percent')
    return new Intl.NumberFormat(undefined, { style: 'percent', ...digits }).format(number);
  if (column.dataType === 'currency')
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: column.currency ?? 'EUR',
      ...digits,
    }).format(number);
  return new Intl.NumberFormat(undefined, digits).format(number);
}

function normalizeMetricValues(rows: Record<string, unknown>[], metrics: QueryResultColumn[]) {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => {
        const column = metrics.find((metric) => metric.key === key);
        return [key, column ? (numericMetricValue(value, column) ?? value) : value];
      }),
    ),
  );
}

// Date dimensions arrive as `YYYY-MM-DD` or as a full timestamp. Both are read as local wall clock
// so the rendered day is the bucket the query produced, not that bucket shifted by the viewer's zone.
function dimensionDate(value: unknown) {
  if (value instanceof Date) return Number.isNaN(value.valueOf()) ? undefined : value;
  if (typeof value !== 'string') return undefined;
  const parts = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?/u.exec(value);
  if (!parts) return undefined;
  const date = new Date(`${parts[1]}T${parts[2] ?? '00:00'}`);
  return Number.isNaN(date.valueOf()) ? undefined : date;
}

function customDateLabel(value: unknown, column: QueryResultColumn) {
  if (!column.dateFormat || column.dataType !== 'date') return;
  const date = dimensionDate(value);
  if (!date) return;
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  switch (column.dateFormat) {
    case 'DD.MM.YYYY':
      return `${day}.${month}.${year}`;
    case 'YYYY-MM-DD':
      return `${year}-${month}-${day}`;
    case 'MMM YYYY':
      return `${date.toLocaleString(undefined, { month: 'short' })} ${year}`;
  }
}

/**
 * Label for tooltips and other places with room for a full value. Dates get the visitor's locale
 * format instead of the stored timestamp; everything else falls back to the compact axis format.
 */
export function formatDimensionLabel(value: unknown, column: QueryResultColumn) {
  const label = customDateLabel(value, column);
  if (label) return label;
  if (column.kind === 'dimension' && column.dataType === 'date') {
    const date = dimensionDate(value);
    if (date)
      return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        // Buckets sit at midnight, so a time is only worth showing when the data carries one.
        ...(date.getHours() || date.getMinutes() ? { timeStyle: 'short' } : {}),
      }).format(date);
  }
  return formatAxisValue(value, column);
}

export function formatAxisValue(value: unknown, column: QueryResultColumn) {
  const label = customDateLabel(value, column);
  if (label) return label;
  if (column.kind === 'dimension' && column.dataType === 'date') {
    const date = dimensionDate(value);
    if (date)
      return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
  }
  const number = numericMetricValue(value, column);
  if (number === undefined) return String(value);
  if (column.dataType === 'percent')
    return new Intl.NumberFormat(undefined, {
      style: 'percent',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(number);
  if (Math.abs(number) >= 1_000 && Math.abs(number) < 1_000_000)
    return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(number / 1_000)}k`;
  return new Intl.NumberFormat(undefined, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(number);
}

function formatDuration(seconds: number, digits: Intl.NumberFormatOptions) {
  const sign = seconds < 0 ? '-' : '';
  const absolute = Math.abs(seconds);
  if (absolute < 60) return `${sign}${new Intl.NumberFormat(undefined, digits).format(absolute)}s`;
  const rounded = Math.round(absolute);
  const hours = Math.floor(rounded / 3_600);
  const minutes = Math.floor((rounded % 3_600) / 60);
  const remainingSeconds = rounded % 60;
  return `${sign}${[
    hours ? `${hours}h` : '',
    minutes ? `${minutes}m` : '',
    remainingSeconds ? `${remainingSeconds}s` : '',
  ]
    .filter(Boolean)
    .join(' ')}`;
}

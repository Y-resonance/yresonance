import type { WidgetDefinition, WidgetSort } from './schema';

type TableDefinition = Extract<WidgetDefinition, { type: 'table' }>;
type SortTarget = WidgetSort['target'];

/**
 * Whether a table can be ordered by this column. Viewers may only pick columns the editor already
 * shows. A metric under one pivot value has no single column in the query, so pivot tables only
 * sort by their row dimensions.
 */
export function isSortableColumn(definition: TableDefinition, target: SortTarget) {
  return target.kind === 'dimension'
    ? definition.dimensions.some((dimension) => dimension.fieldId === target.fieldId)
    : !definition.pivotDimension && target.index < definition.metrics.length;
}

// A stale URL can still name a column the editor removed.
export function validViewerSort(definition: WidgetDefinition, sort?: WidgetSort) {
  return definition.type === 'table' && sort && isSortableColumn(definition, sort.target)
    ? sort
    : undefined;
}

/** The table with a viewer's sort in place of the saved one. */
export function withViewerSort(definition: TableDefinition, sort: WidgetSort | undefined) {
  return sort ? { ...definition, sort: [sort] } : definition;
}

export function sameSortTarget(left: SortTarget, right: SortTarget) {
  return left.kind === 'dimension'
    ? right.kind === 'dimension' && left.fieldId === right.fieldId
    : right.kind === 'metric' && left.index === right.index;
}

function sameSort(left: WidgetSort | undefined, right: WidgetSort | undefined) {
  if (!left || !right) return left === right;
  return left.direction === right.direction && sameSortTarget(left.target, right.target);
}

/** An editor's header click: highest first, lowest first, then no sort (dimension order). */
export function nextSavedSort(
  shown: WidgetSort | undefined,
  target: SortTarget,
): WidgetSort | undefined {
  if (!shown || !sameSortTarget(shown.target, target)) return { target, direction: 'desc' };
  return shown.direction === 'desc' ? { target, direction: 'asc' } : undefined;
}

/**
 * A viewer's header click: highest first, lowest first, then back to the editor's default. Steps
 * that would leave the table as it is are skipped, so every click changes the order. Returns the
 * viewer's sort, or undefined when the table shows the editor's default.
 */
export function nextViewerSort(
  definition: TableDefinition,
  viewerSort: WidgetSort | undefined,
  target: SortTarget,
): WidgetSort | undefined {
  // A saved sort with tie-breakers orders differently from any single header, so no step equals it.
  const saved = definition.sort?.length === 1 ? definition.sort[0] : undefined;
  const shown = viewerSort ?? saved;
  const steps = [
    { target, direction: 'desc' as const },
    { target, direction: 'asc' as const },
    undefined,
  ];
  const current =
    viewerSort && sameSortTarget(viewerSort.target, target)
      ? viewerSort.direction === 'desc'
        ? 0
        : 1
      : 2;
  for (let offset = 1; offset < steps.length; offset++) {
    const step = steps[(current + offset) % steps.length];
    if (sameSort(step ?? saved, shown)) continue;
    return sameSort(step, saved) ? undefined : step;
  }
  return viewerSort;
}

// `?sort=` holds one `<widgetId>:<column>:<direction>` per sorted table, comma separated. The column
// is a dimension's field id or `metric_<n>`, counted from 1 like the result columns.
const metricColumnPattern = /^metric_([1-9]\d*)$/u;

export function parseSortSearch(value: unknown): Record<string, WidgetSort> {
  if (typeof value !== 'string') return {};
  return Object.fromEntries(
    value.split(',').flatMap((entry) => {
      const widgetEnd = entry.indexOf(':');
      const columnEnd = entry.lastIndexOf(':');
      const widgetId = entry.slice(0, widgetEnd);
      const column = entry.slice(widgetEnd + 1, columnEnd);
      const direction = entry.slice(columnEnd + 1);
      if (!widgetId || !column || columnEnd <= widgetEnd) return [];
      if (direction !== 'asc' && direction !== 'desc') return [];
      const metric = metricColumnPattern.exec(column);
      const target: SortTarget = metric
        ? { kind: 'metric', index: Number(metric[1]) - 1 }
        : { kind: 'dimension', fieldId: column };
      return [[widgetId, { target, direction }]];
    }),
  );
}

export function sortSearchValue(sorts: Record<string, WidgetSort>) {
  const entries = Object.entries(sorts).map(
    ([widgetId, sort]) => `${widgetId}:${sortColumnName(sort.target)}:${sort.direction}`,
  );
  return entries.length ? entries.join(',') : undefined;
}

/** The column as `?sort=` and analytics name it: a field id or `metric_<n>`. */
export function sortColumnName(target: SortTarget) {
  return target.kind === 'dimension' ? target.fieldId : `metric_${target.index + 1}`;
}

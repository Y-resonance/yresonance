import { describe, expect, it } from 'vitest';
import type { WidgetDefinition, WidgetSort } from './schema';
import {
  isSortableColumn,
  nextSavedSort,
  nextViewerSort,
  parseSortSearch,
  sortSearchValue,
} from './table-sort';

const metric = {
  source: { kind: 'field' as const, fieldId: 'spend', aggregation: 'sum' as const },
  dataType: 'currency' as const,
};

const table: Extract<WidgetDefinition, { type: 'table' }> = {
  type: 'table',
  title: 'Placements',
  dataSourceId: 'source',
  dateRangeFieldId: 'date',
  dimensions: [{ fieldId: 'campaign' }, { fieldId: 'placement' }],
  metrics: [metric, metric],
  resultLimit: { mode: 'pagination', amount: 20 },
};

const ctr = { kind: 'metric', index: 1 } as const;
const placement = { kind: 'dimension', fieldId: 'placement' } as const;
const desc = (target: WidgetSort['target']): WidgetSort => ({ target, direction: 'desc' });
const asc = (target: WidgetSort['target']): WidgetSort => ({ target, direction: 'asc' });

// Follows a viewer's clicks on one header and returns the sort the table shows after each.
function viewerClicks(definition: typeof table, target: WidgetSort['target'], clicks: number) {
  let viewerSort: WidgetSort | undefined;
  return Array.from({ length: clicks }, () => {
    viewerSort = nextViewerSort(definition, viewerSort, target);
    return viewerSort ?? definition.sort?.[0];
  });
}

describe('viewer header clicks', () => {
  it('sort highest first, then lowest first, then return to the editor default', () => {
    expect(viewerClicks(table, ctr, 4)).toEqual([desc(ctr), asc(ctr), undefined, desc(ctr)]);
  });

  it('skip a step that would leave the order unchanged', () => {
    const sortedByCtr = { ...table, sort: [desc(ctr)] };
    expect(viewerClicks(sortedByCtr, ctr, 3)).toEqual([asc(ctr), desc(ctr), asc(ctr)]);
    const ascendingCtr = { ...table, sort: [asc(ctr)] };
    expect(viewerClicks(ascendingCtr, ctr, 2)).toEqual([desc(ctr), asc(ctr)]);
  });

  it('never skip a step for a saved sort with tie-breakers', () => {
    const tieBroken = { ...table, sort: [desc(ctr), desc(placement)] };
    expect(viewerClicks(tieBroken, ctr, 3)).toEqual([desc(ctr), asc(ctr), desc(ctr)]);
    expect(nextViewerSort(tieBroken, asc(ctr), ctr)).toBeUndefined();
  });

  it('keep no viewer sort when a click lands on the editor default', () => {
    const sortedByCtr = { ...table, sort: [desc(ctr)] };
    expect(nextViewerSort(sortedByCtr, asc(placement), ctr)).toBeUndefined();
  });
});

describe('editor header clicks', () => {
  it('save highest first, then lowest first, then no sort', () => {
    expect(nextSavedSort(undefined, ctr)).toEqual(desc(ctr));
    expect(nextSavedSort(desc(ctr), ctr)).toEqual(asc(ctr));
    expect(nextSavedSort(asc(ctr), ctr)).toBeUndefined();
    expect(nextSavedSort(asc(ctr), placement)).toEqual(desc(placement));
  });
});

describe('sortable columns', () => {
  it('are the shown dimensions and metrics, without metrics under a pivot', () => {
    expect(isSortableColumn(table, placement)).toBe(true);
    expect(isSortableColumn(table, ctr)).toBe(true);
    expect(isSortableColumn(table, { kind: 'metric', index: 2 })).toBe(false);
    expect(isSortableColumn(table, { kind: 'dimension', fieldId: 'date' })).toBe(false);
    const pivot = { ...table, pivotDimension: { fieldId: 'date' } };
    expect(isSortableColumn(pivot, placement)).toBe(true);
    expect(isSortableColumn(pivot, ctr)).toBe(false);
    expect(isSortableColumn(pivot, { kind: 'dimension', fieldId: 'date' })).toBe(false);
  });
});

describe('sort search parameter', () => {
  it('keeps one sort per table', () => {
    const sorts = { widget_a: desc(ctr), widget_b: asc(placement) };
    const value = sortSearchValue(sorts);
    expect(value).toBe('widget_a:metric_2:desc,widget_b:placement:asc');
    expect(parseSortSearch(value)).toEqual(sorts);
    expect(sortSearchValue({})).toBeUndefined();
  });

  it('drops malformed entries instead of failing', () => {
    expect(parseSortSearch('widget_a:metric_2:up,widget_b::asc,widget_c:placement:desc')).toEqual({
      widget_c: desc(placement),
    });
    expect(parseSortSearch('nonsense')).toEqual({});
    expect(parseSortSearch(undefined)).toEqual({});
  });
});

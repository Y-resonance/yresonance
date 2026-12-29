import { RE2JS } from 're2js';
import { z } from 'zod';
import type { DashboardDocument, NamedFilter, WidgetDefinition } from './schema';
import { filterConditionValues, filterRegexPattern, type WidgetFilter } from './widget-editing';
import { formulaTypeForSemanticType } from '#/query/formula';

export type Condition = WidgetFilter['conditions'][number];
export const operators = {
  equals: 'Equals',
  literalContains: 'Contains',
  startsWith: 'Starts with',
  endsWith: 'Ends with',
  in: 'In list',
  regexContains: 'RegExp Contains',
  regexMatch: 'RegExp Match',
  greaterThan: 'Greater than',
  greaterThanOrEqual: 'Greater than or equal',
  lessThan: 'Less than',
  lessThanOrEqual: 'Less than or equal',
  between: 'Between',
  isEmpty: 'Is empty',
  contains: 'Contains (wildcards)',
  notContains: 'Does not contain (wildcards)',
  notEquals: 'Does not equal',
  notIn: 'Not in list',
  isNotEmpty: 'Is not empty',
};
export function choices(type: string): Condition['operator'][] {
  switch (formulaTypeForSemanticType(type)) {
    case 'number':
      return [
        'equals',
        'greaterThan',
        'greaterThanOrEqual',
        'lessThan',
        'lessThanOrEqual',
        'between',
        'in',
        'isEmpty',
      ];
    case 'date':
      return ['equals', 'lessThan', 'greaterThan', 'between', 'isEmpty'];
    default:
      return [
        'equals',
        'literalContains',
        'startsWith',
        'endsWith',
        'in',
        'regexContains',
        'regexMatch',
        'isEmpty',
      ];
  }
}
export function groups(filter?: WidgetFilter) {
  if (!filter) return [];
  const { conditions, connector, and = [] } = filter;
  return [{ conditions, connector }, ...and];
}
export function validNumber(value: unknown) {
  return typeof value === 'number'
    ? Number.isFinite(value)
    : /^-?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(String(value));
}

// The original editor allowed ordering and membership on every field type.
const legacyComparisons = new Set<Condition['operator']>([
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'in',
]);
const calendarDay = z.iso.date();
const legacyDate = z.union([calendarDay, z.iso.datetime({ offset: true, local: true })]);

export const missingField = 'Select a field from this datasource.';
export const missingValue = 'Enter all required values.';

export function filterError(filter: WidgetFilter, fields: { id: string; semanticType: string }[]) {
  for (const group of groups(filter)) {
    if (!group.conditions.length) return 'Add a condition.';
    for (const c of group.conditions) {
      const field = fields.find((f) => f.id === c.fieldId);
      if (!field) return missingField;
      const legacy =
        (!c.typed && legacyComparisons.has(c.operator)) ||
        ['contains', 'notContains', 'notEquals', 'notIn', 'isNotEmpty'].includes(c.operator);
      if (!legacy && !choices(field.semanticType).includes(c.operator))
        return 'Choose an operator for this field type.';
      if (c.operator === 'isEmpty' || c.operator === 'isNotEmpty') continue;
      const values = filterConditionValues(c);
      const list = c.operator === 'in' || c.operator === 'notIn';
      if (!values.length || (c.operator === 'between' && values.length < 2)) return missingValue;
      if (
        (c.operator === 'between' && values.length > 2) ||
        (!list && c.operator !== 'between' && Array.isArray(c.value)) ||
        values.some((v) => !['string', 'number', 'boolean'].includes(typeof v))
      )
        return 'Check the values for this operator.';
      const type = formulaTypeForSemanticType(field.semanticType);
      if (type === 'number' && values.some((v) => !validNumber(v))) return 'Enter a number.';
      if (type === 'date') {
        const date = c.typed || c.operator === 'between' ? calendarDay : legacyDate;
        if (values.some((v) => !date.safeParse(v).success)) return 'Enter a valid date.';
      }
      if (c.operator === 'regexContains' || c.operator === 'regexMatch') {
        const pattern = String(c.value);
        try {
          // RE2JS accepts named groups and Unicode properties unavailable in some backends.
          const parsed = RE2JS.compile(pattern, RE2JS.DISABLE_UNICODE_GROUPS);
          if (Object.keys(parsed.namedGroups()).length)
            return 'Use unnamed groups in regular expressions.';
          // A trailing \Q can quote the closing parenthesis of the full-match wrapper.
          if (c.operator === 'regexMatch')
            RE2JS.compile(filterRegexPattern(c.operator, pattern), RE2JS.DISABLE_UNICODE_GROUPS);
        } catch {
          return 'Invalid regular expression.';
        }
      }
    }
  }
}
export function filterUses(dashboard: DashboardDocument, id: string) {
  return dashboard.pages.flatMap((page) => [
    ...(page.filterIds?.includes(id) ? [page.name] : []),
    ...page.widgets.flatMap(({ definition: d, id: widgetId }) =>
      'dataSourceId' in d && d.filterIds?.includes(id)
        ? [`${page.name} / ${'title' in d ? d.title : (d.userDefinedName ?? widgetId)}`]
        : [],
    ),
  ]);
}
export function linkedFilters(dashboard: DashboardDocument, ids: string[] = [], source?: string) {
  return ids.map((id) => {
    const filter = dashboard.filterLibrary?.find((f) => f.id === id);
    if (!filter || (source && filter.dataSourceId !== source))
      throw new Error('Unknown or incompatible filter.');
    return filter;
  });
}
export function scopedDefinition(
  dashboard: DashboardDocument,
  definition: WidgetDefinition,
  widgetId?: string,
  pageId?: string,
): WidgetDefinition {
  if (!('dataSourceId' in definition)) return definition;

  const page = dashboard.pages.find((p) =>
    widgetId ? p.widgets.some((w) => w.id === widgetId) : p.id === pageId,
  );
  const linked: NamedFilter[] = [
    ...linkedFilters(dashboard, page?.filterIds).filter(
      (f) => f.dataSourceId === definition.dataSourceId,
    ),
    ...linkedFilters(dashboard, definition.filterIds, definition.dataSourceId),
  ];
  if (!linked.length) return definition;
  const [first, ...and] = [...linked.flatMap(groups), ...groups(definition.filter)];
  return { ...definition, filter: { ...first!, and } };
}

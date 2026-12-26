import { validPageOrder } from './dashboard-pages';
import { stableStringify } from './hash';
import { requiredCanvasRows } from './layout';
import type { DashboardDocument, DashboardPage, DashboardWidget } from './schema';

/**
 * What one save changed in a dashboard document, entity by entity, so the change can be undone
 * or redone later on top of other people's edits. Only fields that actually changed are compared
 * when reverting, so a colleague moving a widget does not block undoing your edit of its settings.
 */

/** A widget and where it sits. `index` is its paint order and only places a widget that returns. */
export interface WidgetEntry {
  pageId: string;
  index: number;
  widget: DashboardWidget;
}

/** A page without its widgets. `index` only places a page that returns. */
export interface PageEntry {
  parentId?: string;
  filterIds?: string[];
  index: number;
  name: string;
  hidden: boolean;
  canvasRows: number;
  widgetOrder: string[];
}

export interface SettingsEntry {
  filterLibrary?: DashboardDocument['filterLibrary'];
  name: string;
  timezone: string;
  defaultDateRange: DashboardDocument['defaultDateRange'];
  theme: DashboardDocument['theme'] | null;
  pageOrder: string[];
}

export type DocumentChange =
  | { kind: 'settings'; before: SettingsEntry; after: SettingsEntry }
  | { kind: 'page'; id: string; before: PageEntry | null; after: PageEntry | null }
  | { kind: 'widget'; id: string; before: WidgetEntry | null; after: WidgetEntry | null };

export type RevertResult =
  | { ok: true; document: DashboardDocument }
  | { ok: false; widget?: DashboardWidget; pageId?: string };

const widgetFields = ['pageId', 'layout', 'definition'] as const;
const pageFields = ['parentId', 'name', 'filterIds', 'hidden'] as const;
const settingsFields = ['name', 'timezone', 'defaultDateRange', 'theme', 'filterLibrary'] as const;

// Documents built in code can carry `undefined` keys that stored JSON never has.
function same(left: unknown, right: unknown) {
  const canonical = (value: unknown) => stableStringify(JSON.parse(JSON.stringify(value ?? null)));
  return canonical(left) === canonical(right);
}

// Order of the ids both lists contain. Additions and removals alone never count as a reorder.
function sameRelativeOrder(left: string[], right: string[]) {
  const common = new Set(left.filter((id) => right.includes(id)));
  return same(
    left.filter((id) => common.has(id)),
    right.filter((id) => common.has(id)),
  );
}

function widgetEntries(document: DashboardDocument) {
  return new Map(
    document.pages.flatMap((page) =>
      page.widgets.map((widget, index) => [widget.id, { pageId: page.id, index, widget }] as const),
    ),
  );
}

function pageEntry(page: DashboardPage, index: number): PageEntry {
  return {
    index,
    parentId: page.parentId,
    name: page.name,
    filterIds: page.filterIds,
    hidden: page.hidden,
    canvasRows: page.canvasRows,
    widgetOrder: page.widgets.map((widget) => widget.id),
  };
}

function settingsEntry(document: DashboardDocument): SettingsEntry {
  return {
    name: document.name,
    filterLibrary: document.filterLibrary,
    timezone: document.timezone,
    defaultDateRange: document.defaultDateRange,
    theme: document.theme ?? null,
    pageOrder: document.pages.map((page) => page.id),
  };
}

const widgetField = (entry: WidgetEntry, field: (typeof widgetFields)[number]) =>
  field === 'pageId' ? entry.pageId : entry.widget[field];

function widgetChanged(before: WidgetEntry, after: WidgetEntry) {
  return widgetFields.some((field) => !same(widgetField(before, field), widgetField(after, field)));
}

function pageChanged(before: PageEntry, after: PageEntry) {
  return (
    pageFields.some((field) => !same(before[field], after[field])) ||
    before.canvasRows !== after.canvasRows ||
    !sameRelativeOrder(before.widgetOrder, after.widgetOrder)
  );
}

function settingsChanged(before: SettingsEntry, after: SettingsEntry) {
  return (
    settingsFields.some((field) => !same(before[field], after[field])) ||
    !sameRelativeOrder(before.pageOrder, after.pageOrder)
  );
}

/** Lists what changed between two versions of one dashboard. */
export function documentChanges(
  previous: DashboardDocument,
  next: DashboardDocument,
): DocumentChange[] {
  const changes: DocumentChange[] = [];
  const settings = { before: settingsEntry(previous), after: settingsEntry(next) };
  if (settingsChanged(settings.before, settings.after))
    changes.push({ kind: 'settings', ...settings });

  const pagesBefore = new Map(
    previous.pages.map((page, index) => [page.id, pageEntry(page, index)]),
  );
  const pagesAfter = new Map(next.pages.map((page, index) => [page.id, pageEntry(page, index)]));
  for (const id of new Set([...pagesBefore.keys(), ...pagesAfter.keys()])) {
    const before = pagesBefore.get(id) ?? null;
    const after = pagesAfter.get(id) ?? null;
    if (!before || !after || pageChanged(before, after))
      changes.push({ kind: 'page', id, before, after });
  }

  const widgetsBefore = widgetEntries(previous);
  const widgetsAfter = widgetEntries(next);
  for (const id of new Set([...widgetsBefore.keys(), ...widgetsAfter.keys()])) {
    const before = widgetsBefore.get(id) ?? null;
    const after = widgetsAfter.get(id) ?? null;
    if (!before || !after || widgetChanged(before, after))
      changes.push({ kind: 'widget', id, before, after });
  }
  return changes;
}

/**
 * Widgets whose settings a save changes or which it deletes. Another editor's lock on one of them
 * refuses the save; moving a locked widget is allowed.
 */
export function guardedWidgetIds(changes: DocumentChange[]) {
  return changes.flatMap((change) =>
    change.kind === 'widget' &&
    change.before &&
    (!change.after || !same(change.before.widget.definition, change.after.widget.definition))
      ? [change.id]
      : [],
  );
}

/** Widgets a save creates or whose settings it changes: what an agent's edit briefly claims. */
export function editedWidgetIds(changes: DocumentChange[]) {
  return changes.flatMap((change) =>
    change.kind === 'widget' &&
    change.after &&
    (!change.before || !same(change.before.widget.definition, change.after.widget.definition))
      ? [change.id]
      : [],
  );
}

/** The same changes the other way round: what undoing them does. */
export function invertChanges(changes: DocumentChange[]) {
  return changes.map(
    (change) => ({ ...change, before: change.after, after: change.before }) as DocumentChange,
  );
}

/**
 * Saves that only change one widget's settings, such as style presses and text autosaves, share a
 * key so a burst of them merges into one undo step.
 */
export function burstKey(changes: DocumentChange[]) {
  const [change, ...rest] = changes;
  if (rest.length || change?.kind !== 'widget' || !change.before || !change.after) return undefined;
  const { before, after } = change;
  return before.pageId === after.pageId && same(before.widget.layout, after.widget.layout)
    ? `widget:${change.id}`
    : undefined;
}

const changeKey = (change: DocumentChange) =>
  change.kind === 'settings' ? 'settings' : `${change.kind}:${change.id}`;

/**
 * Whether `later` starts exactly where `earlier` left everything both touch. Otherwise someone
 * else edited in between, and merging would make undo erase their edit.
 */
export function continuesFrom(earlier: DocumentChange[], later: DocumentChange[]) {
  const ends = new Map(earlier.map((change) => [changeKey(change), change.after]));
  // `index` only places a returning entity; others adding or removing widgets shift it.
  const content = (entry: DocumentChange['after']) =>
    entry && 'index' in entry ? { ...entry, index: 0 } : entry;
  return later.every((change) => {
    const key = changeKey(change);
    return !ends.has(key) || same(content(ends.get(key) ?? null), content(change.before));
  });
}

/** Composes two consecutive steps into one: the earliest before, the latest after. */
export function mergeChanges(earlier: DocumentChange[], later: DocumentChange[]) {
  const merged = new Map(earlier.map((change) => [changeKey(change), change]));
  for (const change of later) {
    const first = merged.get(changeKey(change));
    merged.set(
      changeKey(change),
      first ? ({ ...change, before: first.before } as DocumentChange) : change,
    );
  }
  return [...merged.values()].filter((change) => !same(change.before, change.after));
}

function reorder<T>(items: T[], idOf: (item: T) => string, order: string[]) {
  const position = new Map(order.map((id, index) => [id, index]));
  const known = items.filter((item) => position.has(idOf(item)));
  known.sort((left, right) => position.get(idOf(left))! - position.get(idOf(right))!);
  return [...known, ...items.filter((item) => !position.has(idOf(item)))];
}

/**
 * Applies a step backwards (`undo`) or forwards (`redo`) to the current document. Every changed
 * field must still hold what the step left there; otherwise someone else changed it since and the
 * whole step is refused. Canvas heights and widget paint order never refuse a step.
 */
export function revertChanges(
  document: DashboardDocument,
  changes: DocumentChange[],
  direction: 'undo' | 'redo',
): RevertResult {
  const from = <T>(change: { before: T; after: T }) =>
    direction === 'undo' ? change.after : change.before;
  const to = <T>(change: { before: T; after: T }) =>
    direction === 'undo' ? change.before : change.after;
  let settings = { ...document };
  let pages = document.pages.map((page) => ({ ...page, widgets: [...page.widgets] }));
  const findWidget = (id: string) => {
    for (const page of pages) {
      const index = page.widgets.findIndex((widget) => widget.id === id);
      if (index >= 0) return { page, index, widget: page.widgets[index] };
    }
    return undefined;
  };

  for (const change of changes) {
    if (change.kind !== 'settings') continue;
    for (const field of settingsFields) {
      if (same(from(change)[field], to(change)[field])) continue;
      if (!same(settings[field], from(change)[field])) return { ok: false };
      settings = { ...settings, [field]: to(change)[field] ?? undefined };
    }
  }

  // Returning pages go in first so their widgets have somewhere to land, and get their final
  // position once the pages this step removes are gone.
  const returning: { id: string; index: number }[] = [];
  for (const change of changes) {
    if (change.kind !== 'page' || from(change) || !to(change)) continue;
    const target = to(change)!;
    if (pages.some((page) => page.id === change.id)) return { ok: false, pageId: change.id };
    returning.push({ id: change.id, index: target.index });
    pages.splice(Math.min(target.index, pages.length), 0, {
      id: change.id,
      parentId: target.parentId,
      name: target.name,
      hidden: target.hidden,
      filterIds: target.filterIds,
      canvasRows: target.canvasRows,
      widgets: [],
    });
  }

  // Widgets that land at a saved index go in once this step's removals are done, lowest index
  // first, so placing one never shifts another.
  const landing: { page: (typeof pages)[number]; index: number; widget: DashboardWidget }[] = [];
  for (const change of changes) {
    if (change.kind !== 'widget') continue;
    const source = from(change);
    const target = to(change);
    const current = findWidget(change.id);
    if (!source) {
      const page = pages.find((item) => item.id === target!.pageId);
      if (current || !page) return { ok: false, widget: target!.widget };
      landing.push({ page, index: target!.index, widget: target!.widget });
      continue;
    }
    if (!current) return { ok: false, widget: source.widget };
    const currentEntry = { pageId: current.page.id, index: current.index, widget: current.widget };
    const fields = target
      ? widgetFields.filter(
          (field) => !same(widgetField(source, field), widgetField(target, field)),
        )
      : widgetFields;
    if (fields.some((field) => !same(widgetField(currentEntry, field), widgetField(source, field))))
      return { ok: false, widget: current.widget };
    current.page.widgets.splice(current.index, 1);
    if (!target) continue;
    const widget = {
      ...current.widget,
      ...(fields.includes('layout') ? { layout: target.widget.layout } : {}),
      ...(fields.includes('definition')
        ? {
            definition: target.widget.definition,
            definitionHash: target.widget.definitionHash,
            revision: target.widget.revision,
          }
        : {}),
    };
    if (!fields.includes('pageId')) {
      current.page.widgets.splice(current.index, 0, widget);
      continue;
    }
    const page = pages.find((item) => item.id === target.pageId);
    if (!page) return { ok: false, widget: current.widget };
    landing.push({ page, index: target.index, widget });
  }
  for (const { page, index, widget } of landing.sort((left, right) => left.index - right.index))
    page.widgets.splice(Math.min(index, page.widgets.length), 0, widget);

  for (const change of changes) {
    if (change.kind !== 'page') continue;
    const source = from(change);
    const target = to(change);
    const page = pages.find((item) => item.id === change.id);
    if (!source) continue;
    // A page goes away only once every widget on it went with this step and nobody renamed it.
    if (!target) {
      if (
        !page ||
        page.widgets.length ||
        pageFields.some((field) => !same(page[field], source[field]))
      )
        return { ok: false, pageId: change.id };
      pages = pages.filter((item) => item.id !== change.id);
      continue;
    }
    if (!page) return { ok: false, pageId: change.id };
    for (const field of pageFields)
      if (!same(source[field], target[field]) && !same(page[field], source[field]))
        return { ok: false, pageId: change.id };
    // Only fields this step changed; a colleague may have changed the others since.
    for (const field of [...pageFields, 'canvasRows'] as const)
      if (!same(source[field], target[field])) Object.assign(page, { [field]: target[field] });
    if (!sameRelativeOrder(source.widgetOrder, target.widgetOrder))
      page.widgets = reorder(page.widgets, (widget) => widget.id, target.widgetOrder);
  }

  if (!pages.length) return { ok: false };
  // All out first, then in by saved index, so placing one never shifts another.
  const returned = new Map(
    pages
      .filter((page) => returning.some((item) => item.id === page.id))
      .map((page) => [page.id, page]),
  );
  pages = pages.filter((page) => !returned.has(page.id));
  for (const { id, index } of returning.sort((left, right) => left.index - right.index))
    pages.splice(Math.min(index, pages.length), 0, returned.get(id)!);
  const settingsChange = changes.find((change) => change.kind === 'settings');
  if (
    settingsChange &&
    !sameRelativeOrder(settingsChange.before.pageOrder, settingsChange.after.pageOrder)
  ) {
    // A colleague reordered pages since: their order wins and the step is refused.
    const current = document.pages.map((page) => page.id);
    if (!sameRelativeOrder(current, from(settingsChange).pageOrder)) return { ok: false };
    pages = reorder(pages, (page) => page.id, to(settingsChange).pageOrder);
  }
  if (!validPageOrder(pages)) return { ok: false };
  return {
    ok: true,
    document: {
      ...settings,
      pages: pages.map((page) => ({
        ...page,
        canvasRows: Math.max(page.canvasRows, requiredCanvasRows(page.widgets)),
      })),
    },
  };
}

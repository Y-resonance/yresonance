import { describe, expect, it } from 'vitest';
import {
  burstKey,
  continuesFrom,
  documentChanges,
  guardedWidgetIds,
  mergeChanges,
  revertChanges,
} from './document-changes';
import type { DashboardDocument, DashboardWidget } from './schema';

function text(id: string, document: string, y = 0): DashboardWidget {
  return {
    id,
    layout: { x: 0, y, width: 4, height: 2 },
    definition: { type: 'text', content: { schemaVersion: 'markdown-v1', document } },
    definitionHash: `hash_${id}_${document}`,
  };
}

function dashboard(
  widgets: DashboardWidget[],
  extraPages: DashboardDocument['pages'] = [],
): DashboardDocument {
  return {
    id: 'dash',
    workspaceId: 'ws',
    name: 'Report',
    schemaVersion: 3,
    timezone: 'Europe/Berlin',
    defaultDateRange: { startDate: { fixed: '2030-01-01' }, endDate: { fixed: '2030-01-31' } },
    columns: 12,
    pages: [{ id: 'p1', name: 'Overview', hidden: false, canvasRows: 10, widgets }, ...extraPages],
    createdBy: 'user',
    createdAt: '2030-01-01T00:00:00.000Z',
    updatedAt: '2030-01-01T00:00:00.000Z',
  };
}

const withWidgets = (document: DashboardDocument, widgets: DashboardWidget[]) => ({
  ...document,
  pages: document.pages.map((page, index) => (index === 0 ? { ...page, widgets } : page)),
});

function undo(before: DashboardDocument, after: DashboardDocument, current = after) {
  return revertChanges(current, documentChanges(before, after), 'undo');
}

describe('undoing a step', () => {
  const a = text('a', 'A');
  const b = text('b', 'B', 4);

  it('restores an edited widget and keeps a colleague edit to another widget', () => {
    const before = dashboard([a, b]);
    const mine = withWidgets(before, [text('a', 'A edited'), b]);
    const colleague = withWidgets(mine, [text('a', 'A edited'), text('b', 'B by colleague', 4)]);
    const result = undo(before, mine, colleague);
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.document.pages[0].widgets).toEqual([
      a,
      text('b', 'B by colleague', 4),
    ]);
  });

  it('is refused when a colleague changed the same widget since', () => {
    const before = dashboard([a]);
    const mine = withWidgets(before, [text('a', 'Mine')]);
    const colleague = withWidgets(mine, [text('a', 'Theirs')]);
    expect(undo(before, mine, colleague)).toMatchObject({ ok: false, widget: { id: 'a' } });
  });

  it('undoes a settings edit even after a colleague moved that widget', () => {
    const before = dashboard([a]);
    const mine = withWidgets(before, [text('a', 'Mine')]);
    const moved = withWidgets(mine, [{ ...text('a', 'Mine'), layout: { ...a.layout, y: 6 } }]);
    const result = undo(before, mine, moved);
    expect(result.ok && result.document.pages[0].widgets[0]).toEqual({
      ...a,
      layout: { ...a.layout, y: 6 },
    });
  });

  it('puts a removed widget back at its place in the paint order, and redo removes it again', () => {
    const before = dashboard([a, b]);
    const removed = withWidgets(before, [b]);
    const changes = documentChanges(before, removed);
    const undone = revertChanges(removed, changes, 'undo');
    expect(undone.ok && undone.document.pages[0].widgets.map((widget) => widget.id)).toEqual([
      'a',
      'b',
    ]);
    const redone = undone.ok && revertChanges(undone.document, changes, 'redo');
    expect(redone && redone.ok && redone.document.pages[0].widgets).toEqual([b]);
  });

  it('puts removed widgets back in their paint order when the step also added widgets', () => {
    const c = text('c', 'C', 6);
    const before = dashboard([c, a, b]);
    const restored = withWidgets(before, [text('x', 'X'), c]);
    const result = undo(before, restored);
    expect(result.ok && result.document.pages[0].widgets.map((widget) => widget.id)).toEqual([
      'c',
      'a',
      'b',
    ]);
  });

  it('undoes a row insertion as a whole, unless a colleague moved one of its widgets', () => {
    const before = dashboard([a, b]);
    const inserted = {
      ...withWidgets(before, [a, { ...b, layout: { ...b.layout, y: 5 } }]),
    };
    inserted.pages[0].canvasRows = 11;
    const undone = undo(before, inserted);
    expect(undone.ok && undone.document.pages[0]).toMatchObject({
      canvasRows: 10,
      widgets: [a, b],
    });
    const colleague = withWidgets(inserted, [a, { ...b, layout: { ...b.layout, y: 8 } }]);
    expect(undo(before, inserted, colleague)).toMatchObject({ ok: false, widget: { id: 'b' } });
  });

  it('removes an added page only while nobody put a widget on it', () => {
    const before = dashboard([a]);
    const added = dashboard(
      [a],
      [{ id: 'p2', name: 'New', hidden: false, canvasRows: 10, widgets: [] }],
    );
    expect(undo(before, added)).toMatchObject({ ok: true, document: { pages: [{ id: 'p1' }] } });
    const filled = dashboard(
      [a],
      [{ id: 'p2', name: 'New', hidden: false, canvasRows: 10, widgets: [b] }],
    );
    expect(undo(before, added, filled)).toMatchObject({ ok: false, pageId: 'p2' });
    const renamed = dashboard(
      [a],
      [{ id: 'p2', name: 'Their name', hidden: false, canvasRows: 10, widgets: [] }],
    );
    expect(undo(before, added, renamed)).toMatchObject({ ok: false, pageId: 'p2' });
  });

  it('reverts only the page fields the step changed', () => {
    const before = dashboard([a]);
    const renamed = { ...before, pages: [{ ...before.pages[0], name: 'Mine' }] };
    const hidden = { ...renamed, pages: [{ ...renamed.pages[0], hidden: true, canvasRows: 14 }] };
    expect(undo(before, renamed, hidden)).toMatchObject({
      ok: true,
      document: { pages: [{ name: 'Overview', hidden: true, canvasRows: 14 }] },
    });
  });

  it('puts removed pages back at their place when the step also added pages', () => {
    const page = (id: string) => ({ id, name: id, hidden: false, canvasRows: 10, widgets: [] });
    const before = { ...dashboard([]), pages: [page('C'), page('A')] };
    const restored = { ...before, pages: [page('X'), page('C')] };
    const result = undo(before, restored);
    expect(result.ok && result.document.pages.map((item) => item.id)).toEqual(['C', 'A']);
    const three = { ...before, pages: [page('C'), page('A'), page('B')] };
    const several = undo(three, restored);
    expect(several.ok && several.document.pages.map((item) => item.id)).toEqual(['C', 'A', 'B']);
  });

  it('undoes a page reorder unless a colleague reordered the pages since', () => {
    const page = (id: string) => ({ id, name: id, hidden: false, canvasRows: 10, widgets: [] });
    const [pa, pb, pc, pd] = ['A', 'B', 'C', 'D'].map(page);
    const before = { ...dashboard([]), pages: [pa, pb, pc, pd] };
    const mine = { ...before, pages: [pb, pa, pc, pd] };
    const result = undo(before, mine);
    expect(result.ok && result.document.pages.map((item) => item.id)).toEqual(['A', 'B', 'C', 'D']);
    const theirs = { ...mine, pages: [pb, pa, pd, pc] };
    expect(undo(before, mine, theirs)).toMatchObject({ ok: false });
  });

  it('restores a dashboard rename and leaves a colleague theme alone', () => {
    const before = dashboard([a]);
    const renamed = { ...before, name: 'Renamed' };
    const themed = { ...renamed, theme: { brandColor: '#112233' } };
    expect(undo(before, renamed, themed)).toMatchObject({
      ok: true,
      document: { name: 'Report', theme: { brandColor: '#112233' } },
    });
  });
});

describe('lock and burst rules', () => {
  const a = text('a', 'A');

  it('guards widgets whose settings change or which are deleted, not moved ones', () => {
    const before = dashboard([a, text('b', 'B', 4), text('c', 'C', 6)]);
    const after = withWidgets(before, [
      text('a', 'A edited'),
      { ...text('c', 'C', 6), layout: { x: 4, y: 6, width: 4, height: 2 } },
    ]);
    expect(guardedWidgetIds(documentChanges(before, after)).sort()).toEqual(['a', 'b']);
  });

  it('merges settings-only saves to one widget into one step that undoes all of them', () => {
    const first = dashboard([a]);
    const second = withWidgets(first, [text('a', 'AB')]);
    const third = withWidgets(first, [text('a', 'ABC')]);
    const earlier = documentChanges(first, second);
    const later = documentChanges(second, third);
    expect(burstKey(earlier)).toBe('widget:a');
    expect(burstKey(later)).toBe('widget:a');
    expect(burstKey(documentChanges(first, withWidgets(first, [])))).toBeUndefined();
    const merged = mergeChanges(earlier, later);
    expect(revertChanges(third, merged, 'undo')).toMatchObject({
      ok: true,
      document: { pages: [{ widgets: [a] }] },
    });
    expect(mergeChanges(earlier, documentChanges(second, first))).toEqual([]);
  });

  it('does not continue a step across a colleague edit in between', () => {
    const first = dashboard([a]);
    const mine = withWidgets(first, [text('a', 'B')]);
    const theirs = withWidgets(first, [text('a', 'C')]);
    const later = withWidgets(first, [text('a', 'D')]);
    const earlier = documentChanges(first, mine);
    expect(continuesFrom(earlier, documentChanges(mine, later))).toBe(true);
    expect(continuesFrom(earlier, documentChanges(theirs, later))).toBe(false);
  });
});

it('undo restores the parent and refuses to orphan a newly added subpage', () => {
  const overview = dashboard([]);
  const july = { ...overview.pages[0], id: 'july', name: 'July', parentId: 'p1' };
  const nested = dashboard([], [july]);
  const promoted = dashboard([], [{ ...july, parentId: undefined }]);
  expect(undo(nested, promoted)).toMatchObject({ ok: true, document: nested });
  const withChild = dashboard([], [july, { ...july, id: 'child', parentId: 'july' }]);
  expect(undo(overview, nested, withChild).ok).toBe(false);
});

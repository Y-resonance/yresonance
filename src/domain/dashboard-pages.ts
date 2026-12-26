import type { DashboardDocument, DashboardPage } from './schema';

export function activeDashboardPage(dashboard: DashboardDocument, pageId?: string) {
  return dashboard.pages.find((page) => page.id === pageId) ?? dashboard.pages[0];
}

export type DashboardCanvas = DashboardDocument & Pick<DashboardPage, 'widgets' | 'canvasRows'>;

// The canvas edits one page; controls and metadata still belong to the full dashboard.
export function dashboardCanvas(dashboard: DashboardDocument, pageId: string): DashboardCanvas {
  const page = activeDashboardPage(dashboard, pageId)!;
  return { ...dashboard, widgets: page.widgets, canvasRows: page.canvasRows };
}

// Pages are stored in navigation order. Each subtree occupies one contiguous range.
export function pageRows(pages: DashboardPage[]) {
  const depths = new Map<string, number>();
  return pages.map((page) => {
    const depth = page.parentId ? (depths.get(page.parentId) ?? 0) + 1 : 0;
    depths.set(page.id, depth);
    return { page, depth };
  });
}

export function validPageOrder(pages: DashboardPage[]) {
  const branch: string[] = [];
  for (const page of pages) {
    while (branch.length && branch.at(-1) !== page.parentId) branch.pop();
    if (page.parentId && !branch.length) return false;
    branch.push(page.id);
  }
  return true;
}

export function subtree(pages: DashboardPage[], page: DashboardPage) {
  const start = pages.indexOf(page);
  const ids = new Set([page.id]);
  let end = start + 1;
  while (pages[end]?.parentId && ids.has(pages[end]!.parentId!)) {
    ids.add(pages[end]!.id);
    end++;
  }
  return pages.slice(start, end);
}

export function placePage(
  pages: DashboardPage[],
  page: DashboardPage,
  parentId?: string,
  position?: number,
) {
  const moving = pages.includes(page) ? subtree(pages, page) : [page];
  const rest = pages.filter((item) => !moving.includes(item));
  const parent = rest.find((item) => item.id === parentId);
  if (parentId && !parent) return { error: 'invalid_page_parent' } as const;
  const siblings = rest.filter((item) => item.parentId === parentId);
  if (position !== undefined && position > siblings.length)
    return { error: 'invalid_page_position' } as const;
  const next = siblings[position ?? siblings.length];
  const index = next
    ? rest.indexOf(next)
    : parent
      ? rest.indexOf(parent) + subtree(rest, parent).length
      : rest.length;
  rest.splice(index, 0, { ...page, parentId }, ...moving.slice(1));
  return { pages: rest };
}

export function publishedPages(pages: DashboardPage[]) {
  const parents = new Map<string, string | undefined>();
  return pages.flatMap((page) => {
    const parentId = page.parentId ? parents.get(page.parentId) : undefined;
    parents.set(page.id, page.hidden ? parentId : page.id);
    return page.hidden ? [] : [{ ...page, parentId }];
  });
}

export function pagePath(pages: DashboardPage[], id?: string) {
  const path: DashboardPage[] = [];
  for (const page of [...pages].reverse()) {
    if (page.id !== id) continue;
    path.unshift(page);
    id = page.parentId;
    if (!id) break;
  }
  return path;
}

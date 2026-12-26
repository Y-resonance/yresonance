import { pageRows, subtree } from '#/domain/dashboard-pages';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { actionFailed } from '#/components/action-feedback';
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import type { DashboardDocument } from '#/domain/schema';
import { useApi } from '#/api/query';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Field, FieldLabel, FieldGroup } from './ui/field';
import { Switch } from './ui/switch';
import { ArrowDown, ArrowUp, Eye, EyeOff, ListFilter, Pencil, Plus, Trash2 } from 'lucide-react';
import { DropdownMenuGroup, DropdownMenuItem } from './ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Alert, AlertDescription } from './ui/alert';

const FilterDialog = lazy(async () => ({
  default: (await import('./filter-dialog')).FilterDialog,
}));

// Page switches wait for a running builder save, as they did with the tabs. The dashboard route
// reports its saving state here because the sidebar renders outside the route.
let navigationLocked = false;
const lockListeners = new Set<() => void>();

export function setPageNavigationLocked(locked: boolean) {
  if (navigationLocked === locked) return;
  navigationLocked = locked;
  for (const listener of lockListeners) listener();
}

export function usePageNavigationLocked() {
  return useSyncExternalStore(
    (listener) => {
      lockListeners.add(listener);
      return () => lockListeners.delete(listener);
    },
    () => navigationLocked,
    () => false,
  );
}

type Page = DashboardDocument['pages'][number];

/**
 * Add, rename, hide, reorder and remove for a dashboard's pages. The sidebar
 * renders `PageActionItems` per page and one `PageEditorDialog` from the returned editor.
 */
export function usePageEditor({
  dashboard,
  pageId,
  onPageChange,
  refresh,
  dataSources,
}: {
  dashboard: DashboardDocument;
  dataSources?: { id: string; name: string }[];
  /** The page being viewed, which decides where to go after a removal. */
  pageId?: string;
  onPageChange: (id: string) => void;
  refresh?: () => Promise<unknown>;
}) {
  const callApi = useApi();
  const [dialog, setDialog] = useState<
    { kind: 'add' } | { kind: 'filters' | 'rename' | 'remove'; page: Page }
  >();
  const [parentId, setParentId] = useState('');
  const [name, setName] = useState('');
  const [hidden, setHidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function mutate(operation: () => Promise<DashboardDocument>, selectNew = false) {
    setSaving(true);
    setError(undefined);
    try {
      const updated = await operation();
      await refresh?.();
      if (selectNew) {
        // The server appends to this sibling list, even if a colleague added pages meanwhile.
        const added = updated.pages
          .filter((page) => page.parentId === (parentId || undefined))
          .at(-1);
        if (added) onPageChange(added.id);
      } else if (!updated.pages.some((item) => item.id === pageId))
        onPageChange(updated.pages[0]!.id);
      setDialog(undefined);
    } catch (caught) {
      actionFailed("Couldn't update dashboard pages.", caught);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }
  const update = (
    page: Page,
    change: { parentId?: string | null; hidden?: boolean; position?: number; name?: string },
  ) =>
    mutate(() =>
      callApi({ action: 'updatePage', dashboardId: dashboard.id, pageId: page.id, ...change }),
    );

  return {
    dashboard,
    dialog,
    name,
    hidden,
    saving,
    error,
    setName,
    setHidden,
    parentId,
    setParentId,
    startAdd: (parent?: Page) => {
      setParentId(parent?.id ?? '');
      setName('');
      setHidden(false);
      setError(undefined);
      setDialog({ kind: 'add' });
    },
    refresh,
    dataSources,
    startFilters: (page: Page) => setDialog({ kind: 'filters', page }),
    startRename: (page: Page) => {
      setParentId(page.parentId ?? '');
      setName(page.name);
      setError(undefined);
      setDialog({ kind: 'rename', page });
    },
    startRemove: (page: Page) => {
      setError(undefined);
      setDialog({ kind: 'remove', page });
    },
    keep: () => setDialog(undefined),
    close: () => {
      if (!saving) setDialog(undefined);
    },
    toggleHidden: (page: Page) => void update(page, { hidden: !page.hidden }),
    move: (page: Page, offset: -1 | 1) =>
      void update(page, {
        position:
          dashboard.pages.filter((item) => item.parentId === page.parentId).indexOf(page) + offset,
      }),
    submit: () => {
      if (saving || !name.trim() || !dialog) return;
      if (dialog.kind === 'add')
        void mutate(
          () =>
            callApi({
              action: 'addPage',
              dashboardId: dashboard.id,
              name,
              hidden,
              parentId: parentId || undefined,
            }),
          true,
        );
      else if (dialog.kind === 'rename')
        void update(dialog.page, {
          name,
          parentId: parentId === (dialog.page.parentId ?? '') ? undefined : parentId || null,
        });
    },
    remove: () => {
      if (dialog?.kind !== 'remove') return;
      const { page } = dialog;
      void mutate(() =>
        callApi({
          action: 'removePage',
          dashboardId: dashboard.id,
          pageId: page.id,
          confirm: true,
        }),
      );
    },
  };
}

type PageEditor = ReturnType<typeof usePageEditor>;

export function PageActionItems({ editor, page }: { editor: PageEditor; page: Page }) {
  const { pages } = editor.dashboard;
  const siblings = pages.filter((item) => item.parentId === page.parentId);
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem onClick={() => editor.startAdd(page)}>
        <Plus /> Add subpage
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => editor.startRename(page)}>
        <Pencil aria-hidden="true" />
        Rename page or move
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => editor.startFilters(page)}>
        <ListFilter />
        Filters
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => editor.toggleHidden(page)}>
        {page.hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        {page.hidden ? 'Publish page' : 'Hide page'}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={siblings[0]?.id === page.id}
        onClick={() => editor.move(page, -1)}
      >
        <ArrowUp aria-hidden="true" />
        Move up
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={siblings.at(-1)?.id === page.id}
        onClick={() => editor.move(page, 1)}
      >
        <ArrowDown aria-hidden="true" />
        Move down
      </DropdownMenuItem>
      <DropdownMenuItem
        variant="destructive"
        disabled={pages.length === 1}
        onClick={() => editor.startRemove(page)}
      >
        <Trash2 aria-hidden="true" />
        Remove page
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
}

export function PageEditorDialog({ editor }: { editor: PageEditor }) {
  const { dialog, saving, name } = editor;
  const pages = editor.dashboard.pages;
  const editing =
    dialog?.kind === 'rename' ? pages.find((page) => page.id === dialog.page.id) : undefined;
  const excluded = editing ? subtree(pages, editing) : [];
  const parents = pageRows(pages).filter(({ page }) => !excluded.includes(page));
  const filterPage =
    dialog?.kind === 'filters'
      ? editor.dashboard.pages.find((page) => page.id === dialog.page.id)
      : undefined;
  useEffect(() => {
    if (dialog?.kind === 'filters' && !filterPage) editor.close();
  }, [dialog, filterPage, editor.close]);
  if (dialog?.kind === 'filters')
    return !filterPage ? null : (
      <Suspense fallback={null}>
        <FilterDialog
          dashboard={editor.dashboard}
          page={filterPage}
          sources={editor.dataSources}
          close={editor.close}
          refresh={editor.refresh}
        />
      </Suspense>
    );
  return (
    <Dialog open={Boolean(dialog)} onOpenChange={(open) => (open ? undefined : editor.close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {dialog?.kind === 'remove'
              ? `Remove ${dialog.page.name}?`
              : dialog?.kind === 'add'
                ? 'Add page'
                : 'Edit page'}
          </DialogTitle>
          <DialogDescription>
            {dialog?.kind === 'remove'
              ? 'The page and its widgets will be deleted. Subpages move up one level. This cannot be undone.'
              : 'Draft pages are visible only to editors. Each subpage has its own visibility.'}
          </DialogDescription>
        </DialogHeader>
        {editor.error ? (
          <Alert variant="destructive">
            <AlertDescription>{editor.error}</AlertDescription>
          </Alert>
        ) : null}
        {dialog?.kind === 'remove' ? (
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={editor.keep}>
              Keep page
            </Button>
            <Button variant="destructive" disabled={saving} onClick={editor.remove}>
              Remove page
            </Button>
          </DialogFooter>
        ) : (
          // `contents` keeps the dialog's own spacing while Enter in the name field submits.
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              editor.submit();
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="page-name">Page name</FieldLabel>
                <Input
                  id="page-name"
                  value={name}
                  disabled={saving}
                  onChange={(event) => editor.setName(event.target.value)}
                />
              </Field>
              {parents.length > 0 && (
                <Field>
                  <FieldLabel htmlFor="page-parent">Parent page</FieldLabel>
                  <Select
                    value={editor.parentId}
                    disabled={saving}
                    onValueChange={(value) => editor.setParentId(value ?? '')}
                  >
                    <SelectTrigger id="page-parent" className="w-full">
                      <SelectValue>
                        {editor.dashboard.pages.find((page) => page.id === editor.parentId)?.name ??
                          'Top level'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">Top level</SelectItem>
                      {parents.map(({ page, depth }) => (
                        <SelectItem key={page.id} value={page.id}>
                          <span style={{ paddingLeft: depth * 14 }}>{page.name}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              {dialog?.kind === 'add' ? (
                <Field orientation="horizontal">
                  <FieldLabel htmlFor="page-hidden">Draft</FieldLabel>
                  <Switch
                    id="page-hidden"
                    checked={editor.hidden}
                    disabled={saving}
                    onCheckedChange={editor.setHidden}
                  />
                </Field>
              ) : null}
            </FieldGroup>
            <DialogFooter>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? 'Saving...' : dialog?.kind === 'add' ? 'Add page' : 'Save'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

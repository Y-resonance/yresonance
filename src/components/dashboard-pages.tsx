import { FilterDialog } from './filter-dialog';
import { ListFilter } from 'lucide-react';
import { actionFailed } from '#/components/action-feedback';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { DashboardDocument } from '#/domain/schema';
import { activeDashboardPage } from '#/domain/dashboard-pages';
import { useApi } from '#/api/query';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Field, FieldLabel, FieldGroup } from './ui/field';
import { Switch } from './ui/switch';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
} from './ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Alert, AlertDescription } from './ui/alert';

/** Records a view of the open page. Share links pass their token. */
export function useTrackPageView(dashboardId?: string, pageId?: string, shareToken?: string) {
  const callApi = useApi();
  useEffect(() => {
    if (!dashboardId || !pageId) return;
    void callApi({ action: 'trackPageView', dashboardId, pageId, shareToken }).catch(
      () => undefined,
    );
  }, [dashboardId, pageId, shareToken, callApi]);
}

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
 * Add, rename, hide, reorder and remove for a dashboard's pages. The page tabs and the sidebar
 * each render `PageActionItems` per page and one `PageEditorDialog` from the returned editor.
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
      if (selectNew) onPageChange(updated.pages.at(-1)!.id);
      else if (!updated.pages.some((item) => item.id === pageId))
        onPageChange(updated.pages[0]!.id);
      setDialog(undefined);
    } catch (caught) {
      actionFailed("Couldn't update dashboard pages.", caught);
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }
  const update = (page: Page, change: { hidden?: boolean; position?: number; name?: string }) =>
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
    startAdd: () => {
      setName('');
      setHidden(false);
      setError(undefined);
      setDialog({ kind: 'add' });
    },
    refresh,
    dataSources,
    startFilters: (page: Page) => setDialog({ kind: 'filters', page }),
    startRename: (page: Page) => {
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
      void update(page, { position: dashboard.pages.indexOf(page) + offset }),
    submit: () => {
      if (saving || !name.trim() || !dialog) return;
      if (dialog.kind === 'add')
        void mutate(
          () => callApi({ action: 'addPage', dashboardId: dashboard.id, name, hidden }),
          true,
        );
      else if (dialog.kind === 'rename') void update(dialog.page, { name });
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

/** Menu entries for one page. Tabs order pages left to right, the sidebar top to bottom. */
export function PageActionItems({
  editor,
  page,
  direction,
}: {
  editor: PageEditor;
  page: Page;
  direction: 'horizontal' | 'vertical';
}) {
  const { pages } = editor.dashboard;
  const Back = direction === 'horizontal' ? ArrowLeft : ArrowUp;
  const Forward = direction === 'horizontal' ? ArrowRight : ArrowDown;
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem onClick={() => editor.startRename(page)}>
        <Pencil aria-hidden="true" />
        Rename page
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => editor.startFilters(page)}>
        <ListFilter />
        Filters
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => editor.toggleHidden(page)}>
        {page.hidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
        {page.hidden ? 'Publish page' : 'Hide page'}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={pages[0]?.id === page.id} onClick={() => editor.move(page, -1)}>
        <Back aria-hidden="true" />
        {direction === 'horizontal' ? 'Move left' : 'Move up'}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={pages.at(-1)?.id === page.id}
        onClick={() => editor.move(page, 1)}
      >
        <Forward aria-hidden="true" />
        {direction === 'horizontal' ? 'Move right' : 'Move down'}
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
  const filterPage =
    dialog?.kind === 'filters'
      ? editor.dashboard.pages.find((page) => page.id === dialog.page.id)
      : undefined;
  useEffect(() => {
    if (dialog?.kind === 'filters' && !filterPage) editor.close();
  }, [dialog, filterPage, editor.close]);
  if (dialog?.kind === 'filters')
    return !filterPage ? null : (
      <FilterDialog
        dashboard={editor.dashboard}
        page={filterPage}
        sources={editor.dataSources}
        close={editor.close}
        refresh={editor.refresh}
      />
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
                : 'Rename page'}
          </DialogTitle>
          <DialogDescription>
            {dialog?.kind === 'remove'
              ? 'The page and all its widgets will be deleted. This cannot be undone.'
              : 'Draft pages are visible only to editors.'}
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

/** Page tabs above a dashboard. Share links use them; the workspace lists pages in the sidebar. */
export function DashboardPages({
  dashboard,
  pageId,
  onPageChange,
  canEdit = false,
  disabled = false,
  shareToken,
  refresh,
}: {
  dashboard: DashboardDocument;
  pageId?: string;
  onPageChange: (id: string) => void;
  canEdit?: boolean;
  disabled?: boolean;
  shareToken?: string;
  refresh?: () => Promise<void>;
}) {
  const page = activeDashboardPage(dashboard, pageId);
  const editor = usePageEditor({ dashboard, pageId: page?.id, onPageChange, refresh });
  const { saving } = editor;
  useTrackPageView(dashboard.id, page?.id, shareToken);

  return (
    <>
      {dashboard.pages.length > 1 || canEdit ? (
        <Tabs
          value={page?.id}
          onValueChange={(value) => onPageChange(String(value))}
          className="min-w-0 max-w-full overflow-x-auto"
        >
          <TabsList variant="line" aria-label="Dashboard pages">
            {dashboard.pages.map((item) => (
              // The actions button overlays the active tab's reserved right padding, so it reads
              // as part of that page (and its underline) without nesting a button in the tab.
              <div key={item.id} className="relative flex h-full items-center">
                <TabsTrigger
                  value={item.id}
                  disabled={disabled || saving}
                  className={canEdit && item.id === page?.id ? 'pr-7' : undefined}
                >
                  {item.name}
                  {item.hidden ? ' (draft)' : ''}
                </TabsTrigger>
                {canEdit && item.id === page?.id ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="absolute right-0.5 text-muted-foreground hover:text-foreground"
                        />
                      }
                      aria-label={`Page actions for ${item.name}`}
                      disabled={disabled || saving}
                    >
                      <Settings2 className="size-3.5" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="min-w-44">
                      <PageActionItems editor={editor} page={item} direction="horizontal" />
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
            ))}
            {canEdit ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Add page"
                disabled={disabled || saving}
                onClick={editor.startAdd}
              >
                <Plus />
              </Button>
            ) : null}
          </TabsList>
        </Tabs>
      ) : null}
      {editor.error && !editor.dialog ? (
        <Alert variant="destructive">
          <AlertDescription>{editor.error}</AlertDescription>
        </Alert>
      ) : null}
      {!page ? <p className="text-sm text-muted-foreground">No published pages.</p> : null}
      <PageEditorDialog editor={editor} />
    </>
  );
}

import { useDebouncedValue } from '#/lib/use-debounced-value';
import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useApi, useApiQuery } from '#/api/query';
import {
  choices,
  filterError,
  filterUses,
  groups,
  linkedFilters,
  operators,
  type Condition,
} from '#/domain/filters';
import type { DashboardDocument, DashboardPage, NamedFilter } from '#/domain/schema';
import { type WidgetFilter } from '#/domain/widget-editing';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect } from './ui/native-select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from './ui/dialog';
import { FieldPicker, fieldChoices } from './dashboard-builder/field-picker';
import type {
  BuilderDataSource,
  QueryDefinition,
  SourceDescription,
  SourceField,
} from './dashboard-builder/shared';

type Target = {
  dashboard: DashboardDocument;
  page: DashboardPage;
  sources?: BuilderDataSource[];
  refresh?: () => Promise<unknown>;
  widget?: { definition: QueryDefinition; save: (definition: QueryDefinition) => Promise<boolean> };
};

export function WidgetFilters(props: Target & { widget: NonNullable<Target['widget']> }) {
  const [open, setOpen] = useState(false);
  const { definition } = props.widget;
  const inherited = linkedFilters(props.dashboard, props.page.filterIds).filter(
    (f) => f.dataSourceId === definition.dataSourceId,
  );
  const linked =
    props.dashboard.filterLibrary?.filter((f) => definition.filterIds?.includes(f.id)) ?? [];
  return (
    <div className="grid gap-2 text-sm">
      <strong>Filters</strong>
      {inherited.length > 0 && (
        <div className="text-xs text-muted-foreground">
          Inherited from {props.page.name} · {inherited.map((f) => f.name).join(', ')}
        </div>
      )}
      {linked.map((f) => (
        <div key={f.id}>{f.name}</div>
      ))}
      {definition.filter && <div>Inline filter</div>}
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {linked.length || definition.filter ? 'Manage filters' : 'Add filter'}
      </Button>
      {open && <FilterDialog {...props} close={() => setOpen(false)} />}
    </div>
  );
}

type Mode = 'new' | 'edit' | 'inline' | 'promote';
export function FilterDialog({
  dashboard,
  page,
  widget,
  sources,
  close,
  refresh,
}: Target & { close: () => void }) {
  const api = useApi();
  const definition = widget?.definition;
  const sourceIds = definition
    ? [definition.dataSourceId]
    : [
        ...new Set(
          page.widgets.flatMap(({ definition: d }) =>
            'dataSourceId' in d ? [d.dataSourceId] : [],
          ),
        ),
      ];
  const [source, setSource] = useState(sourceIds[0] ?? '');
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<Mode>();
  const [name, setName] = useState('');
  const [draftId, setDraftId] = useState('');
  const [savedDraft, setSavedDraft] = useState<{ snapshot: string; revision?: string }>();
  const [editing, setEditing] = useState<NamedFilter>();
  const [rows, setRows] = useState<Condition[][]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ids = (definition ? definition.filterIds : page.filterIds) ?? [];
  const library = dashboard.filterLibrary ?? [];
  const dashboardId = dashboard.id;
  const metadata = useApiQuery<SourceDescription>(
    { action: 'describeDatasource', dashboardId, dataSourceId: source },
    { enabled: !!source && !!mode },
  );
  const fields = [...(metadata.data?.fields ?? []), ...(metadata.data?.calculatedFields ?? [])];
  const blank: Condition = { fieldId: '', operator: 'equals' };
  function start(next: Mode, saved?: NamedFilter) {
    setDraftId(saved?.id ?? crypto.randomUUID());
    setSavedDraft(undefined);
    setMode(next);
    setEditing(saved);
    setName(saved?.name ?? '');
    setError('');
    setSource(saved?.dataSourceId ?? sourceIds[0] ?? '');
    const filter = saved ?? (next === 'new' ? undefined : definition?.filter);
    setRows(
      filter
        ? groups(filter).flatMap((group) =>
            group.connector === 'and' ? group.conditions.map((c) => [c]) : [group.conditions],
          )
        : [[blank]],
    );
  }
  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await operation();
      await refresh?.();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function attach(filterIds: string[]) {
    if (!widget)
      return api({
        action: 'updatePage',
        dashboardId,
        pageId: page.id,
        baseFilterIds: ids,
        filterIds,
      });
    if (!(await widget.save({ ...widget.definition, filterIds })))
      throw new Error('Could not update widget filters.');
  }
  const group = (conditions: Condition[]) => ({ connector: 'or' as const, conditions });
  const draft: WidgetFilter =
    mode === 'promote' && definition?.filter
      ? definition.filter
      : { ...group(rows[0] ?? []), and: rows.slice(1).map(group) };
  const invalid = filterError(draft, fields);
  async function save(libraryOnly = false) {
    if (mode === 'inline' && widget) {
      if (!(await widget.save({ ...widget.definition, filter: draft })))
        throw new Error('Could not save filter.');
      return;
    }
    const id = draftId;
    const saveFilter = { ...draft, id, name, dataSourceId: source };
    const snapshot = JSON.stringify(saveFilter);
    if (savedDraft?.snapshot !== snapshot) {
      const updated = await api<DashboardDocument>({
        action: 'updateDashboard',
        dashboardId,
        saveFilter: { ...saveFilter, revision: savedDraft?.revision ?? editing?.revision },
      });
      setSavedDraft({
        snapshot,
        revision: updated.filterLibrary?.find((f) => f.id === id)?.revision,
      });
    }
    const links = ids.includes(id) ? ids : [...ids, id];
    if (mode === 'promote' && widget) {
      if (!(await widget.save({ ...widget.definition, filterIds: links, filter: undefined })))
        throw new Error('Filter saved. Could not replace inline filter.');
    } else if (mode === 'new' && !libraryOnly) await attach(links);
  }
  const uses = editing ? filterUses(dashboard, editing.id) : [];
  function item(f: NamedFilter) {
    const linked = ids.includes(f.id);
    return (
      <div className="flex items-center gap-2" key={f.id}>
        <span className="min-w-0 flex-1 truncate">{f.name}</span>
        <Button variant="ghost" size="sm" onClick={() => start('edit', f)}>
          Edit
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            run(() => attach(linked ? ids.filter((id) => id !== f.id) : [...ids, f.id]))
          }
        >
          {linked ? 'Detach' : 'Attach'}
        </Button>
      </div>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {mode === 'promote'
              ? 'Save to filter library'
              : mode === 'inline'
                ? 'Inline filter'
                : mode === 'new'
                  ? 'Create filter'
                  : mode === 'edit'
                    ? 'Edit filter'
                    : widget
                      ? 'Widget filters'
                      : `Filters · ${page.name}`}
          </DialogTitle>
        </DialogHeader>
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          {!mode ? (
            <>
              <div className="grid gap-2">
                <strong>Attached filters</strong>
                {library.filter((f) => ids.includes(f.id)).map(item)}
                {definition?.filter && (
                  <div className="flex flex-wrap items-center gap-1">
                    <Button variant="outline" onClick={() => start('inline')}>
                      Edit inline filter
                    </Button>
                    <Button variant="ghost" onClick={() => start('promote')}>
                      Save to filter library
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        run(async () => {
                          if (
                            widget &&
                            !(await widget.save({ ...widget.definition, filter: undefined }))
                          )
                            throw new Error('Could not remove filter.');
                        })
                      }
                    >
                      Remove
                    </Button>
                  </div>
                )}
                {!ids.length && !definition?.filter && (
                  <span className="text-muted-foreground">No filters attached</span>
                )}
              </div>
              {sourceIds.length ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="mr-auto">Add filter</strong>
                    {widget && !definition?.filter && (
                      <Button variant="outline" onClick={() => start('inline')}>
                        Add inline filter
                      </Button>
                    )}
                    <Button onClick={() => start('new')}>
                      <Plus />
                      Create filter
                    </Button>
                  </div>
                  <Input
                    placeholder="Search filter library"
                    aria-label="Search filter library"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {library
                    .filter(
                      (f) =>
                        !ids.includes(f.id) &&
                        sourceIds.includes(f.dataSourceId) &&
                        f.name.toLowerCase().includes(search.toLowerCase()),
                    )
                    .map(item)}
                </>
              ) : (
                <p>Add a widget with a datasource to create a filter.</p>
              )}
            </>
          ) : (
            <>
              {mode !== 'inline' && (
                <label className="grid gap-1">
                  Filter name
                  <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
                </label>
              )}
              {mode === 'new' && !savedDraft && !busy && sourceIds.length > 1 && (
                <FieldPicker
                  label="Datasource"
                  value={source}
                  fields={sourceIds.map((id) => ({
                    id,
                    label: sources?.find((s) => s.id === id)?.name ?? id,
                  }))}
                  onChange={(id) => {
                    setSource(id);
                    setRows([[blank]]);
                  }}
                />
              )}
              {editing && (
                <p className="text-muted-foreground">
                  Used by {uses.join(', ') || 'no pages or widgets'}
                </p>
              )}
              {mode !== 'promote' &&
                rows.map((row, i) => (
                  <div key={i} className="grid gap-2">
                    {i > 0 && <strong className="text-xs">AND</strong>}
                    {row.map((condition, j) => (
                      <div key={j} className="grid gap-2">
                        {j > 0 && <span className="text-xs text-muted-foreground">OR</span>}
                        <ConditionRow
                          {...{ dashboardId, source, fields, condition }}
                          change={(c) =>
                            setRows(
                              rows.map((r, k) =>
                                k === i ? r.map((cell, n) => (n === j ? c : cell)) : r,
                              ),
                            )
                          }
                          remove={
                            rows.length + row.length > 2
                              ? () =>
                                  setRows(
                                    rows
                                      .map((r, k) => (k === i ? r.filter((_, n) => n !== j) : r))
                                      .filter((r) => r.length),
                                  )
                              : undefined
                          }
                        />
                      </div>
                    ))}
                    <Button
                      className="justify-self-start"
                      variant="ghost"
                      size="xs"
                      onClick={() => setRows(rows.map((r, k) => (k === i ? [...r, blank] : r)))}
                    >
                      <Plus />
                      OR
                    </Button>
                  </div>
                ))}
              {mode !== 'promote' && (
                <Button
                  variant="outline"
                  className="justify-self-start"
                  size="sm"
                  onClick={() => setRows([...rows, [blank]])}
                >
                  <Plus />
                  AND group
                </Button>
              )}
              {metadata.isError ? (
                <p role="alert">Could not load fields.</p>
              ) : (
                invalid && metadata.data && <p className="text-muted-foreground">{invalid}</p>
              )}
              <DialogFooter>
                {editing && !uses.length && (
                  <Button
                    className="mr-auto"
                    variant="destructive"
                    onClick={() =>
                      run(() =>
                        api({ action: 'updateDashboard', dashboardId, deleteFilterId: editing.id }),
                      )
                    }
                  >
                    Delete filter
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={() => {
                    setMode(undefined);
                    setError('');
                  }}
                >
                  Back
                </Button>
                {mode === 'new' && (
                  <Button
                    variant="outline"
                    disabled={!!invalid || !name.trim()}
                    onClick={() => run(() => save(true))}
                  >
                    Save to library only
                  </Button>
                )}
                <Button
                  disabled={!!invalid || (mode !== 'inline' && !name.trim())}
                  onClick={() => run(save)}
                >
                  {mode === 'new' ? 'Save and attach' : 'Save filter'}
                </Button>
              </DialogFooter>
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}

function dateInputType(value: string) {
  return !value || /^\d{4}-\d{2}-\d{2}$/u.test(value) ? 'date' : 'text';
}

function ConditionRow({
  dashboardId,
  source,
  fields,
  condition: c,
  change,
  remove,
}: {
  dashboardId: string;
  source: string;
  fields: SourceField[];
  condition: Condition;
  change: (c: Condition) => void;
  remove?: () => void;
}) {
  const type = fields.find((f) => f.id === c.fieldId)?.semanticType ?? 'text';
  const options = choices(type);
  if (!options.includes(c.operator)) options.push(c.operator);
  const list = c.operator === 'in' || c.operator === 'notIn';
  const range = c.operator === 'between';
  const values: unknown[] = Array.isArray(c.value) ? c.value : [c.value ?? ''];
  return (
    <div className="grid min-w-0 items-end gap-2 sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)_2rem]">
      <NativeSelect
        aria-label="Include or exclude"
        value={c.exclude ? 'exclude' : 'include'}
        onChange={(e) => change({ ...c, exclude: e.target.value === 'exclude' })}
      >
        <option value="include">Include</option>
        <option value="exclude">Exclude</option>
      </NativeSelect>
      <FieldPicker
        label="Field"
        value={c.fieldId}
        fields={fieldChoices(fields)}
        onChange={(fieldId) =>
          change({ fieldId, typed: true, exclude: c.exclude, operator: 'equals' })
        }
      />
      <NativeSelect
        aria-label="Operator"
        value={c.operator}
        onChange={(e) =>
          change({ ...c, operator: e.target.value as Condition['operator'], value: undefined })
        }
      >
        {options.map((op) => (
          <option key={op} value={op}>
            {type === 'date' && op === 'greaterThan'
              ? 'After'
              : type === 'date' && op === 'lessThan'
                ? 'Before'
                : operators[op]}
          </option>
        ))}
      </NativeSelect>
      <div className="grid gap-1">
        {range
          ? ['From', 'To'].map((label, i) => (
              <label
                key={label}
                className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-1"
              >
                <span className="text-xs text-muted-foreground">{label}</span>
                <Input
                  type={type === 'date' ? dateInputType(String(values[i] ?? '')) : 'number'}
                  value={String(values[i] ?? '')}
                  onChange={(e) => {
                    const values = Array.isArray(c.value) ? [...c.value] : ['', ''];
                    values[i] = e.target.value;
                    change({ ...c, value: values });
                  }}
                />
              </label>
            ))
          : c.operator !== 'isEmpty' &&
            c.operator !== 'isNotEmpty' && (
              <>
                {(list ? values : [c.value ?? '']).map((value, index) => (
                  <div className="flex gap-1" key={index}>
                    <ValueInput
                      dashboardId={dashboardId}
                      source={source}
                      fieldId={c.fieldId}
                      date={type === 'date'}
                      regex={c.operator.startsWith('regex')}
                      value={String(value)}
                      change={(next) =>
                        change({
                          ...c,
                          value: list ? values.map((v, i) => (i === index ? next : v)) : next,
                        })
                      }
                    />
                    {list && values.length > 1 && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remove value"
                        onClick={() =>
                          change({ ...c, value: values.filter((_, i) => i !== index) })
                        }
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                ))}
                {list && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => change({ ...c, value: [...values, ''] })}
                  >
                    <Plus />
                    Add value
                  </Button>
                )}
              </>
            )}
      </div>
      {remove && (
        <Button size="icon-sm" variant="ghost" aria-label="Remove condition" onClick={remove}>
          <X />
        </Button>
      )}
    </div>
  );
}

function ValueInput({
  dashboardId,
  source,
  fieldId,
  date,
  regex,
  value,
  change,
}: {
  dashboardId: string;
  source: string;
  fieldId: string;
  date: boolean;
  regex: boolean;
  value: string;
  change: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const id = useId();
  const search = useDebouncedValue(value);
  const suggestions = useApiQuery<{ values: unknown[] }>(
    { action: 'suggestFilterValues', dashboardId, dataSourceId: source, fieldId, search },
    { enabled: focused && !!fieldId && !regex, staleTime: 60000 },
  );
  return (
    <>
      <Input
        aria-label="Value"
        type={date ? dateInputType(value) : 'text'}
        placeholder="Value"
        list={id}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <datalist id={id}>
        {suggestions.data?.values.map((v) => (
          <option key={String(v)} value={String(v)} />
        ))}
      </datalist>
    </>
  );
}

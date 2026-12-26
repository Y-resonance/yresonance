import { useDebouncedValue } from '#/lib/use-debounced-value';
import { useId, useState, type ReactNode } from 'react';
import { SuggestionInput } from './ui/suggestion-input';
import { Calendar } from './ui/calendar';
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover';
import { parseCalendarDate, formatCalendarDate } from './date-range-picker';
import { CalendarDaysIcon, Plus, X } from 'lucide-react';
import { useApi, useApiQuery } from '#/api/query';
import {
  choices,
  filterError,
  filterUses,
  groups,
  linkedFilters,
  missingField,
  missingValue,
  operators,
  type Condition,
} from '#/domain/filters';
import type { DashboardDocument, DashboardPage, NamedFilter } from '#/domain/schema';
import { filterConditionValues, type WidgetFilter } from '#/domain/widget-editing';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { SelectField } from '#/components/ui/select-field';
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

function draftCell(condition: Condition = { fieldId: '', operator: 'equals' }) {
  return { key: crypto.randomUUID(), condition };
}

function draftRow(conditions?: Condition[]) {
  return { key: crypto.randomUUID(), cells: conditions?.map(draftCell) ?? [draftCell()] };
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
  const [rows, setRows] = useState<ReturnType<typeof draftRow>[]>([]);
  const [error, setError] = useState('');
  const [reveal, setReveal] = useState(0);
  const [busy, setBusy] = useState(false);
  const ids = (definition ? definition.filterIds : page.filterIds) ?? [];
  const library = dashboard.filterLibrary ?? [];
  const dashboardId = dashboard.id;
  const metadata = useApiQuery<SourceDescription>(
    { action: 'describeDatasource', dashboardId, dataSourceId: source },
    { enabled: !!source && !!mode },
  );
  const fields = [...(metadata.data?.fields ?? []), ...(metadata.data?.calculatedFields ?? [])];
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
            group.connector === 'and'
              ? group.conditions.map((c) => draftRow([c]))
              : [draftRow(group.conditions)],
          )
        : [draftRow()],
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
  const group = (row: ReturnType<typeof draftRow> | undefined) => ({
    connector: 'or' as const,
    conditions: row?.cells.map((cell) => cell.condition) ?? [],
  });
  const draft: WidgetFilter =
    mode === 'promote' && definition?.filter
      ? definition.filter
      : { ...group(rows[0]), and: rows.slice(1).map(group) };
  const invalid = filterError(draft, fields);
  const disabled = !!invalid || (mode !== 'inline' && !name.trim());
  const inlineError = mode !== 'promote' && (invalid === missingField || invalid === missingValue);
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
                <RequiredField label="Filter name" missing={!name.trim()} reveal={reveal}>
                  {(props) => (
                    <label className="grid gap-1">
                      Filter name
                      <Input
                        {...props}
                        autoFocus
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                  )}
                </RequiredField>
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
                    setRows([draftRow()]);
                  }}
                />
              )}
              {editing && (
                <p className="text-muted-foreground">
                  Used by {uses.join(', ') || 'no pages or widgets'}
                </p>
              )}
              {mode !== 'promote' &&
                rows.map((row, i) => {
                  function update(cells: typeof row.cells) {
                    setRows(
                      rows
                        .map((r) => (r === row ? { ...row, cells } : r))
                        .filter((r) => r.cells.length),
                    );
                  }
                  return (
                    <div key={row.key} className="grid gap-2">
                      {i > 0 && <strong className="text-xs">AND</strong>}
                      {row.cells.map(({ key, condition }, j) => (
                        <div key={key} className="grid gap-2">
                          {j > 0 && <span className="text-xs text-muted-foreground">OR</span>}
                          <ConditionRow
                            {...{ dashboardId, source, fields, condition, reveal }}
                            fieldsLoaded={!!metadata.data}
                            change={(next) =>
                              update(
                                row.cells.map((cell) =>
                                  cell.key === key ? { ...cell, condition: next } : cell,
                                ),
                              )
                            }
                            remove={
                              rows.length + row.cells.length > 2
                                ? () => update(row.cells.filter((cell) => cell.key !== key))
                                : undefined
                            }
                          />
                        </div>
                      ))}
                      <Button
                        className="justify-self-start"
                        variant="ghost"
                        size="xs"
                        onClick={() => update([...row.cells, draftCell()])}
                      >
                        <Plus />
                        OR
                      </Button>
                    </div>
                  );
                })}
              {mode !== 'promote' && (
                <Button
                  variant="outline"
                  className="justify-self-start"
                  size="sm"
                  onClick={() => setRows([...rows, draftRow()])}
                >
                  <Plus />
                  AND group
                </Button>
              )}
              {metadata.isError ? (
                <p role="alert">Could not load fields.</p>
              ) : (
                invalid &&
                !inlineError &&
                metadata.data && <p className="text-muted-foreground">{invalid}</p>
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
                <div
                  className="flex flex-col-reverse gap-2 sm:flex-row"
                  onPointerEnter={() => {
                    if (disabled) setReveal((count) => count + 1);
                  }}
                >
                  {mode === 'new' && (
                    <Button
                      variant="outline"
                      disabled={disabled}
                      onClick={() => run(() => save(true))}
                    >
                      Save to library only
                    </Button>
                  )}
                  <Button disabled={disabled} onClick={() => run(save)}>
                    {mode === 'new' ? 'Save and attach' : 'Save filter'}
                  </Button>
                </div>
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

function RequiredField({
  list = false,
  label,
  missing,
  reveal,
  children,
}: {
  list?: boolean;
  label: string;
  missing: boolean;
  reveal: number;
  children: (props: { 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  // A save hover only reveals fields that already existed at the time.
  const [initialReveal] = useState(reveal);
  const show = missing && (touched || reveal !== initialReveal);
  return (
    <div
      className="grid min-w-0 flex-1 gap-1"
      onBlur={({ currentTarget, relatedTarget, target }) => {
        if (currentTarget.contains(relatedTarget) && !(list && target instanceof HTMLInputElement))
          return;
        // Focus can move into a picker rendered through a portal.
        const popup = currentTarget
          .querySelector('[aria-expanded="true"]')
          ?.getAttribute('aria-controls');
        if (popup && document.getElementById(popup)?.contains(relatedTarget)) return;
        setTouched(true);
      }}
    >
      {children({ 'aria-invalid': show, 'aria-describedby': show ? id : undefined })}
      {show && (
        <span id={id} className="text-xs text-destructive">
          {label} is required
        </span>
      )}
    </div>
  );
}

function DateButton({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = /^\d{4}-\d{2}-\d{2}$/u.test(value) ? parseCalendarDate(value) : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            aria-label={`Choose date for ${label}`}
          />
        }
      >
        <CalendarDaysIcon />
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0">
        <Calendar
          mode="single"
          required
          defaultMonth={selected}
          selected={selected}
          onSelect={(day) => {
            change(formatCalendarDate(day));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function ConditionRow({
  dashboardId,
  source,
  fields,
  fieldsLoaded,
  condition: c,
  reveal,
  change,
  remove,
}: {
  dashboardId: string;
  source: string;
  fields: SourceField[];
  fieldsLoaded: boolean;
  condition: Condition;
  reveal: number;
  change: (c: Condition) => void;
  remove?: () => void;
}) {
  const type = fields.find((f) => f.id === c.fieldId)?.semanticType ?? 'text';
  const options = choices(type);
  if (!options.includes(c.operator)) options.push(c.operator);
  const list = c.operator === 'in' || c.operator === 'notIn';
  const range = c.operator === 'between';
  const values: unknown[] = Array.isArray(c.value)
    ? c.value.length
      ? c.value
      : ['']
    : [c.value ?? ''];
  return (
    <div className="grid min-w-0 items-start gap-2 sm:pt-7 sm:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)_2rem]">
      <SelectField
        aria-label="Include or exclude"
        value={c.exclude ? 'exclude' : 'include'}
        onValueChange={(selected) => change({ ...c, exclude: selected === 'exclude' })}
        items={[
          { value: 'include', label: 'Include' },
          { value: 'exclude', label: 'Exclude' },
        ]}
      />
      <div className="sm:-mt-7">
        <RequiredField
          label="Field"
          missing={!c.fieldId || (fieldsLoaded && !fields.some((f) => f.id === c.fieldId))}
          reveal={reveal}
        >
          {(props) => (
            <FieldPicker
              {...props}
              label="Field"
              value={c.fieldId}
              fields={fieldChoices(fields)}
              onChange={(fieldId) =>
                change({ fieldId, typed: true, exclude: c.exclude, operator: 'equals' })
              }
            />
          )}
        </RequiredField>
      </div>
      <SelectField
        aria-label="Operator"
        value={c.operator}
        onValueChange={(selected) => change({ ...c, operator: selected, value: undefined })}
        items={options.map((op) => ({
          value: op,
          label:
            type === 'date' && op === 'greaterThan'
              ? 'After'
              : type === 'date' && op === 'lessThan'
                ? 'Before'
                : operators[op],
        }))}
      />
      <div key={JSON.stringify([c.fieldId, c.operator])} className="grid gap-1">
        {range
          ? ['From', 'To'].map((label, i) => {
              const value = String(values[i] ?? '');
              function update(next: string) {
                const updated = Array.isArray(c.value) ? [...c.value] : ['', ''];
                updated[i] = next;
                change({ ...c, value: updated });
              }
              return (
                <RequiredField key={label} label={label} missing={!value.trim()} reveal={reveal}>
                  {(props) => (
                    <div className="flex items-center gap-1">
                      <span className="w-9 shrink-0 text-xs text-muted-foreground">{label}</span>
                      <Input
                        {...props}
                        aria-label={label}
                        type={type === 'date' ? 'text' : 'number'}
                        value={value}
                        onChange={(e) => update(e.target.value)}
                      />
                      {type === 'date' && (
                        <DateButton label={label} value={value} change={update} />
                      )}
                    </div>
                  )}
                </RequiredField>
              );
            })
          : c.operator !== 'isEmpty' &&
            c.operator !== 'isNotEmpty' && (
              <>
                <RequiredField
                  list={list}
                  label={list && values.length > 1 ? 'At least one value' : 'Value'}
                  missing={!filterConditionValues(c).length}
                  reveal={reveal}
                >
                  {(props) =>
                    (list ? values : [c.value ?? '']).map((value, index) => (
                      <div className="flex min-w-0 gap-1" key={index}>
                        <ValueInput
                          {...props}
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
                    ))
                  }
                </RequiredField>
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
  ...validation
}: {
  dashboardId: string;
  source: string;
  fieldId: string;
  date: boolean;
  regex: boolean;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
  value: string;
  change: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);

  const search = useDebouncedValue(value);
  const suggestions = useApiQuery<{ values: unknown[] }>(
    { action: 'suggestFilterValues', dashboardId, dataSourceId: source, fieldId, search },
    { enabled: focused && !!fieldId && !regex, staleTime: 60000 },
  );
  return (
    <>
      <SuggestionInput
        {...validation}
        aria-label="Value"
        placeholder="Value"
        items={suggestions.data?.values.map(String) ?? []}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={change}
      />
      {date && <DateButton label="Value" value={value} change={change} />}
    </>
  );
}

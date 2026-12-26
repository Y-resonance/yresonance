import { MetricInputs } from './catalogue-editor';
import type { Definitions } from '#/domain/metric-catalogue';
import { actionFailed } from '#/components/action-feedback';
import { createColumnHelper, useTable } from '@tanstack/react-table';
import { useCallback, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useApi } from '#/api/query';
import { CalculatedFieldDialog } from '#/components/calculated-field-dialog';
import {
  DataTable,
  DataTableSearch,
  dataTableFeatures,
  type DataTableFeatures,
} from '#/components/data-table';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '#/components/ui/field';
import { Input } from '#/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import {
  datasourceFieldOriginLabels,
  datasourceFieldRows,
  semanticTypeLabel,
  type DatasourceDescription,
  type DatasourceFieldRow,
} from '#/domain/datasource-fields';
import {
  aggregationSchema,
  currencySchema,
  fieldRoleSchema,
  semanticTypeSchema,
  type Aggregation,
  type Currency,
  type FieldRole,
  type SemanticType,
} from '#/domain/schema';

// Field list and editors shared by the datasource page and the dashboard builder's
// "Edit fields" dialog, so both places edit fields the same way.

// Emerald dimensions and blue metrics match the builder's field colour coding.
const roleBadgeStyles: Record<FieldRole, string> = {
  dimension: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  metric: 'border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300',
};

const helper = createColumnHelper<DataTableFeatures, DatasourceFieldRow>();

function fieldColumns(onEdit?: (row: DatasourceFieldRow) => void) {
  return helper.columns([
    helper.accessor('canonicalName', {
      header: 'Column',
      cell: (context) => <span className="font-mono text-xs">{context.getValue()}</span>,
    }),
    helper.accessor('label', {
      header: 'Label',
      cell: (context) => <span className="font-medium">{context.getValue()}</span>,
    }),
    helper.accessor((row) => datasourceFieldOriginLabels[row.origin], {
      id: 'origin',
      header: 'Source',
      cell: (context) => <Badge variant="outline">{context.getValue()}</Badge>,
    }),
    helper.accessor('role', {
      header: 'Role',
      cell: (context) => (
        <Badge variant="outline" className={roleBadgeStyles[context.getValue()]}>
          {context.getValue()}
        </Badge>
      ),
    }),
    helper.accessor((row) => semanticTypeLabel(row.semanticType), {
      id: 'semanticType',
      header: 'Type',
    }),
    helper.accessor('description', {
      header: 'Description',
      cell: (context) => <span className="text-muted-foreground">{context.getValue() || '—'}</span>,
    }),
    helper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: (context) =>
        onEdit && context.row.original.editable ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onEdit(context.row.original)}
            aria-label={`Edit ${context.row.original.label}`}
          >
            Edit
          </Button>
        ) : null,
    }),
  ]);
}

/**
 * Searchable table of a datasource's raw fields, calculated fields and library metrics.
 * Rows only offer Edit when `onEdit` is given. `toolbar` sits left of the search, and
 * `toolbarLabel` names that row for assistive technology.
 */
export function DatasourceFieldTable({
  datasource,
  onEdit,
  toolbar,
  toolbarLabel,
  canEditMetrics = true,
}: {
  canEditMetrics?: boolean;
  datasource: DatasourceDescription;
  onEdit?: (row: DatasourceFieldRow) => void;
  toolbar?: ReactNode;
  toolbarLabel: string;
}) {
  const [search, setSearch] = useState('');
  const rows = useMemo(
    () =>
      datasourceFieldRows(datasource).map((row) =>
        row.origin === 'library' && !canEditMetrics ? { ...row, editable: false } : row,
      ),
    [datasource, canEditMetrics],
  );
  const columns = useMemo(() => fieldColumns(onEdit), [onEdit]);
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: rows,
    state: { globalFilter: search },
    onGlobalFilterChange: setSearch,
  });
  return (
    <>
      <div
        role="toolbar"
        aria-label={toolbarLabel}
        className="flex flex-wrap items-center justify-between gap-4"
      >
        {toolbar}
        <DataTableSearch
          value={search}
          onChange={setSearch}
          label="Search fields"
          placeholder="Search fields"
        />
      </div>
      <DataTable
        table={table}
        sortLabel="Sort fields by"
        emptyMessage={
          rows.length ? 'No field matches this search.' : 'This datasource has no fields.'
        }
        renderCard={(row) => (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{row.label}</p>
                <p className="font-mono text-xs break-all text-muted-foreground">
                  {row.canonicalName}
                </p>
              </div>
              <Badge variant="outline" className={roleBadgeStyles[row.role]}>
                {row.role}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {datasourceFieldOriginLabels[row.origin]} · {semanticTypeLabel(row.semanticType)}
                {row.description ? ` · ${row.description}` : ''}
              </p>
              {onEdit && row.editable ? (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Edit ${row.label}`}
                  onClick={() => onEdit(row)}
                >
                  Edit
                </Button>
              ) : null}
            </div>
          </div>
        )}
      />
    </>
  );
}

/**
 * Open state for `DatasourceFieldDialog`. The session counter remounts the dialog per
 * opening without swapping its contents while the close animation is still running.
 * `onOpenChange` only acts on its own session, so a save that finishes after its editor
 * was dismissed cannot close the editor opened after it.
 */
export function useFieldDialog() {
  const [state, setState] = useState<{
    session: number;
    open: boolean;
    field?: DatasourceFieldRow;
  }>({ session: 0, open: false });
  const edit = useCallback((field?: DatasourceFieldRow) => {
    setState((current) => ({ session: current.session + 1, open: true, field }));
  }, []);
  const { session } = state;
  const onOpenChange = useCallback(
    (open: boolean) =>
      setState((current) => (current.session === session ? { ...current, open } : current)),
    [session],
  );
  return { ...state, onOpenChange, edit };
}

/**
 * Edits one field: raw fields get the metadata form, calculated fields (and a new one,
 * without `field`) the formula editor. `dashboardId` lets dashboard editors save fields
 * of sources their dashboard uses.
 */
export function DatasourceFieldDialog({
  dialog,
  datasource,
  dashboardId,
  onSaved,
}: {
  dialog: ReturnType<typeof useFieldDialog>;
  datasource: DatasourceDescription;
  dashboardId?: string;
  onSaved: () => Promise<void>;
}) {
  if (dialog.field?.origin === 'library')
    return (
      <LocalMetricDialog
        key={dialog.session}
        field={dialog.field}
        dialog={dialog}
        dataSourceId={datasource.id}
        onSaved={onSaved}
      />
    );
  return dialog.field?.origin === 'raw' ? (
    <RawFieldDialog
      key={dialog.session}
      dataSourceId={datasource.id}
      dashboardId={dashboardId}
      field={dialog.field}
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      onSaved={onSaved}
    />
  ) : (
    <CalculatedFieldDialog
      key={dialog.session}
      datasource={datasource}
      dashboardId={dashboardId}
      field={dialog.field}
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      onSaved={onSaved}
    />
  );
}

function RawFieldDialog({
  dataSourceId,
  dashboardId,
  field,
  open,
  onOpenChange,
  onSaved,
}: {
  dataSourceId: string;
  dashboardId?: string;
  field: DatasourceFieldRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => Promise<void>;
}) {
  const callApi = useApi();
  const [label, setLabel] = useState(field.label);
  const [role, setRole] = useState<FieldRole>(field.role);
  const [semanticType, setSemanticType] = useState<SemanticType>(field.semanticType);
  const [currency, setCurrency] = useState<Currency>(field.currency ?? 'EUR');
  const [aggregation, setAggregation] = useState<Aggregation | null>(field.defaultAggregation);
  const [description, setDescription] = useState(field.description);
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError(undefined);
    try {
      await callApi({
        action: 'updateFieldMetadata',
        dataSourceId,
        dashboardId,
        columnName: field.columnName ?? field.canonicalName,
        patch: {
          label,
          role,
          semanticType,
          currency,
          defaultAggregation: aggregation,
          description: description || null,
        },
      });
      await onSaved();
      onOpenChange(false);
    } catch (caught) {
      actionFailed("Couldn't save field settings.", caught);
      setSaveError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{`Edit ${field.label}`}</DialogTitle>
          <DialogDescription>
            {`Column ${field.canonicalName} is fixed. Rename the field with its label.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="field-label">Label</FieldLabel>
              <Input
                id="field-label"
                value={label}
                required
                onChange={(event) => setLabel(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="field-role">Role</FieldLabel>
              <OptionSelect
                id="field-role"
                value={role}
                options={fieldRoleSchema.options.map((item) => ({ value: item, label: item }))}
                onChange={(next) => next && setRole(next)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="field-semantic-type">Type</FieldLabel>
              <OptionSelect
                id="field-semantic-type"
                value={semanticType}
                options={semanticTypeSchema.options.map((item) => ({
                  value: item,
                  label: semanticTypeLabel(item, 'option'),
                }))}
                onChange={(next) => next && setSemanticType(next)}
              />
            </Field>
            {semanticType === 'currency' ? (
              <Field>
                <FieldLabel htmlFor="field-currency">Currency</FieldLabel>
                <OptionSelect
                  id="field-currency"
                  value={currency}
                  options={currencySchema.options.map((item) => ({ value: item, label: item }))}
                  onChange={(next) => next && setCurrency(next)}
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="field-aggregation">Default aggregation</FieldLabel>
              <OptionSelect
                id="field-aggregation"
                value={aggregation}
                options={[
                  { value: null, label: 'None' },
                  ...aggregationSchema.options.map((item) => ({ value: item, label: item })),
                ]}
                onChange={setAggregation}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="field-description">Description</FieldLabel>
              <Input
                id="field-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
            {saveError ? <p className="text-sm text-destructive">{saveError}</p> : null}
            <div className="flex gap-2">
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Save field'}
              </Button>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
            </div>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Select over a fixed option list. A null option value stands for "no value".
function OptionSelect<Value extends string>({
  id,
  value,
  options,
  onChange,
}: {
  id: string;
  value: Value | null;
  options: ReadonlyArray<{ value: Value | null; label: string }>;
  onChange: (value: Value | null) => void;
}) {
  return (
    <Select items={options} value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value ?? ''} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function LocalMetricDialog({
  field,
  dialog,
  dataSourceId,
  onSaved,
}: {
  field: DatasourceFieldRow;
  dialog: ReturnType<typeof useFieldDialog>;
  dataSourceId: string;
  onSaved: () => Promise<void>;
}) {
  const api = useApi();
  const [metric, setMetric] = useState<Definitions['metrics'][number]>({
    name: field.label,
    canonicalName: field.canonicalName,
    description: field.description,
    expression: field.expression,
    formulaDialect: field.formulaDialect,
    semanticType:
      field.semanticType === 'currency' ||
      field.semanticType === 'ratio' ||
      field.semanticType === 'duration'
        ? field.semanticType
        : 'count',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api({
        action: 'upsertLibraryMetric',
        id: field.id,
        dataSourceId,
        ...metric,
        canonicalName: field.canonicalName,
      });
      await onSaved();
      dialog.onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogTitle>Edit {field.label}</DialogTitle>
        <DialogDescription>
          Updates every widget that uses this datasource metric.
        </DialogDescription>
        <MetricInputs metric={metric} onChange={setMetric} />
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy} onClick={() => void save()}>
          Save metric
        </Button>
      </DialogContent>
    </Dialog>
  );
}

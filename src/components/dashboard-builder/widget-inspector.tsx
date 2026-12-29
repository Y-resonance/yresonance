import { actionFailed } from '#/components/action-feedback';
import { FieldList } from './field-list';
import { useApi, useApiQuery } from '#/api/query';
import {
  type DashboardDocument,
  type DashboardWidget,
  type WidgetDefinition,
  type DateGranularity,
  type DateFormat,
  type TextStyle,
  textStyleSchema,
  valueStyleSchema,
  type BarColorBy,
} from '#/domain/schema';
import {
  type BuilderDataSource,
  type SourceDescription,
  message,
  type SourceField,
  type QuerySettingsProps,
} from './shared';
import { type LibraryMetricDraft } from '#/components/metric-formula-dialog';
import { useId, useState, useRef, useEffect, lazy, Suspense } from 'react';
import type { z } from 'zod';
import { type DatasourceFieldRow } from '#/domain/datasource-fields';
import { changeSource } from './datasource';
import { calculatedFieldRow, DatasourceDialog } from './datasource-dialog';
import { widgetLabel } from '#/domain/widget-label';
import { Button } from '#/components/ui/button';
import {
  BoldIcon,
  CaseSensitiveIcon,
  CaseUpperIcon,
  ItalicIcon,
  MinusIcon,
  SlidersHorizontalIcon,
  PlusIcon,
  StrikethroughIcon,
  TextAlignCenterIcon,
  TextAlignEndIcon,
  TextAlignStartIcon,
  Trash2Icon,
  UnderlineIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Field, FieldLabel, FieldDescription } from '#/components/ui/field';
import { Input } from '#/components/ui/input';
import { DateRangePicker } from '#/components/date-range-picker';
import { CalculatedFieldDialog } from '#/components/calculated-field-dialog';
import { textStyleClasses } from '#/domain/text-style';
import { cn } from '#/lib/utils';
import { SelectField } from '#/components/ui/select-field';
import { Separator } from '#/components/ui/separator';
import { WidgetFilters } from '../filter-dialog';
import { Switch } from '#/components/ui/switch';
import { Tooltip, TooltipTrigger, TooltipContent } from '#/components/ui/tooltip';
import {
  FieldRow,
  FieldNameInput,
  PanelSetting,
  SubSettings,
  TrailingSlots,
  showsFieldNames,
} from './field-row';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '#/components/ui/select';
import { FieldPicker, fieldChoices, axisLabel, formulaFieldId } from './field-picker';
import { MetricSettings } from './metric-settings';
import { AppearanceSettings, TableStyleSettings } from './appearance-settings';
import { resolveAppearance } from '#/domain/appearance';
import { ImageSettings } from './image-asset-picker';

// Tiptap only loads once an editor opens a text widget, never for viewers or share links.
const RichTextEditor = lazy(() => import('./rich-text-editor'));

export function WidgetSettings({
  dashboard,
  pageId,
  refresh,
  dashboardId,
  dashboardDefaultDateRange,
  theme,
  timezone,
  widget,
  dataSources,
  onClose,
  onChange,
  onRemoveEmptyRowAbove,
  onRemoveEmptyRowBelow,
}: {
  dashboardId: string;
  dashboard: DashboardDocument;
  pageId: string;
  refresh: () => Promise<void>;
  dashboardDefaultDateRange: DashboardDocument['defaultDateRange'];
  theme: DashboardDocument['theme'];
  timezone: string;
  widget: DashboardWidget;
  dataSources: BuilderDataSource[];
  onClose: () => void;
  onChange: (
    definition: WidgetDefinition,
    libraryMetric?: LibraryMetricDraft,
    trigger?: 'autosave' | 'blur',
  ) => Promise<boolean>;
  onRemoveEmptyRowAbove?: () => void;
  onRemoveEmptyRowBelow?: () => void;
}) {
  const callApi = useApi();
  const [definition, setDefinition] = useState(widget.definition);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [fieldEditor, setFieldEditor] = useState<
    { field?: DatasourceFieldRow } | { select: SelectDimension }
  >();
  const [settingsError, setSettingsError] = useState<string>();
  const [blockedByFilters, setBlockedByFilters] = useState(false);
  const links = 'dataSourceId' in definition ? definition.filterIds : undefined;
  useEffect(() => {
    if (!links?.length) setBlockedByFilters(false);
  }, [links?.length]);
  const sourceRequestRef = useRef(0);
  const definitionRef = useRef(widget.definition);
  const sourceId = 'dataSourceId' in definition ? definition.dataSourceId : undefined;
  useEffect(() => {
    definitionRef.current = widget.definition;
    setDefinition(widget.definition);
  }, [widget.definition]);
  useEffect(() => {
    sourceRequestRef.current += 1;
    setSettingsError(undefined);
    setBlockedByFilters(false);
  }, [widget.id]);
  const sourceQuery = useApiQuery<SourceDescription>(
    { action: 'describeDatasource', dataSourceId: sourceId ?? '', dashboardId },
    { enabled: Boolean(sourceId) },
  );
  const source = sourceQuery.data;
  async function commit(next: WidgetDefinition) {
    if (next.type === 'table' && next.sort?.length) {
      const fields = new Set(next.dimensions.map((dimension) => dimension.fieldId));
      if (next.pivotDimension) fields.add(next.pivotDimension.fieldId);
      const sort = next.sort.filter(
        ({ target }) => target.kind === 'metric' || fields.has(target.fieldId),
      );
      next = { ...next, sort };
    }
    definitionRef.current = next;
    setDefinition(next);
    await onChange(next);
  }

  function commitMetric(next: WidgetDefinition, libraryMetric?: LibraryMetricDraft) {
    definitionRef.current = next;
    setDefinition(next);
    return onChange(next, libraryMetric);
  }

  function setLocalDefinition(next: WidgetDefinition) {
    definitionRef.current = next;
    setDefinition(next);
  }

  async function selectSource(dataSourceId: string) {
    const currentDefinition = definitionRef.current;
    if (!('dataSourceId' in currentDefinition)) return;
    if (dataSourceId !== currentDefinition.dataSourceId && currentDefinition.filterIds?.length) {
      setSettingsError(undefined);
      setBlockedByFilters(true);
      return;
    }
    setBlockedByFilters(false);
    const request = ++sourceRequestRef.current;
    setSettingsError(undefined);
    try {
      const next = await changeSource(
        callApi,
        currentDefinition,
        dataSourceId,
        dashboardId,
        () => definitionRef.current,
      );
      if (request === sourceRequestRef.current) await commit(next);
    } catch (caught) {
      if (request === sourceRequestRef.current) {
        actionFailed("Couldn't change datasource.", caught);
        setSettingsError(message(caught));
      }
    }
  }

  const error =
    blockedByFilters && links?.length
      ? `Detach these widget filters before changing datasource: ${dashboard.filterLibrary
          ?.filter((f) => links.includes(f.id))
          .map((f) => f.name)
          .join(', ')}.`
      : (settingsError ?? sourceQuery.error?.message);
  const fields = [...(source?.fields ?? []), ...(source?.calculatedFields ?? [])];

  /** Opens the formula editor on an existing calculated field the widget already references. */
  function editCalculatedField(fieldId: string) {
    const calculated = source?.calculatedFields.find((item) => item.id === fieldId);
    if (!calculated) return;
    setFieldEditor({ field: calculatedFieldRow(calculated) });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-medium">{widgetLabel(widget)}</h2>
          <p className="text-xs text-muted-foreground">{definition.type}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close widget settings" onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {onRemoveEmptyRowAbove ? (
          <Button variant="outline" size="sm" onClick={onRemoveEmptyRowAbove}>
            <MinusIcon data-icon="inline-start" />
            Remove empty row above
          </Button>
        ) : null}
        {onRemoveEmptyRowBelow ? (
          <Button variant="outline" size="sm" onClick={onRemoveEmptyRowBelow}>
            <MinusIcon data-icon="inline-start" />
            Remove empty row below
          </Button>
        ) : null}
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {'title' in definition && definition.type !== 'image' ? (
        <>
          <Field>
            <FieldLabel htmlFor={`title-${widget.id}`}>Title</FieldLabel>
            <TitleInput
              id={`title-${widget.id}`}
              title={definition.title}
              onCommit={(title) => void commit({ ...definition, title })}
            />
          </Field>
          <TextStyleSettings
            label="Title style"
            fields={titleStyleFields}
            schema={textStyleSchema}
            value={definition.titleStyle}
            onChange={(titleStyle) => void commit({ ...definition, titleStyle })}
          />
        </>
      ) : null}
      {definition.type === 'text' ? (
        <Field>
          <FieldLabel>Text</FieldLabel>
          <Suspense fallback={<div className="min-h-34 rounded-lg border border-input" />}>
            <RichTextEditor
              key={widget.id}
              dashboardId={dashboardId}
              widgetId={widget.id}
              label="Text"
              value={definition.content.document}
              onCommit={(document, trigger) => {
                const next = { ...definition, content: { ...definition.content, document } };
                setLocalDefinition(next);
                return onChange(next, undefined, trigger ?? 'blur');
              }}
            />
          </Suspense>
        </Field>
      ) : null}
      {definition.type === 'image' ? (
        <ImageSettings
          key={widget.id}
          widgetId={widget.id}
          dashboardId={dashboardId}
          definition={definition}
          commit={commit}
        />
      ) : null}
      {definition.type === 'dateControl' ? (
        <Field>
          <FieldLabel>Default range</FieldLabel>
          <DateRangePicker
            range={definition.defaultDateRange ?? dashboardDefaultDateRange}
            timezone={timezone}
            onChange={(defaultDateRange) => void commit({ ...definition, defaultDateRange })}
          />
        </Field>
      ) : null}
      {'dataSourceId' in definition ? (
        <>
          {/* Changing the source and editing its fields are separate actions, so the
              field editor sits below the picker as its own labeled link. */}
          <div className="flex flex-col gap-1">
            <FieldPicker
              label="Source"
              value={definition.dataSourceId}
              fields={dataSources.map((item) => ({ id: item.id, label: item.name }))}
              onChange={(dataSourceId) => void selectSource(dataSourceId)}
            />
            {source ? (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                {/* Same rows as the Edit fields table, library metrics included. */}
                <span>{fieldCountLabel(fields.length + source.libraryMetrics.length)}</span>
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={() => setSourceOpen(true)}
                >
                  <SlidersHorizontalIcon data-icon="inline-start" />
                  Edit fields
                </Button>
              </div>
            ) : null}
          </div>
          {definition.type === 'control' ? (
            <FieldPicker
              label="Field"
              value={definition.fieldId}
              fields={fieldChoices(fields.filter((field) => field.role !== 'metric'))}
              onChange={(fieldId) =>
                void commit({ ...definition, fieldId, defaultValues: undefined })
              }
            />
          ) : (
            <>
              <FieldPicker
                label="Date field"
                value={definition.dateRangeFieldId}
                fields={fieldChoices(fields.filter((field) => field.semanticType === 'date'))}
                onChange={(dateRangeFieldId) => void commit({ ...definition, dateRangeFieldId })}
              />
              <DimensionSettings
                definition={definition}
                fields={fields}
                commit={commit}
                onCreateDimension={(select) => setFieldEditor({ select })}
                onEditCalculatedField={editCalculatedField}
              />
              <MetricSettings
                dashboardId={dashboardId}
                definition={definition}
                fields={fields}
                source={source}
                commit={commitMetric}
                onEditCalculatedField={editCalculatedField}
              />
              {definition.type === 'scorecard' || definition.type === 'gauge' ? (
                <TextStyleSettings
                  label="Value style"
                  fields={valueStyleFields}
                  schema={valueStyleSchema}
                  value={definition.valueStyle}
                  onChange={(valueStyle) => void commit({ ...definition, valueStyle })}
                />
              ) : null}

              <TypeSettings
                definition={definition}
                fields={fields}
                source={source}
                commit={commit}
              />
              <Button
                className="justify-self-start"
                variant="outline"
                size="sm"
                onClick={() => {
                  setFieldEditor({});
                }}
              >
                <PlusIcon data-icon="inline-start" /> New field
              </Button>
            </>
          )}
          <WidgetFilters
            dashboard={dashboard}
            page={dashboard.pages.find((p) => p.id === pageId)!}
            sources={dataSources}
            refresh={refresh}
            widget={{ definition, save: onChange }}
          />
          {source ? (
            <DatasourceDialog
              open={sourceOpen}
              onOpenChange={setSourceOpen}
              dashboardId={dashboardId}
              source={source}
              onRefresh={() => sourceQuery.refetch().then(() => undefined)}
            />
          ) : null}
          {source && fieldEditor ? (
            <CalculatedFieldDialog
              open
              onOpenChange={(open) => {
                if (!open) setFieldEditor(undefined);
              }}
              dashboardId={dashboardId}
              datasource={source}
              field={'field' in fieldEditor ? fieldEditor.field : undefined}
              dimensionOnly={'select' in fieldEditor || fieldEditor.field?.role === 'dimension'}
              onSaved={async (saved) => {
                await sourceQuery.refetch();
                if ('select' in fieldEditor) fieldEditor.select(saved);
              }}
            />
          ) : null}
        </>
      ) : null}
      {definition.type === 'table' ? (
        <TableStyleSettings
          value={definition.tableStyle}
          defaults={theme?.tableDefaults}
          theme={theme}
          onChange={(tableStyle) => void commit({ ...definition, tableStyle })}
        />
      ) : null}
      {definition.type === 'text' || definition.type === 'table' ? (
        <Field orientation="horizontal">
          <FieldLabel htmlFor={`auto-height-${widget.id}`}>Fit height to content</FieldLabel>
          <Switch
            id={`auto-height-${widget.id}`}
            checked={definition.autoHeight ?? false}
            onCheckedChange={(autoHeight) =>
              void commit({ ...definition, autoHeight: autoHeight || undefined })
            }
          />
          <FieldDescription>Viewers see it as tall as its content.</FieldDescription>
        </Field>
      ) : null}
      <Separator />
      {definition.type === 'pie' ||
      definition.type === 'bar' ||
      definition.type === 'line' ||
      definition.type === 'combo' ? (
        <Field orientation="horizontal">
          <FieldLabel htmlFor={`data-labels-${widget.id}`}>Show data labels</FieldLabel>
          <Switch
            id={`data-labels-${widget.id}`}
            checked={definition.showDataLabels ?? definition.type === 'pie'}
            onCheckedChange={(showDataLabels) => void commit({ ...definition, showDataLabels })}
          />
        </Field>
      ) : null}
      <AppearanceSettings
        value={definition.appearance}
        inherited={resolveAppearance(theme, undefined)}
        theme={theme}
        onChange={(appearance) => void commit({ ...definition, appearance })}
      />
    </div>
  );
}

function LayoutNumberInput({
  id,
  value,
  min,
  max,
  onCommit,
}: {
  id: string;
  value: number | undefined;
  min: number;
  max?: number;
  onCommit: (value: number) => Promise<void>;
}) {
  const saved = String(value ?? '');
  const [input, setInput] = useState(saved);
  useEffect(() => setInput(saved), [saved]);
  return (
    <Input
      id={id}
      type="number"
      placeholder={value === undefined ? 'No limit' : undefined}
      min={min}
      max={max}
      value={input}
      onChange={(event) => setInput(event.target.value)}
      onBlur={() => {
        if (input === saved) return;
        const next = Number(input);
        if (Number.isInteger(next) && next >= min && (max === undefined || next <= max))
          void onCommit(next);
        else setInput(saved);
      }}
    />
  );
}

type DimensionPicker = (select: SelectDimension) => {
  fields: ReturnType<typeof fieldChoices>;
  onChange: (id: string) => void;
  onCreate: { label: string; action: () => void };
};
type SelectDimension = (field: SourceField) => void;

function DimensionSettings({
  definition,
  fields,
  commit,
  onEditCalculatedField,
  onCreateDimension,
}: QuerySettingsProps & {
  onCreateDimension: (select: SelectDimension) => void;
  onEditCalculatedField: (fieldId: string) => void;
}) {
  // One dimension at a time shows its name panel, like metrics.
  const [openIndex, setOpenIndex] = useState<number>();
  const choices = fieldChoices(
    fields.filter((field) => field.role === 'dimension'),
    'Fields',
  );
  function picker(select: SelectDimension) {
    return {
      fields: choices,
      onChange: (id: string) => {
        const field = fields.find((item) => item.id === id);
        if (field) select(field);
      },
      onCreate: { label: 'Add custom dimension', action: () => onCreateDimension(select) },
    };
  }
  const isDate = (fieldId: string) =>
    fields.some((field) => field.id === fieldId && field.semanticType === 'date');
  const rowProps = (index: number) => ({
    picker,
    fields,
    chartType: definition.type,
    open: openIndex === index,
    onToggle: () => setOpenIndex(openIndex === index ? undefined : index),
    onEditFormula: onEditCalculatedField,
  });
  if ('dimension' in definition) {
    const dimension = definition.dimension;
    return (
      <>
        <Field>
          <FieldLabel>{axisLabel('dimension', definition.type, false)}</FieldLabel>
          <DimensionRow
            {...rowProps(0)}
            name="dimension"
            label="Dimension"
            dimension={dimension}
            onChange={(next) => void commit({ ...definition, dimension: next })}
            onFieldChange={(field) => {
              const next = dimensionForField(dimension, field, 'auto');
              // A date top level cannot be drilled from, so its drill levels go with it.
              void commit(
                definition.type === 'combo' || field.semanticType !== 'date'
                  ? { ...definition, dimension: next }
                  : { ...definition, dimension: next, drillDimensions: undefined },
              );
            }}
            granularity={isDate(dimension.fieldId) ? 'auto' : undefined}
          />
        </Field>
        {isDate(dimension.fieldId) || definition.type === 'combo' ? null : (
          <DrillDownSettings
            isDate={isDate}
            definition={definition}
            picker={picker}
            commit={commit}
          />
        )}
      </>
    );
  }
  if ('dimensions' in definition) {
    const replace = (index: number, next: DimensionDefinition) =>
      void commit({
        ...definition,
        dimensions: definition.dimensions.map((item, itemIndex) =>
          itemIndex === index ? next : item,
        ),
      });
    return (
      <Field>
        <FieldLabel>{axisLabel('dimension', definition.type, true)}</FieldLabel>
        <FieldList
          key={definition.dimensions.length}
          label="dimension"
          onReorder={(order) => {
            setOpenIndex(undefined);
            void commit({ ...definition, dimensions: order.map((i) => definition.dimensions[i]!) });
          }}
        >
          {definition.dimensions.map((dimension, index) => (
            <DimensionRow
              {...rowProps(index)}
              key={`${dimension.fieldId}-${index}`}
              name={`dimension ${index + 1}`}
              label={`Dimension ${index + 1}`}
              dimension={dimension}
              onChange={(next) => replace(index, next)}
              onFieldChange={(field) => replace(index, dimensionForField(dimension, field, 'raw'))}
              onRemove={() => {
                // Indexes shift after a removal, so an open panel would jump to another row.
                setOpenIndex(undefined);
                void commit({
                  ...definition,
                  dimensions: definition.dimensions.filter((_, itemIndex) => itemIndex !== index),
                });
              }}
              granularity={isDate(dimension.fieldId) ? 'raw' : undefined}
            />
          ))}
        </FieldList>
        <FieldPicker
          appearance="add"
          label="Add dimension"
          tone="dimension"
          value=""
          {...picker(
            (field) =>
              void commit({
                ...definition,
                dimensions: [...definition.dimensions, dimensionForField({}, field, 'raw')],
              }),
          )}
        />
      </Field>
    );
  }
  return null;
}

/**
 * One dimension of a chart. Its type prefix fills the fixed lead slot; a calculated field's fx
 * prefix opens its formula. The panel renames the column the chart shows and, for a date field,
 * sets how its dates are grouped.
 */
function DimensionRow({
  name,
  label,
  dimension,
  picker,
  fields,
  chartType,
  open,
  onToggle,
  onChange,
  onFieldChange,
  onRemove,
  onEditFormula,
  granularity,
}: {
  /** How labels for screen readers refer to this row, e.g. "dimension 2". */
  name: string;
  label: string;
  dimension: DimensionDefinition;
  picker: DimensionPicker;
  fields: SourceField[];
  chartType: WidgetDefinition['type'];
  open: boolean;
  onToggle: () => void;
  onChange: (dimension: DimensionDefinition) => void;
  onFieldChange: SelectDimension;
  onRemove?: () => void;
  onEditFormula: (fieldId: string) => void;
  /** Set for a date field: the grouping the query uses when the dimension stores none. */
  granularity?: DateGranularity;
}) {
  const dateGranularity = granularity && (dimension.dateGranularity ?? granularity);
  const selection = picker((field) => {
    if (field.id !== dimension.fieldId) onFieldChange(field);
  });
  const choices = selection.fields;
  const defaultName =
    choices.find((choice) => choice.id === dimension.fieldId)?.label ?? dimension.fieldId;
  const calculatedFieldId = formulaFieldId(fields, dimension.fieldId);
  const prefix = choices.find((choice) => choice.id === dimension.fieldId)?.prefix ?? 'ABC';
  const prefixClass = 'flex items-center justify-center font-mono text-xs font-semibold';
  return (
    <FieldRow
      tone="dimension"
      leadClassName="w-14"
      lead={
        calculatedFieldId ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  aria-label={`Edit formula for ${name}`}
                  className={cn(prefixClass, 'h-full rounded-none hover:bg-dimension/15')}
                  onClick={() => onEditFormula(calculatedFieldId)}
                />
              }
            >
              fx
            </TooltipTrigger>
            <TooltipContent>Edit formula</TooltipContent>
          </Tooltip>
        ) : (
          <span className={cn(prefixClass, 'text-muted-foreground')}>{prefix}</span>
        )
      }
      picker={{
        label,
        value: dimension.fieldId,
        ...selection,
        customName:
          dimension.userDefinedName && dimension.userDefinedName !== defaultName
            ? { name: dimension.userDefinedName, defaultName }
            : undefined,
      }}
      settings={
        showsFieldNames(chartType)
          ? {
              label: `Customize ${name}`,
              tone: 'dimension',
              open,
              onToggle,
              customized: Boolean(
                dimension.userDefinedName ||
                dimension.dateFormat ||
                dateGranularity !== granularity,
              ),
            }
          : undefined
      }
      remove={onRemove ? { label: `Remove ${name}`, onRemove } : undefined}
    >
      {open ? (
        <FieldNameInput
          label={`Name for ${name}`}
          name={dimension.userDefinedName}
          defaultName={defaultName}
          chartType={chartType}
          role="dimension"
          onCommit={(userDefinedName) => onChange({ ...dimension, userDefinedName })}
        />
      ) : null}
      {open && dateGranularity ? (
        <>
          <DateGranularitySetting
            value={dateGranularity}
            onChange={(next) => onChange({ ...dimension, dateGranularity: next })}
          />
          <DateFormatSetting dimension={dimension} onChange={onChange} />
        </>
      ) : null}
    </FieldRow>
  );
}

type DimensionDefinition = Extract<WidgetDefinition, { type: 'line' }>['dimension'];

/**
 * The levels a viewer can click through below the chart's dimension. Hidden for date dimensions,
 * because a clicked date bucket cannot be filtered by equality; the server enforces the same rule.
 */
function DrillDownSettings({
  isDate,
  definition,
  picker,
  commit,
}: Pick<QuerySettingsProps, 'commit'> & {
  picker: DimensionPicker;
  isDate: (fieldId: string) => boolean;
  definition: Extract<WidgetDefinition, { type: 'bar' | 'pie' | 'line' }>;
}) {
  const levels = definition.drillDimensions ?? [];
  const setLevels = (drillDimensions: DimensionDefinition[]) =>
    void commit({
      ...definition,
      drillDimensions: drillDimensions.length ? drillDimensions : undefined,
    });
  return (
    <Field>
      <FieldLabel>Drill-down</FieldLabel>
      <div className="flex flex-col gap-1.5">
        {levels.map((level, index) => {
          const replace = (next: DimensionDefinition) =>
            setLevels(levels.map((item, itemIndex) => (itemIndex === index ? next : item)));
          const selection = picker((field) => replace(dimensionForField(level, field, 'auto')));
          return (
            <div key={`${level.fieldId}-${index}`} className="flex flex-col gap-1">
              <div className="flex items-center gap-1">
                <FieldPicker
                  appearance="assignment"
                  label={`Drill level ${index + 1}`}
                  prefix={
                    selection.fields.find((field) => field.id === level.fieldId)?.prefix ?? 'ABC'
                  }
                  tone="dimension"
                  value={level.fieldId}
                  {...selection}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove drill level ${index + 1}`}
                  onClick={() => setLevels(levels.filter((_, itemIndex) => itemIndex !== index))}
                >
                  <Trash2Icon />
                </Button>
              </div>
              {isDate(level.fieldId) ? (
                <DateFormatSetting dimension={level} onChange={replace} />
              ) : null}
            </div>
          );
        })}
        <FieldPicker
          appearance="add"
          label="Add drill level"
          tone="dimension"
          value=""
          {...picker((field) => setLevels([...levels, dimensionForField({}, field, 'auto')]))}
        />
      </div>
      {levels.length ? (
        <FieldDescription>Viewers click a value to open the next level.</FieldDescription>
      ) : null}
    </Field>
  );
}

function dimensionForField(
  dimension: Partial<DimensionDefinition>,
  field: SourceField,
  dateDefault: DateGranularity,
): DimensionDefinition {
  const { dateGranularity: _dateGranularity, dateFormat, ...rest } = dimension;
  const fieldId = field.id;
  const date = field.semanticType === 'date';
  return date
    ? { ...rest, fieldId, dateFormat, dateGranularity: dateDefault }
    : { ...rest, fieldId };
}

// Typing stays here until blur, because a style save finishing meanwhile replaces the definition.
function TitleInput({
  id,
  title,
  onCommit,
}: {
  id: string;
  title: string;
  onCommit: (title: string) => void;
}) {
  const [draft, setDraft] = useState<{ base: string; value: string }>();
  const conflict = draft && draft.base !== title && draft.value !== title;
  return (
    <>
      <Input
        id={id}
        value={draft?.value ?? title}
        onChange={(event) => setDraft({ base: draft?.base ?? title, value: event.target.value })}
        onBlur={() => {
          if (!draft || conflict) return;
          setDraft(undefined);
          if (draft.value !== title) onCommit(draft.value);
        }}
      />
      {conflict && (
        <div role="alert" className="text-sm text-destructive">
          Title changed elsewhere. Your edit is unsaved.
          <Button size="sm" variant="ghost" onClick={() => setDraft(undefined)}>
            Use latest title
          </Button>
        </div>
      )}
    </>
  );
}

type TextStyleField = {
  key: 'size' | 'transform' | 'align' | 'tone';
  label: string;
  options: Record<string, string>;
  // Options without an icon show sample text styled with their own value.
  icons?: Record<string, LucideIcon>;
  fullWidth?: boolean;
};

const titleStyleFields: TextStyleField[] = [
  {
    key: 'size',
    label: 'Size',
    options: { xs: 'XS', sm: 'S', base: 'M', lg: 'L', xl: 'XL', '2xl': '2XL' },
    fullWidth: true,
  },
  {
    key: 'transform',
    label: 'Case',
    options: { none: 'As typed', uppercase: 'Uppercase' },
    icons: { none: CaseSensitiveIcon, uppercase: CaseUpperIcon },
  },
  {
    key: 'align',
    label: 'Align',
    options: { left: 'Left', center: 'Center', right: 'Right' },
    icons: { left: TextAlignStartIcon, center: TextAlignCenterIcon, right: TextAlignEndIcon },
  },
  {
    // Stored as `tone` so existing dashboards and WebMCP clients keep working.
    key: 'tone',
    label: 'Font color',
    options: { default: 'Normal', muted: 'Muted', primary: 'Accent' },
  },
];

// A value steps around its fluid default (M), so it gets three relative sizes instead of the title's.
const valueStyleFields = titleStyleFields.map((field) =>
  field.key === 'size' ? { ...field, options: { sm: 'S', base: 'M', lg: 'L' } } : field,
);

const titleFormats = [
  { value: 'bold', label: 'Bold', Icon: BoldIcon },
  { value: 'italic', label: 'Italic', Icon: ItalicIcon },
  { value: 'underline', label: 'Underline', Icon: UnderlineIcon },
  { value: 'strikethrough', label: 'Strikethrough', Icon: StrikethroughIcon },
];

// The option previews itself by running through the same mapping that styles the real widget, so a
// preview can never drift from the render.
function textStylePreview(key: keyof TextStyle, option: string) {
  const parsed = textStyleSchema.safeParse({ [key]: option });
  return parsed.success ? textStyleClasses(parsed.data) : undefined;
}

/**
 * Presentation controls for a card title or a scorecard value. Every property can stay unset, in
 * which case the text renders with the app defaults, and a style with nothing set is stored as
 * absent.
 */
function TextStyleSettings<Style extends TextStyle>({
  label,
  fields,
  schema,
  value,
  onChange,
}: {
  label: string;
  fields: TextStyleField[];
  schema: z.ZodType<Style>;
  value: Style | undefined;
  onChange: (style: Style | undefined) => void;
}) {
  const update = (changes: Record<string, string | boolean | undefined>) => {
    const parsed = schema.safeParse(
      Object.fromEntries(
        Object.entries({ ...value, ...changes }).filter(([, setting]) => setting !== undefined),
      ),
    );
    onChange(parsed.success && Object.keys(parsed.data).length ? parsed.data : undefined);
  };
  const updateFormat = (pressed: string[]) =>
    update({
      // Tools can still store other weights, which stay until someone presses Bold.
      weight: pressed.includes('bold')
        ? 'bold'
        : value?.weight === 'bold'
          ? undefined
          : value?.weight,
      italic: pressed.includes('italic') || undefined,
      // The latest press is last, so choosing one line replaces the other.
      decoration: pressed.filter((line) => line === 'underline' || line === 'strikethrough').at(-1),
    });
  const format = [
    value?.weight === 'bold' && 'bold',
    value?.italic && 'italic',
    value?.decoration,
  ].filter((pressed) => typeof pressed === 'string');
  const formatGroup = (
    <div key="format" className="grid gap-1">
      <span className="text-xs text-muted-foreground">Format</span>
      <ToggleGroup
        multiple
        aria-label={`${label}: format`}
        variant="outline"
        spacing={0}
        className="w-full"
        value={format}
        onValueChange={updateFormat}
      >
        {titleFormats.map(({ value: option, label, Icon }) => (
          <ToggleGroupItem
            key={option}
            value={option}
            aria-label={label}
            title={label}
            className="min-w-0 flex-1 px-0"
          >
            <Icon aria-hidden="true" />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <div className="grid grid-cols-2 gap-2">
        {fields.flatMap((setting) => {
          const selected = value?.[setting.key];
          const group = (
            <div key={setting.key} className={cn('grid gap-1', setting.fullWidth && 'col-span-2')}>
              <span className="text-xs text-muted-foreground">{setting.label}</span>
              {/* Pressing the selected option again unsets the property, back to the app default. */}
              <ToggleGroup
                aria-label={`${label}: ${setting.label.toLowerCase()}`}
                variant="outline"
                spacing={0}
                className="w-full"
                value={selected ? [selected] : []}
                onValueChange={([next]) => update({ [setting.key]: next })}
              >
                {Object.entries(setting.options).map(([option, name]) => {
                  const Icon = setting.icons?.[option];
                  return (
                    <ToggleGroupItem
                      key={option}
                      value={option}
                      aria-label={name}
                      title={name}
                      className="min-w-0 flex-1 px-0"
                    >
                      {Icon ? (
                        <Icon aria-hidden="true" />
                      ) : (
                        <span className={textStylePreview(setting.key, option)}>Aa</span>
                      )}
                    </ToggleGroupItem>
                  );
                })}
              </ToggleGroup>
            </div>
          );
          return setting.key === 'size' ? [group, formatGroup] : [group];
        })}
      </div>
    </Field>
  );
}

const dateFormats: Record<DateFormat | 'auto', string> = {
  auto: 'Automatic',
  'DD.MM.YYYY': 'DD.MM.YYYY',
  'YYYY-MM-DD': 'YYYY-MM-DD',
  'MMM YYYY': 'MMM YYYY',
};

function DateFormatSetting({
  dimension,
  onChange,
}: {
  dimension: DimensionDefinition;
  onChange: (next: DimensionDefinition) => void;
}) {
  return (
    <PanelSetting label="Format">
      <Select<DateFormat | 'auto'>
        items={dateFormats}
        value={dimension.dateFormat ?? 'auto'}
        onValueChange={(next) => {
          if (next) onChange({ ...dimension, dateFormat: next === 'auto' ? undefined : next });
        }}
      >
        <SelectTrigger size="sm" aria-label="Date format" className="flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Object.entries(dateFormats).map(([item, label]) => (
              <SelectItem key={item} value={item}>
                {label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </PanelSetting>
  );
}

const dateGranularityLabels: Record<DateGranularity, string> = {
  auto: 'Automatic',
  raw: 'Raw values',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  quarter: 'Quarter',
  year: 'Year',
};

// How a date dimension groups its rows. Raw values keep every distinct date.
function DateGranularitySetting({
  value,
  onChange,
}: {
  value: DateGranularity;
  onChange: (value: DateGranularity) => void;
}) {
  return (
    <PanelSetting label="Group by">
      <Select
        items={dateGranularityLabels}
        value={value}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        <SelectTrigger size="sm" aria-label="Date granularity" className="flex-1">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Object.entries(dateGranularityLabels).map(([item, label]) => (
              <SelectItem key={item} value={item}>
                {label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </PanelSetting>
  );
}

function TypeSettings({
  definition,
  fields,
  source,
  commit,
}: QuerySettingsProps & { source?: SourceDescription }) {
  const id = useId();
  const dimensions = fields.filter((field) => field.role === 'dimension');
  switch (definition.type) {
    case 'scorecard':
    case 'line':
    case 'combo':
      return (
        <ComparisonSetting
          value={definition.comparison?.mode ?? 'none'}
          onChange={(mode) => commit({ ...definition, comparison: { mode } })}
        />
      );
    case 'gauge':
      return (
        <>
          <ComparisonSetting
            value={definition.comparison?.mode ?? 'none'}
            onChange={(mode) => commit({ ...definition, comparison: { mode } })}
          />
          <Field>
            <FieldLabel>Upper limit</FieldLabel>
            <SelectField
              value={definition.upperLimit?.kind ?? 'none'}
              onValueChange={(selected) => {
                const kind = selected;
                if (kind === 'manual') {
                  void commit({ ...definition, upperLimit: { kind, value: 100 } });
                  return;
                }
                if (kind === 'library') {
                  const libraryMetricId = source?.libraryMetrics[0]?.id;
                  if (!libraryMetricId) return;
                  void commit({ ...definition, upperLimit: { kind, libraryMetricId } });
                  return;
                }
                void commit({ ...definition, upperLimit: undefined });
              }}
              items={[
                { value: 'none', label: 'Automatic' },
                { value: 'manual', label: 'Manual' },
                ...(source?.libraryMetrics.length || definition.upperLimit?.kind === 'library'
                  ? [{ value: 'library', label: 'Library metric' }]
                  : []),
              ]}
            />
          </Field>
          {definition.upperLimit?.kind === 'manual' ? (
            <Field>
              <FieldLabel htmlFor="gauge-upper-limit">Maximum</FieldLabel>
              <LayoutNumberInput
                id="gauge-upper-limit"
                min={1}
                value={definition.upperLimit.value}
                onCommit={(value) =>
                  commit({ ...definition, upperLimit: { kind: 'manual', value } })
                }
              />
            </Field>
          ) : null}
          {definition.upperLimit?.kind === 'library' ? (
            <Field>
              <FieldLabel htmlFor="gauge-upper-limit-metric">Maximum metric</FieldLabel>
              <SelectField
                id="gauge-upper-limit-metric"
                value={definition.upperLimit.libraryMetricId}
                onValueChange={(selected) =>
                  void commit({
                    ...definition,
                    upperLimit: {
                      kind: 'library',
                      libraryMetricId: selected,
                    },
                  })
                }
                items={
                  source?.libraryMetrics.map((metric) => ({
                    value: metric.id,
                    label: metric.name,
                  })) ?? []
                }
              />
            </Field>
          ) : null}
        </>
      );
    case 'bar':
      return (
        <>
          <ComparisonSetting
            value={definition.comparison?.mode ?? 'none'}
            onChange={(mode) => commit({ ...definition, comparison: { mode } })}
          />
          <OptionalDimensionSetting
            label="Breakdown"
            value={definition.breakdownDimension}
            fields={dimensions}
            chartType={definition.type}
            onChange={(breakdownDimension) => commit({ ...definition, breakdownDimension })}
          />
          {/* A breakdown or a comparison already spends the palette on series, so the choice is
              only offered while the chart draws a single series. */}
          {!definition.breakdownDimension && (definition.comparison?.mode ?? 'none') === 'none' ? (
            <ColorBySetting
              value={definition.colorBy ?? 'series'}
              onChange={(colorBy) => commit({ ...definition, colorBy })}
            />
          ) : null}
          <LimitSetting
            value={definition.limit}
            onChange={(limit) => commit({ ...definition, limit })}
          />
          <SortSetting
            value={definition.sort?.[0]?.direction ?? 'desc'}
            onChange={(direction) =>
              commit({
                ...definition,
                sort: sortWithDirection(definition.sort, direction),
              })
            }
          />
        </>
      );
    case 'pie':
      return (
        <>
          <OptionalDimensionSetting
            label="Breakdown"
            value={definition.breakdownDimension}
            fields={dimensions}
            chartType={definition.type}
            onChange={(breakdownDimension) => commit({ ...definition, breakdownDimension })}
          />
          <LimitSetting
            value={definition.limit}
            onChange={(limit) => commit({ ...definition, limit })}
          />
          <SortSetting
            value={definition.sort?.[0]?.direction ?? 'desc'}
            onChange={(direction) =>
              commit({
                ...definition,
                sort: sortWithDirection(definition.sort, direction),
              })
            }
          />
        </>
      );
    case 'table':
      return (
        <>
          <ComparisonSetting
            value={definition.comparison?.mode ?? 'none'}
            onChange={(mode) => commit({ ...definition, comparison: { mode } })}
          />
          <LimitSetting
            label="Result limit"
            value={definition.resultLimit.amount}
            onChange={(amount) =>
              commit({ ...definition, resultLimit: { ...definition.resultLimit, amount } })
            }
          />
          {/* Tables are sorted by clicking their column headers. */}
          <OptionalDimensionSetting
            label="Pivot columns"
            value={definition.pivotDimension}
            fields={dimensions.filter(
              (field) => !definition.dimensions.some((item) => item.fieldId === field.id),
            )}
            chartType={definition.type}
            onChange={(pivotDimension) => commit({ ...definition, pivotDimension })}
          />
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`${id}-grand-total`}>Show grand total</FieldLabel>
            <Switch
              id={`${id}-grand-total`}
              checked={definition.showSummaryRow ?? false}
              disabled={!definition.dimensions.length}
              onCheckedChange={(showSummaryRow) => void commit({ ...definition, showSummaryRow })}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`${id}-subtotals`}>Show subtotals</FieldLabel>
            <Switch
              id={`${id}-subtotals`}
              checked={definition.showSubtotals ?? false}
              disabled={definition.dimensions.length < 2}
              onCheckedChange={(showSubtotals) => void commit({ ...definition, showSubtotals })}
            />
            {definition.dimensions.length < 2 ? (
              <FieldDescription>Add a second dimension to group rows.</FieldDescription>
            ) : null}
          </Field>
        </>
      );
    default:
      return null;
  }
}

type ComparisonMode = 'none' | 'previousPeriod' | 'previousYear';

function ComparisonSetting({
  value,
  onChange,
}: {
  value: ComparisonMode;
  onChange: (value: ComparisonMode) => Promise<void>;
}) {
  return (
    <Field>
      <FieldLabel>Comparison</FieldLabel>
      <SelectField
        value={value}
        onValueChange={(selected) => void onChange(selected)}
        items={[
          { value: 'none', label: 'None' },
          { value: 'previousPeriod', label: 'Previous period' },
          { value: 'previousYear', label: 'Previous year' },
        ]}
      />
    </Field>
  );
}

/**
 * An optional extra dimension, such as a breakdown or pivot columns, picked from a plain select.
 * It adds a column to the chart, so its panel renames that column like the dimension rows above.
 */
function OptionalDimensionSetting({
  label,
  value,
  fields,
  chartType,
  onChange,
}: {
  label: string;
  value: DimensionDefinition | undefined;
  fields: SourceField[];
  chartType: WidgetDefinition['type'];
  onChange: (value: DimensionDefinition | undefined) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const selected = fields.find((field) => field.id === value?.fieldId);
  const defaultName = selected?.label ?? '';
  // WebMCP can supply a date even though the picker excludes new date assignments.
  const choices = fields.filter((field) => field.semanticType !== 'date' || field === selected);
  return (
    <div className="flex flex-col gap-1.5">
      <div ref={row} className="flex items-end gap-0.5">
        <div className="min-w-0 flex-1">
          <FieldPicker
            label={label}
            anchor={row}
            value={value?.fieldId ?? ''}
            fields={[{ id: '', label: 'None' }, ...choices]}
            customName={
              value?.userDefinedName && value.userDefinedName !== defaultName
                ? { name: value.userDefinedName, defaultName }
                : undefined
            }
            onChange={(fieldId) => {
              if (fieldId === (value?.fieldId ?? '')) return;
              if (!fieldId) setOpen(false);
              // The custom name belongs to the chart's column, so it survives a new field.
              void onChange(
                fieldId
                  ? {
                      fieldId,
                      ...(value?.userDefinedName ? { userDefinedName: value.userDefinedName } : {}),
                    }
                  : undefined,
              );
            }}
          />
        </div>
        <TrailingSlots
          settings={
            value
              ? {
                  label: `Customize ${label.toLocaleLowerCase()}`,
                  tone: 'dimension',
                  open,
                  onToggle: () => setOpen(!open),
                  customized: Boolean(value.userDefinedName || value.dateFormat),
                }
              : undefined
          }
        />
      </div>
      <SubSettings tone="dimension">
        {open && value ? (
          <FieldNameInput
            label={`Name for ${label.toLocaleLowerCase()}`}
            name={value.userDefinedName}
            defaultName={defaultName}
            chartType={chartType}
            role="dimension"
            onCommit={(userDefinedName) => void onChange({ ...value, userDefinedName })}
          />
        ) : null}
        {open && value && selected?.semanticType === 'date' ? (
          <DateFormatSetting dimension={value} onChange={onChange} />
        ) : null}
      </SubSettings>
    </div>
  );
}

function LimitSetting({
  label = 'Limit',
  value,
  onChange,
}: {
  label?: string;
  value: number | undefined;
  onChange: (value: number) => Promise<void>;
}) {
  const id = `type-${label.toLocaleLowerCase().replaceAll(' ', '-')}`;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <LayoutNumberInput id={id} min={1} max={500} value={value} onCommit={onChange} />
    </Field>
  );
}

/**
 * Bar charts colour per series, which leaves a single-series chart in one colour. This offers the
 * alternative of a palette slot per bar.
 */
function ColorBySetting({
  value,
  onChange,
}: {
  value: BarColorBy;
  onChange: (value: BarColorBy) => Promise<void>;
}) {
  return (
    <Field>
      <FieldLabel htmlFor="bar-color-by">Color by</FieldLabel>
      <SelectField
        id="bar-color-by"
        value={value}
        onValueChange={(selected) => void onChange(selected)}
        items={[
          { value: 'series', label: 'Metric' },
          { value: 'category', label: 'Bar' },
        ]}
      />
    </Field>
  );
}

function SortSetting({
  value,
  onChange,
}: {
  value: 'asc' | 'desc';
  onChange: (value: 'asc' | 'desc') => Promise<void>;
}) {
  return (
    <Field>
      <FieldLabel>Sort</FieldLabel>
      <SelectField
        value={value}
        onValueChange={(selected) => void onChange(selected)}
        items={[
          { value: 'desc', label: 'Highest first' },
          { value: 'asc', label: 'Lowest first' },
        ]}
      />
    </Field>
  );
}

type SortDefinition = Extract<WidgetDefinition, { type: 'table' }>['sort'];

function sortWithDirection(sort: SortDefinition, direction: 'asc' | 'desc') {
  return [
    {
      ...(sort?.[0] ?? { target: { kind: 'metric' as const, index: 0 } }),
      direction,
    },
    ...(sort?.slice(1) ?? []),
  ];
}

function fieldCountLabel(count: number) {
  return count === 1 ? '1 field' : `${count} fields`;
}

import { actionFailed } from '#/components/action-feedback';
import { FieldList } from './field-list';
import { useApi, useApiQuery } from '#/api/query';
import {
  type DashboardDocument,
  type DashboardWidget,
  type WidgetDefinition,
  type DateGranularity,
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
import { NativeSelect, NativeSelectOption } from '#/components/ui/native-select';
import { Separator } from '#/components/ui/separator';
import {
  patchFilterCondition,
  filterInputValue,
  filterValueFromInput,
  isIncompleteFilterCondition,
} from '#/domain/widget-editing';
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
import { AppearanceSettings, NumberSetting, TableStyleSettings } from './appearance-settings';
import { resolveAppearance } from '#/domain/appearance';
import { ImageSettings } from './image-asset-picker';

// Tiptap only loads once an editor opens a text widget, never for viewers or share links.
const RichTextEditor = lazy(() => import('./rich-text-editor'));

export function WidgetSettings({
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
  const [fieldEditorOpen, setFieldEditorOpen] = useState(false);
  const [editedField, setEditedField] = useState<DatasourceFieldRow>();
  const [settingsError, setSettingsError] = useState<string>();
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
  }, [widget.id]);
  const sourceQuery = useApiQuery<SourceDescription>(
    { action: 'describeDatasource', dataSourceId: sourceId ?? '', dashboardId },
    { enabled: Boolean(sourceId) },
  );
  const source = sourceQuery.data;
  async function commit(next: WidgetDefinition) {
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

  const fields = [...(source?.fields ?? []), ...(source?.calculatedFields ?? [])];

  /** Opens the formula editor on an existing calculated field the widget already references. */
  function editCalculatedField(fieldId: string) {
    const calculated = source?.calculatedFields.find((item) => item.id === fieldId);
    if (!calculated) return;
    setEditedField(calculatedFieldRow(calculated));
    setFieldEditorOpen(true);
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
      {settingsError || sourceQuery.error ? (
        <Alert variant="destructive">
          <AlertDescription>{settingsError ?? sourceQuery.error?.message}</AlertDescription>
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
              <FilterSettings definition={definition} fields={fields} commit={commit} />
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
                  setEditedField(undefined);
                  setFieldEditorOpen(true);
                }}
              >
                <PlusIcon data-icon="inline-start" /> New field
              </Button>
            </>
          )}
          {source ? (
            <DatasourceDialog
              open={sourceOpen}
              onOpenChange={setSourceOpen}
              dashboardId={dashboardId}
              source={source}
              onRefresh={() => sourceQuery.refetch().then(() => undefined)}
            />
          ) : null}
          {source ? (
            <CalculatedFieldDialog
              open={fieldEditorOpen}
              onOpenChange={setFieldEditorOpen}
              dashboardId={dashboardId}
              datasource={source}
              field={editedField}
              onSaved={() => sourceQuery.refetch().then(() => undefined)}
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
  value: number;
  min: number;
  max?: number;
  onCommit: (value: number) => Promise<void>;
}) {
  const [input, setInput] = useState(String(value));
  useEffect(() => setInput(String(value)), [value]);
  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      value={input}
      onChange={(event) => setInput(event.target.value)}
      onBlur={() => {
        const next = Number(input);
        if (Number.isInteger(next) && next >= min && (max === undefined || next <= max))
          void onCommit(next);
        else setInput(String(value));
      }}
    />
  );
}

function DimensionSettings({
  definition,
  fields,
  commit,
  onEditCalculatedField,
}: QuerySettingsProps & { onEditCalculatedField: (fieldId: string) => void }) {
  // One dimension at a time shows its name panel, like metrics.
  const [openIndex, setOpenIndex] = useState<number>();
  const choices = fieldChoices(
    fields.filter((field) => field.role === 'dimension'),
    'Fields',
  );
  const isDate = (fieldId: string) =>
    fields.some((field) => field.id === fieldId && field.semanticType === 'date');
  const rowProps = (index: number) => ({
    choices,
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
            onFieldChange={(fieldId) => {
              const next = dimensionForField(dimension, fieldId, fields, 'auto');
              // A date top level cannot be drilled from, so its drill levels go with it.
              void commit(
                definition.type === 'combo' || !isDate(fieldId)
                  ? { ...definition, dimension: next }
                  : { ...definition, dimension: next, drillDimensions: undefined },
              );
            }}
            granularity={isDate(dimension.fieldId) ? 'auto' : undefined}
          />
        </Field>
        {isDate(dimension.fieldId) || definition.type === 'combo' ? null : (
          <DrillDownSettings definition={definition} fields={fields} commit={commit} />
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
              onFieldChange={(fieldId) =>
                replace(index, dimensionForField(dimension, fieldId, fields, 'raw'))
              }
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
          fields={choices}
          onChange={(fieldId) =>
            void commit({
              ...definition,
              dimensions: [
                ...definition.dimensions,
                dimensionForField({ fieldId }, fieldId, fields, 'raw'),
              ],
            })
          }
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
  choices,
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
  choices: ReturnType<typeof fieldChoices>;
  fields: SourceField[];
  chartType: WidgetDefinition['type'];
  open: boolean;
  onToggle: () => void;
  onChange: (dimension: DimensionDefinition) => void;
  onFieldChange: (fieldId: string) => void;
  onRemove?: () => void;
  onEditFormula: (fieldId: string) => void;
  /** Set for a date field: the grouping the query uses when the dimension stores none. */
  granularity?: DateGranularity;
}) {
  const dateGranularity = granularity && (dimension.dateGranularity ?? granularity);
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
        fields: choices,
        customName:
          dimension.userDefinedName && dimension.userDefinedName !== defaultName
            ? { name: dimension.userDefinedName, defaultName }
            : undefined,
        onChange: (fieldId) => {
          if (fieldId !== dimension.fieldId) onFieldChange(fieldId);
        },
      }}
      settings={
        showsFieldNames(chartType)
          ? {
              label: `Customize ${name}`,
              tone: 'dimension',
              open,
              onToggle,
              customized: Boolean(
                dimension.columnWidth ||
                dimension.userDefinedName ||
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
      {open && chartType === 'table' ? (
        <PanelSetting label="Width px">
          <NumberSetting
            label={`Width for ${name}`}
            value={dimension.columnWidth}
            inherited="Default"
            min={48}
            max={640}
            onChange={(columnWidth) => onChange({ ...dimension, columnWidth })}
          />
        </PanelSetting>
      ) : null}
      {open && dateGranularity ? (
        <DateGranularitySetting
          value={dateGranularity}
          onChange={(next) => onChange({ ...dimension, dateGranularity: next })}
        />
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
  definition,
  fields,
  commit,
}: QuerySettingsProps & {
  definition: Extract<WidgetDefinition, { type: 'bar' | 'pie' | 'line' }>;
}) {
  const levels = definition.drillDimensions ?? [];
  const choices = fieldChoices(
    fields.filter((field) => field.role === 'dimension'),
    'Fields',
  );
  const setLevels = (drillDimensions: DimensionDefinition[]) =>
    void commit({
      ...definition,
      drillDimensions: drillDimensions.length ? drillDimensions : undefined,
    });
  return (
    <Field>
      <FieldLabel>Drill-down</FieldLabel>
      <div className="flex flex-col gap-1.5">
        {levels.map((level, index) => (
          <div key={`${level.fieldId}-${index}`} className="flex items-center gap-1">
            <FieldPicker
              appearance="assignment"
              label={`Drill level ${index + 1}`}
              prefix={choices.find((field) => field.id === level.fieldId)?.prefix ?? 'ABC'}
              tone="dimension"
              value={level.fieldId}
              fields={choices}
              onChange={(fieldId) =>
                setLevels(
                  levels.map((item, itemIndex) =>
                    itemIndex === index ? dimensionForField(item, fieldId, fields, 'auto') : item,
                  ),
                )
              }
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
        ))}
        <FieldPicker
          appearance="add"
          label="Add drill level"
          tone="dimension"
          value=""
          fields={choices}
          onChange={(fieldId) =>
            setLevels([...levels, dimensionForField({ fieldId }, fieldId, fields, 'auto')])
          }
        />
      </div>
      {levels.length ? (
        <FieldDescription>Viewers click a value to open the next level.</FieldDescription>
      ) : null}
    </Field>
  );
}

function dimensionForField(
  dimension: DimensionDefinition,
  fieldId: string,
  fields: SourceField[],
  dateDefault: DateGranularity,
): DimensionDefinition {
  const { dateGranularity: _dateGranularity, ...rest } = dimension;
  const date = fields.some((field) => field.id === fieldId && field.semanticType === 'date');
  return date ? { ...rest, fieldId, dateGranularity: dateDefault } : { ...rest, fieldId };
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

function FilterSettings({ definition, fields, commit }: QuerySettingsProps) {
  const filter = definition.filter;
  const conditions = filter?.conditions ?? [];
  function updateCondition(index: number, patch: Partial<(typeof conditions)[number]>) {
    const currentFilter = filter ?? { connector: 'and' as const, conditions };
    return commit({
      ...definition,
      filter: patchFilterCondition(currentFilter, index, patch),
    });
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <FieldLabel>Filters</FieldLabel>
        {conditions.length > 1 ? (
          <NativeSelect
            className="w-24"
            aria-label="Filter connector"
            value={filter?.connector ?? 'and'}
            onChange={(event) =>
              void commit({
                ...definition,
                filter: {
                  connector: event.target.value as 'and' | 'or',
                  conditions,
                },
              })
            }
          >
            <NativeSelectOption value="and">Match all</NativeSelectOption>
            <NativeSelectOption value="or">Match any</NativeSelectOption>
          </NativeSelect>
        ) : null}
      </div>
      {conditions.map((condition, index) => (
        <div key={`${condition.fieldId}-${index}`} className="grid gap-2 border-l-2 pl-3">
          <FieldPicker
            label={`Filter ${index + 1}`}
            value={condition.fieldId}
            fields={fieldChoices(fields)}
            onChange={(fieldId) => void updateCondition(index, { fieldId })}
          />
          <NativeSelect
            aria-label={`Filter ${index + 1} operator`}
            value={condition.operator}
            onChange={(event) =>
              void updateCondition(index, {
                operator: event.target.value as typeof condition.operator,
              })
            }
          >
            {filterOperators.map((item) => (
              <NativeSelectOption key={item} value={item}>
                {item}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {!['isEmpty', 'isNotEmpty'].includes(condition.operator) ? (
            <FilterValueInput
              value={filterInputValue(
                condition.value,
                condition.operator === 'in' || condition.operator === 'notIn',
              )}
              onCommit={(value) =>
                updateCondition(index, {
                  value: filterValueFromInput(
                    value,
                    condition.operator === 'in' || condition.operator === 'notIn',
                  ),
                })
              }
            />
          ) : null}
          {isIncompleteFilterCondition(condition) ? (
            <FieldDescription>Not applied until it has a value.</FieldDescription>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const next = conditions.filter((_, itemIndex) => itemIndex !== index);
              void commit({
                ...definition,
                filter: next.length
                  ? { connector: filter?.connector ?? 'and', conditions: next }
                  : undefined,
              });
            }}
          >
            Remove filter
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          fields[0] &&
          void commit({
            ...definition,
            filter: {
              connector: filter?.connector ?? 'and',
              conditions: [...conditions, { fieldId: fields[0].id, operator: 'equals', value: '' }],
            },
          })
        }
      >
        <PlusIcon data-icon="inline-start" /> Add filter
      </Button>
    </div>
  );
}

const filterOperators = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'in',
  'notIn',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'isEmpty',
  'isNotEmpty',
] as const;

function FilterValueInput({
  value,
  onCommit,
}: {
  value: string;
  onCommit: (value: string) => Promise<void>;
}) {
  const [input, setInput] = useState(value);
  useEffect(() => setInput(value), [value]);
  return (
    <Input
      value={input}
      placeholder="Value"
      onChange={(event) => setInput(event.target.value)}
      onBlur={() => void onCommit(input)}
    />
  );
}

function TypeSettings({
  definition,
  fields,
  source,
  commit,
}: QuerySettingsProps & { source?: SourceDescription }) {
  const id = useId();
  const dimensions = fields.filter(
    (field) => field.role === 'dimension' && field.semanticType !== 'date',
  );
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
            <NativeSelect
              value={definition.upperLimit?.kind ?? 'none'}
              onChange={(event) => {
                const kind = event.target.value;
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
            >
              <NativeSelectOption value="none">Automatic</NativeSelectOption>
              <NativeSelectOption value="manual">Manual</NativeSelectOption>
              {source?.libraryMetrics.length || definition.upperLimit?.kind === 'library' ? (
                <NativeSelectOption value="library">Library metric</NativeSelectOption>
              ) : null}
            </NativeSelect>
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
              <NativeSelect
                id="gauge-upper-limit-metric"
                value={definition.upperLimit.libraryMetricId}
                onChange={(event) =>
                  void commit({
                    ...definition,
                    upperLimit: {
                      kind: 'library',
                      libraryMetricId: event.target.value,
                    },
                  })
                }
              >
                {source?.libraryMetrics.map((metric) => (
                  <NativeSelectOption key={metric.id} value={metric.id}>
                    {metric.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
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
            value={definition.limit ?? 20}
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
            value={definition.limit ?? 20}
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
      <NativeSelect
        value={value}
        onChange={(event) => void onChange(event.target.value as ComparisonMode)}
      >
        <NativeSelectOption value="none">None</NativeSelectOption>
        <NativeSelectOption value="previousPeriod">Previous period</NativeSelectOption>
        <NativeSelectOption value="previousYear">Previous year</NativeSelectOption>
      </NativeSelect>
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
  const defaultName = fields.find((field) => field.id === value?.fieldId)?.label ?? '';
  return (
    <div className="flex flex-col gap-1.5">
      <div ref={row} className="flex items-end gap-0.5">
        <div className="min-w-0 flex-1">
          <FieldPicker
            label={label}
            anchor={row}
            value={value?.fieldId ?? ''}
            fields={[{ id: '', label: 'None' }, ...fields]}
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
                  customized: Boolean(value.userDefinedName),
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
  value: number;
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
      <NativeSelect
        id="bar-color-by"
        value={value}
        onChange={(event) => void onChange(event.target.value as BarColorBy)}
      >
        <NativeSelectOption value="series">Metric</NativeSelectOption>
        <NativeSelectOption value="category">Bar</NativeSelectOption>
      </NativeSelect>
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
      <NativeSelect
        value={value}
        onChange={(event) => void onChange(event.target.value as 'asc' | 'desc')}
      >
        <NativeSelectOption value="desc">Highest first</NativeSelectOption>
        <NativeSelectOption value="asc">Lowest first</NativeSelectOption>
      </NativeSelect>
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

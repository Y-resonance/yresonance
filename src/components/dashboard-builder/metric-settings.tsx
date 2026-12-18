import { Link } from '@tanstack/react-router';
import { NumberSetting } from './appearance-settings';
import { FieldList } from './field-list';
import { type SourceDescription, aggregations } from './shared';
import {
  type WidgetDefinition,
  type WidgetMetric,
  type ComboMetric,
  type Aggregation,
} from '#/domain/schema';
import { comboAxisFor } from '#/domain/widget-editing';
import { MetricFormatSelect } from '#/components/metric-format-select';
import {
  expressionMetricName,
  metricDataType,
  usesMetricFormatOverride,
} from '#/domain/query-result';
import { type LibraryMetricDraft, MetricFormulaDialog } from '#/components/metric-formula-dialog';
import { useState } from 'react';
import { Field, FieldLabel } from '#/components/ui/field';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '#/components/ui/select';
import { Tooltip, TooltipTrigger, TooltipContent } from '#/components/ui/tooltip';
import { CircleHelpIcon, Trash2Icon, PlusIcon } from 'lucide-react';
import { Button } from '#/components/ui/button';
import { NativeSelect, NativeSelectOption } from '#/components/ui/native-select';
import { Input } from '#/components/ui/input';
import { Switch } from '#/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group';
import { type QuerySettingsProps } from './shared';
import {
  fieldChoices,
  axisLabel,
  aggregationIcons,
  aggregationLabel,
  aggregationDescriptions,
  FieldPicker,
  EditFormulaButton,
  formulaFieldId,
} from './field-picker';
import {
  FieldRow,
  PanelSetting,
  FieldNameInput,
  showsFieldNames,
  useFieldRowAnchor,
} from './field-row';

export function MetricSettings({
  definition,
  fields,
  source,
  commit,
  dashboardId,
  onEditCalculatedField,
}: Omit<QuerySettingsProps, 'commit'> & {
  dashboardId: string;
  source?: SourceDescription;
  commit: (definition: WidgetDefinition, libraryMetric?: LibraryMetricDraft) => Promise<boolean>;
  onEditCalculatedField: (fieldId: string) => void;
}) {
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [editedIndex, setEditedIndex] = useState<number>();
  // One metric at a time shows its name and formatting panel, so the list stays scannable.
  const [openIndex, setOpenIndex] = useState<number>();
  const named = showsFieldNames(definition.type);
  const choices = [
    ...fieldChoices(
      fields.filter((field) => field.role === 'metric'),
      'Fields',
    ),
    ...(source?.libraryMetrics ?? []).map((item) => ({
      id: item.id,
      label: item.name,
      group: 'Metric library',
      prefix: 'fx',
    })),
  ];
  const metrics =
    'metric' in definition
      ? [definition.metric]
      : 'metrics' in definition
        ? definition.metrics
        : [];
  if (!metrics.length) return null;
  // Auto formats can change at the source between edits. Axis validation uses the stored types.
  function currentFormat(metric: ComboMetric): ComboMetric {
    if (metric.source.kind === 'expression' || usesMetricFormatOverride(metric)) return metric;
    const { source: ref } = metric;
    const automatic =
      ref.kind === 'field'
        ? metricFor(ref.fieldId, ref.aggregation)
        : metricFor(ref.libraryMetricId);
    return { ...metric, dataType: automatic.dataType, overrideDataType: false };
  }
  function alignComboAxes(previous: ComboMetric[], current: ComboMetric[]) {
    // With two units each needs its own axis. Anchor an unchanged metric so a source
    // change moves the affected series. Three or more units still fail validation.
    if (new Set(current.map((metric) => metric.dataType)).size !== 2) return current;
    const anchor =
      current.find((metric, i) => metric.dataType === previous[i]?.dataType) ?? current[0]!;
    const other = anchor.axis === 'left' ? 'right' : 'left';
    return current.map((metric): ComboMetric => ({
      ...metric,
      axis: metric.dataType === anchor.dataType ? anchor.axis : other,
    }));
  }
  function update(index: number, nextMetric: WidgetMetric) {
    if ('metric' in definition) return commit({ ...definition, metric: nextMetric });
    if (definition.type === 'combo') {
      const edited = definition.metrics.map((item, i) =>
        i === index ? { ...nextMetric, mark: item.mark, axis: item.axis } : item,
      );
      return commit({
        ...definition,
        metrics: alignComboAxes(definition.metrics, edited.map(currentFormat)),
      });
    }
    if ('metrics' in definition)
      return commit({
        ...definition,
        metrics: definition.metrics.map((item, itemIndex) =>
          itemIndex === index ? nextMetric : item,
        ),
      });
    return Promise.resolve(false);
  }
  function addMetric(next: WidgetMetric, libraryMetric?: LibraryMetricDraft) {
    if ('metric' in definition) return commit({ ...definition, metric: next }, libraryMetric);
    if (definition.type === 'combo') {
      const current = definition.metrics.map(currentFormat);
      return commit(
        {
          ...definition,
          metrics: alignComboAxes(definition.metrics, [
            ...current,
            { ...next, mark: 'line', axis: comboAxisFor(current, next.dataType) },
          ]),
        },
        libraryMetric,
      );
    }
    if ('metrics' in definition)
      return commit({ ...definition, metrics: [...definition.metrics, next] }, libraryMetric);
    return Promise.resolve(false);
  }
  function reorderMetrics(order: number[]) {
    if (!('metrics' in definition)) return;
    setOpenIndex(undefined);
    if (definition.type === 'combo') {
      void commit({ ...definition, metrics: order.map((i) => definition.metrics[i]!) });
      return;
    }
    const metrics = order.map((i) => definition.metrics[i]!);
    if (definition.type === 'table') {
      // Saved metric sorts refer to positions, so they must follow their columns.
      const sort = definition.sort?.map((rule) =>
        rule.target.kind === 'metric' && rule.target.index < order.length
          ? { ...rule, target: { ...rule.target, index: order.indexOf(rule.target.index) } }
          : rule,
      );
      void commit({ ...definition, metrics, sort });
    } else void commit({ ...definition, metrics });
  }
  function removeMetric(index: number) {
    // Indexes shift after a removal, so an open panel would jump to another metric.
    setOpenIndex(undefined);
    const keep = (_: unknown, itemIndex: number) => itemIndex !== index;
    if (definition.type === 'combo')
      return commit({ ...definition, metrics: definition.metrics.filter(keep) });
    if ('metrics' in definition)
      return commit({ ...definition, metrics: definition.metrics.filter(keep) });
    return Promise.resolve(false);
  }
  function metricFor(id: string, aggregation?: Aggregation): WidgetMetric {
    const library = source?.libraryMetrics.find((item) => item.id === id);
    const field = fields.find((item) => item.id === id);
    return {
      source: library
        ? { kind: 'library', libraryMetricId: id }
        : {
            kind: 'field',
            fieldId: id,
            aggregation: aggregation ?? field?.defaultAggregation ?? 'sum',
          },
      overrideDataType: false,
      dataType: metricDataType(
        field?.semanticType ?? library?.semanticType ?? 'count',
        library ? undefined : (aggregation ?? field?.defaultAggregation ?? 'sum'),
      ),
    };
  }
  return (
    <>
      <Field>
        <div className="flex items-center gap-2">
          <FieldLabel>{axisLabel('metric', definition.type, metrics.length > 1)}</FieldLabel>
          {definition.type === 'scorecard' && (
            <Link
              to="/docs/$"
              params={{ _splat: 'dashboards/scorecards' }}
              hash="aggregation"
              aria-label="How scorecard aggregation works"
              className="text-muted-foreground hover:text-foreground"
            >
              <CircleHelpIcon className="size-4" />
            </Link>
          )}
        </div>
        <FieldList key={metrics.length} label="metric" onReorder={reorderMetrics}>
          {metrics.map((metric, index) => {
            const value =
              metric.source.kind === 'field'
                ? metric.source.fieldId
                : metric.source.kind === 'library'
                  ? metric.source.libraryMetricId
                  : `expression:${index}`;
            const metricChoices =
              metric.source.kind === 'expression'
                ? [
                    {
                      id: value,
                      label: metric.userDefinedName ?? expressionMetricName,
                      group: 'Chart metrics',
                      prefix: 'fx',
                    },
                    ...choices,
                  ]
                : choices;
            const defaultName =
              metric.source.kind === 'expression'
                ? expressionMetricName
                : (choices.find((choice) => choice.id === value)?.label ?? value);
            // A name that only repeats the default is no custom name, so it neither shows as one
            // nor moves to another field.
            const customName =
              metric.userDefinedName && metric.userDefinedName !== defaultName
                ? metric.userDefinedName
                : undefined;
            const open = openIndex === index;
            const expression = metric.source.kind === 'expression';
            const overridden = !expression && usesMetricFormatOverride(metric);
            const automatic = expression
              ? undefined
              : metricFor(
                  value,
                  metric.source.kind === 'field' ? metric.source.aggregation : undefined,
                ).dataType;
            const calculatedFieldId = formulaFieldId(fields, value);
            return (
              <FieldRow
                key={`${value}-${index}`}
                tone="metric"
                leadClassName="w-28"
                lead={
                  metric.source.kind === 'field' ? (
                    <AggregationSelect
                      index={index}
                      value={metric.source.aggregation}
                      onChange={(aggregation) =>
                        void update(index, {
                          ...metric,
                          ...(!overridden && metricFor(value, aggregation)),
                          source: { kind: 'field', fieldId: value, aggregation },
                        })
                      }
                    />
                  ) : (
                    <FormulaLead
                      label={metric.source.kind === 'expression' ? 'Formula' : 'Library'}
                      edit={
                        metric.source.kind === 'expression'
                          ? {
                              label: `Edit formula for metric ${index + 1}`,
                              onEdit: () => setEditedIndex(index),
                            }
                          : undefined
                      }
                    />
                  )
                }
                picker={{
                  label: `Metric${metrics.length > 1 ? ` ${index + 1}` : ''}`,
                  value,
                  fields: metricChoices,
                  customName: customName ? { name: customName, defaultName } : undefined,
                  onCreate: { label: 'Add custom metric', action: () => setFormulaOpen(true) },
                  onChange: (id) => {
                    if (id === value) return;
                    // The custom name belongs to the chart's column, so it survives a new field,
                    // even when it happens to match the field it was on.
                    const next = metricFor(id);
                    void update(
                      index,
                      metric.userDefinedName
                        ? { ...next, userDefinedName: metric.userDefinedName }
                        : next,
                    );
                  },
                }}
                action={
                  calculatedFieldId ? (
                    <EditFormulaButton
                      label={`Edit formula for metric ${index + 1}`}
                      onClick={() => onEditCalculatedField(calculatedFieldId)}
                    />
                  ) : undefined
                }
                settings={{
                  label: `Customize metric ${index + 1}`,
                  tone: 'metric',
                  open,
                  onToggle: () => setOpenIndex(open ? undefined : index),
                  customized: Boolean(
                    overridden || customName || (definition.type === 'table' && formatted(metric)),
                  ),
                }}
                remove={
                  'metrics' in definition && definition.metrics.length > 1
                    ? {
                        label: `Remove metric ${index + 1}`,
                        onRemove: () => void removeMetric(index),
                      }
                    : undefined
                }
              >
                {definition.type === 'combo' ? (
                  <ComboMetricSettings
                    index={index}
                    metric={definition.metrics[index]!}
                    onChange={(next) =>
                      void commit({
                        ...definition,
                        metrics: definition.metrics.map((item, itemIndex) =>
                          itemIndex === index ? next : item,
                        ),
                      })
                    }
                  />
                ) : null}
                {open && named ? (
                  <FieldNameInput
                    label={`Name for metric ${index + 1}`}
                    name={metric.userDefinedName}
                    defaultName={defaultName}
                    chartType={definition.type}
                    role="metric"
                    onCommit={(userDefinedName) =>
                      void update(index, { ...metric, userDefinedName })
                    }
                  />
                ) : null}
                {open ? (
                  <PanelSetting label="Format">
                    <MetricFormatSelect
                      label={`Format for metric ${index + 1}`}
                      value={expression || overridden ? metric.dataType : 'auto'}
                      automatic={automatic}
                      onChange={(dataType, auto) =>
                        void update(index, {
                          ...metric,
                          dataType,
                          overrideDataType: expression ? undefined : !auto,
                        })
                      }
                    />
                  </PanelSetting>
                ) : null}
                {open && definition.type === 'table' ? (
                  <PanelSetting label="Min width px">
                    <NumberSetting
                      label={`Minimum width for metric ${index + 1}`}
                      value={metric.columnWidth}
                      inherited="Auto"
                      min={48}
                      max={640}
                      onChange={(columnWidth) => void update(index, { ...metric, columnWidth })}
                    />
                  </PanelSetting>
                ) : null}
                {open && definition.type === 'table' ? (
                  <ConditionalFormatSettings
                    metric={metric}
                    metricLabel={`metric ${index + 1}`}
                    onChange={async (next) => {
                      await update(index, next);
                    }}
                  />
                ) : null}
              </FieldRow>
            );
          })}
        </FieldList>
        {'metrics' in definition ? (
          <FieldPicker
            appearance="add"
            label="Add metric"
            tone="metric"
            value=""
            fields={choices}
            onCreate={{ label: 'Add custom metric', action: () => setFormulaOpen(true) }}
            onChange={(id) => void addMetric(metricFor(id))}
          />
        ) : null}
      </Field>
      <MetricFormulaDialog
        open={formulaOpen || editedIndex !== undefined}
        onOpenChange={(next) => {
          if (next) return;
          setFormulaOpen(false);
          setEditedIndex(undefined);
        }}
        dashboardId={dashboardId}
        source={source}
        metric={editedIndex === undefined ? undefined : metrics[editedIndex]}
        onSave={(next, libraryMetric) =>
          editedIndex === undefined ? addMetric(next, libraryMetric) : update(editedIndex, next)
        }
      />
    </>
  );
}

function ComboMetricSettings({
  index,
  metric,
  onChange,
}: {
  index: number;
  metric: ComboMetric;
  onChange: (metric: ComboMetric) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1">
      <NativeSelect
        className="w-full"
        size="sm"
        aria-label={`Chart type for metric ${index + 1}`}
        value={metric.mark}
        onChange={(event) =>
          onChange({ ...metric, mark: event.target.value as ComboMetric['mark'] })
        }
      >
        <NativeSelectOption value="bar">Bars</NativeSelectOption>
        <NativeSelectOption value="line">Line</NativeSelectOption>
      </NativeSelect>
      <NativeSelect
        className="w-full"
        size="sm"
        aria-label={`Axis for metric ${index + 1}`}
        value={metric.axis}
        onChange={(event) =>
          onChange({ ...metric, axis: event.target.value as ComboMetric['axis'] })
        }
      >
        <NativeSelectOption value="left">Left axis</NativeSelectOption>
        <NativeSelectOption value="right">Right axis</NativeSelectOption>
      </NativeSelect>
    </div>
  );
}

type ConditionalFormat = NonNullable<WidgetMetric['conditionalFormat']>;
type ColorScale = NonNullable<WidgetMetric['colorScale']>;

function formatted(metric: WidgetMetric) {
  return Boolean(
    metric.columnWidth ||
    metric.conditionalFormat?.length ||
    metric.colorScale ||
    metric.displayFormat?.radix !== undefined ||
    metric.displayFormat?.fixedDecimals,
  );
}

// The fixed lead slot of a metric row: how a field is aggregated.
function AggregationSelect({
  index,
  value,
  onChange,
}: {
  index: number;
  value: Aggregation;
  onChange: (aggregation: Aggregation) => void;
}) {
  const anchor = useFieldRowAnchor();
  return (
    <Select
      value={value}
      onValueChange={(aggregation) => {
        if (aggregation) onChange(aggregation);
      }}
    >
      <SelectTrigger
        aria-label={`Aggregation for metric ${index + 1}`}
        className="w-full border-r-0"
        variant="embedded"
      >
        <SelectValue>
          {(aggregation: Aggregation | null) => {
            if (!aggregation) return null;
            const Icon = aggregationIcons[aggregation];
            return (
              <>
                <Icon />
                {aggregationLabel(aggregation)}
              </>
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        className="min-w-40"
        align="start"
        alignItemWithTrigger={false}
        anchor={anchor}
      >
        <SelectGroup>
          {aggregations.map((item) => {
            const Icon = aggregationIcons[item];
            return (
              <Tooltip key={item}>
                <TooltipTrigger render={<SelectItem className="pr-16" value={item} />}>
                  <Icon />
                  <span>{aggregationLabel(item)}</span>
                  <CircleHelpIcon
                    data-slot="aggregation-help"
                    className="absolute right-8"
                    aria-hidden="true"
                  />
                </TooltipTrigger>
                <TooltipContent side="right">{aggregationDescriptions[item]}</TooltipContent>
              </Tooltip>
            );
          })}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

// The lead slot of a formula metric. A chart's own formula opens its editor from here.
function FormulaLead({
  label,
  edit,
}: {
  label: string;
  edit?: { label: string; onEdit: () => void };
}) {
  const content = (
    <>
      <span className="font-mono font-semibold">fx</span>
      <span className="text-muted-foreground">{label}</span>
    </>
  );
  if (!edit) return <span className="flex items-center gap-1.5 pl-2 text-xs">{content}</span>;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            aria-label={edit.label}
            className="h-full justify-start gap-1.5 rounded-none pl-2 text-xs font-normal hover:bg-metric/15"
            onClick={edit.onEdit}
          />
        }
      >
        {content}
      </TooltipTrigger>
      <TooltipContent>Edit formula</TooltipContent>
    </Tooltip>
  );
}

const formattingStyles = [
  { value: 'rules', label: 'Rules' },
  { value: 'heatmap', label: 'Heatmap' },
  { value: 'bar', label: 'Bar' },
] as const;

// A metric is formatted by threshold rules or by a scale over its values, never both.
function ConditionalFormatSettings({
  metric,
  metricLabel,
  onChange,
}: {
  metric: WidgetMetric;
  metricLabel: string;
  onChange: (metric: WidgetMetric) => Promise<void>;
}) {
  const rules = metric.conditionalFormat ?? [];
  const scale = metric.colorScale;
  const setRules = (next: ConditionalFormat) =>
    onChange({ ...metric, conditionalFormat: next.length ? next : undefined });
  const update = (index: number, rule: ConditionalFormat[number]) =>
    setRules(rules.map((item, itemIndex) => (itemIndex === index ? rule : item)));
  const setScale = (next: ColorScale) =>
    onChange({ ...metric, conditionalFormat: undefined, colorScale: next });
  return (
    <>
      <DecimalSettings metric={metric} metricLabel={metricLabel} onChange={onChange} />
      <ToggleGroup
        aria-label={`Formatting style for ${metricLabel}`}
        variant="outline"
        size="sm"
        spacing={0}
        value={[scale?.style ?? 'rules']}
        onValueChange={([style]) => {
          // Pressing the active style again sends no value; it stays selected.
          if (!style) return;
          void (style === 'heatmap' || style === 'bar'
            ? setScale({ ...scale, style, color: scale?.color ?? 'positive' })
            : onChange({ ...metric, colorScale: undefined }));
        }}
      >
        {formattingStyles.map((style) => (
          <ToggleGroupItem key={style.value} value={style.value}>
            {style.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {scale ? (
        <div className="flex items-center gap-3">
          <NativeSelect
            aria-label={`Scale color for ${metricLabel}`}
            value={scale.color}
            onChange={(event) =>
              void setScale({ ...scale, color: event.target.value as ColorScale['color'] })
            }
          >
            <SemanticColorOptions />
          </NativeSelect>
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={scale.invert ?? false}
              onCheckedChange={(invert) => void setScale({ ...scale, invert: invert || undefined })}
            />
            Lower is better
          </label>
        </div>
      ) : null}
      {rules.map((rule, index) => (
        <div
          key={index}
          // Compact controls so a full rule fits the sidebar beside the editor's indent.
          className="grid grid-cols-[5.5rem_minmax(0,1fr)_5.75rem_auto] items-center gap-1 [&_[data-slot=native-select-icon]]:right-1.5 [&_input]:px-2 [&_input]:text-xs [&_select]:pr-6 [&_select]:pl-2 [&_select]:text-xs"
        >
          <NativeSelect
            aria-label={`Rule ${index + 1} comparator`}
            value={rule.comparator}
            onChange={(event) => {
              const comparator = event.target.value;
              void update(
                index,
                comparator === 'between'
                  ? { comparator, min: 0, max: 100, color: rule.color }
                  : {
                      comparator: comparator as 'gt' | 'lt' | 'gte' | 'lte',
                      value: 'value' in rule ? rule.value : rule.min,
                      color: rule.color,
                    },
              );
            }}
          >
            <NativeSelectOption value="gt">&gt;</NativeSelectOption>
            <NativeSelectOption value="gte">≥</NativeSelectOption>
            <NativeSelectOption value="lt">&lt;</NativeSelectOption>
            <NativeSelectOption value="lte">≤</NativeSelectOption>
            <NativeSelectOption value="between">Between</NativeSelectOption>
          </NativeSelect>
          <ThresholdInputs rule={rule} onChange={(next) => update(index, next)} />
          <NativeSelect
            aria-label={`Rule ${index + 1} color`}
            value={rule.color}
            onChange={(event) =>
              void update(index, {
                ...rule,
                color: event.target.value as ConditionalFormat[number]['color'],
              })
            }
          >
            <SemanticColorOptions />
          </NativeSelect>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Remove rule ${index + 1}`}
            onClick={() => void setRules(rules.filter((_, itemIndex) => itemIndex !== index))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
      {scale ? null : (
        <Button
          variant="ghost"
          size="xs"
          className="justify-self-start"
          onClick={() =>
            void setRules([...rules, { comparator: 'gte', value: 0, color: 'positive' }])
          }
        >
          <PlusIcon data-icon="inline-start" /> Add rule
        </Button>
      )}
    </>
  );
}

// Decimal places of the metric's values, and whether trailing zeroes stay (0.10 % instead of 0.1 %).
function DecimalSettings({
  metric,
  metricLabel,
  onChange,
}: {
  metric: WidgetMetric;
  metricLabel: string;
  onChange: (metric: WidgetMetric) => Promise<void>;
}) {
  const format = metric.displayFormat;
  const setFormat = (next: NonNullable<WidgetMetric['displayFormat']>) => {
    const cleaned = {
      ...(next.radix === undefined ? {} : { radix: next.radix }),
      ...(next.fixedDecimals ? { fixedDecimals: true } : {}),
    };
    return onChange({
      ...metric,
      displayFormat: Object.keys(cleaned).length ? cleaned : undefined,
    });
  };
  return (
    <div className="flex items-center gap-3">
      <label className="flex items-center gap-2 text-sm">
        Decimals
        <Input
          key={format?.radix ?? 'default'}
          aria-label={`Decimals for ${metricLabel}`}
          className="w-16"
          type="number"
          min={0}
          max={10}
          placeholder="2"
          defaultValue={format?.radix}
          onBlur={(event) => {
            const input = event.currentTarget.value.trim();
            const radix =
              input === '' ? undefined : Math.min(10, Math.max(0, Math.round(Number(input))));
            event.currentTarget.value = radix === undefined ? '' : String(radix);
            if (radix !== format?.radix) void setFormat({ ...format, radix });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <Switch
          aria-label={`Keep trailing zeros for ${metricLabel}`}
          checked={format?.fixedDecimals ?? false}
          onCheckedChange={(fixedDecimals) => void setFormat({ ...format, fixedDecimals })}
        />
        Keep zeros
      </label>
    </div>
  );
}

function SemanticColorOptions() {
  return (
    <>
      <NativeSelectOption value="positive">Positive</NativeSelectOption>
      <NativeSelectOption value="warning">Warning</NativeSelectOption>
      <NativeSelectOption value="negative">Negative</NativeSelectOption>
      <NativeSelectOption value="neutral">Neutral</NativeSelectOption>
    </>
  );
}

function ThresholdInputs({
  rule,
  onChange,
}: {
  rule: ConditionalFormat[number];
  onChange: (rule: ConditionalFormat[number]) => Promise<void>;
}) {
  if (rule.comparator === 'between')
    return (
      <div className="flex gap-1">
        <Input
          aria-label="Minimum"
          type="number"
          defaultValue={rule.min}
          onBlur={(event) => void onChange({ ...rule, min: Number(event.currentTarget.value) })}
        />
        <Input
          aria-label="Maximum"
          type="number"
          defaultValue={rule.max}
          onBlur={(event) => void onChange({ ...rule, max: Number(event.currentTarget.value) })}
        />
      </div>
    );
  return (
    <Input
      aria-label="Threshold"
      type="number"
      defaultValue={rule.value}
      onBlur={(event) => void onChange({ ...rule, value: Number(event.currentTarget.value) })}
    />
  );
}

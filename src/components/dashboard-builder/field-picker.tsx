import { useCommandState } from 'cmdk';
import type { ReactElement } from 'react';
import { type Aggregation, type SemanticType, type WidgetDefinition } from '#/domain/schema';
import {
  type LucideIcon,
  SigmaIcon,
  CircleDivideIcon,
  HashIcon,
  FingerprintIcon,
  ArrowDownToLineIcon,
  ArrowUpToLineIcon,
  AlignCenterVerticalIcon,
  ActivityIcon,
  ChartScatterIcon,
  SquareFunctionIcon,
  PlusIcon,
  ChevronsUpDownIcon,
  PencilLineIcon,
} from 'lucide-react';
import { type SourceField } from './shared';
import { Tooltip, TooltipTrigger, TooltipContent } from '#/components/ui/tooltip';
import { Button } from '#/components/ui/button';
import { useState, type RefObject } from 'react';
import { Field, FieldLabel } from '#/components/ui/field';
import { cn } from '#/lib/utils';
import { Popover, PopoverTrigger, PopoverContent } from '#/components/ui/popover';
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from '#/components/ui/command';

const aggregationLabels: Record<Aggregation, string> = {
  sum: 'SUM',
  average: 'AVG',
  count: 'COUNT',
  countDistinct: 'COUNTD',
  min: 'MIN',
  max: 'MAX',
  median: 'MEDIAN',
  standardDeviation: 'STDDEV',
  variance: 'VAR',
};

export const aggregationIcons: Record<Aggregation, LucideIcon> = {
  sum: SigmaIcon,
  average: CircleDivideIcon,
  count: HashIcon,
  countDistinct: FingerprintIcon,
  min: ArrowDownToLineIcon,
  max: ArrowUpToLineIcon,
  median: AlignCenterVerticalIcon,
  standardDeviation: ActivityIcon,
  variance: ChartScatterIcon,
};

export const aggregationDescriptions: Record<Aggregation, string> = {
  sum: 'Adds all non-null values in each group.',
  average: 'Returns the arithmetic mean of all non-null values.',
  count: 'Counts rows where this field is not null.',
  countDistinct: 'Counts unique non-null values.',
  min: 'Returns the smallest non-null value.',
  max: 'Returns the largest non-null value.',
  median: 'Returns the middle non-null value after sorting.',
  standardDeviation: 'Measures spread using the sample standard deviation.',
  variance: 'Measures squared spread using the sample variance.',
};

export function aggregationLabel(aggregation: Aggregation) {
  return aggregationLabels[aggregation];
}

function fieldTypePrefix(type: SemanticType) {
  if (type === 'date') return 'DATE';
  if (type === 'text') return 'ABC';
  if (type === 'id') return 'ID';
  return '123';
}

/** Calculated fields carry a formula, so they read as fx instead of their value type. */
function fieldPrefix(field: SourceField) {
  return 'expression' in field ? 'fx' : fieldTypePrefix(field.semanticType);
}

export function fieldChoices(fields: SourceField[], group?: string) {
  return fields.map((field) => ({
    id: field.id,
    label: field.label,
    group,
    prefix: fieldPrefix(field),
    help: [field.description, 'expression' in field ? field.expression : undefined]
      .filter(Boolean)
      .join('\n'),
  }));
}

/** Returns the id back when it points at a calculated field, so callers can offer an edit. */
export function formulaFieldId(fields: SourceField[], fieldId: string) {
  const field = fields.find((item) => item.id === fieldId);
  return field && 'expression' in field ? field.id : undefined;
}

/** A small button inside a field pill that opens a calculated field's formula. */
export function EditFormulaButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick} />}
      >
        <SquareFunctionIcon />
      </TooltipTrigger>
      <TooltipContent>Edit formula</TooltipContent>
    </Tooltip>
  );
}

/**
 * Marks a field shown under a custom name. Hovering it shows the name the field would show
 * otherwise. It sits inside the picker trigger, so it is a span, not a button.
 */
function CustomNameMarker({ defaultName }: { defaultName: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={`renamed from ${defaultName}`}
            className="inline-flex shrink-0 text-muted-foreground"
          />
        }
      >
        <PencilLineIcon className="size-3" />
      </TooltipTrigger>
      <TooltipContent>{defaultName}</TooltipContent>
    </Tooltip>
  );
}

export function axisLabel(
  role: 'dimension' | 'metric',
  type: WidgetDefinition['type'],
  plural: boolean,
) {
  const label = `${role === 'dimension' ? 'Dimension' : 'Metric'}${plural ? 's' : ''}`;
  if (type === 'line' || type === 'bar')
    return `${label} · ${role === 'dimension' ? 'X' : 'Y'} axis`;
  // Combo metrics pick their own axis per row.
  if (type === 'combo' && role === 'dimension') return `${label} · X axis`;
  return label;
}

export interface FieldPickerProps {
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  label: string;
  value: string;
  fields: Array<{ id: string; label: string; group?: string; prefix?: string; help?: string }>;
  onChange: (value: string) => void;
  appearance?: 'default' | 'assignment' | 'embedded' | 'add';
  tone?: 'dimension' | 'metric';
  prefix?: string;
  onCreate?: { label: string; action: () => void };
  /** Shown in italics with a marker instead of the field's own label. */
  customName?: { name: string; defaultName: string };
  /** Positions and sizes the dropdown against this element instead of the trigger. */
  anchor?: RefObject<HTMLElement | null>;
}

export function FieldPicker({
  label,
  value,
  fields,
  onChange,
  appearance = 'default',
  tone,
  prefix,
  onCreate,
  customName,
  anchor,
  ...validation
}: FieldPickerProps) {
  const [open, setOpen] = useState(false);
  const selected = fields.find((field) => field.id === value);
  const groups = [...new Set(fields.map((field) => field.group ?? ''))];
  const compact = appearance !== 'default';
  return (
    <Field className={cn(compact && 'min-w-0 gap-0', appearance === 'embedded' && 'flex-1')}>
      <FieldLabel className={cn(compact && 'sr-only')}>{label}</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <FieldHelp help={appearance === 'embedded' ? undefined : selected?.help}>
          <PopoverTrigger
            render={
              <Button
                {...validation}
                aria-description={
                  appearance === 'embedded' ? selected?.help || undefined : undefined
                }
                variant={appearance === 'default' || appearance === 'add' ? 'outline' : 'ghost'}
                className={cn(
                  'w-full font-normal',
                  appearance === 'default' && 'justify-between',
                  appearance === 'assignment' &&
                    'h-7 justify-start overflow-hidden rounded-full p-0',
                  appearance === 'assignment' &&
                    tone === 'dimension' &&
                    'border border-dimension/40 bg-dimension/10 hover:bg-dimension/15',
                  appearance === 'assignment' &&
                    tone === 'metric' &&
                    'border border-metric/40 bg-metric/10 hover:bg-metric/15',
                  appearance === 'embedded' &&
                    'h-full min-w-0 justify-start rounded-none bg-transparent px-2',
                  appearance === 'embedded' &&
                    (tone === 'dimension' ? 'hover:bg-dimension/10' : 'hover:bg-metric/10'),
                  appearance === 'add' &&
                    'h-7 justify-start rounded-full border-dashed text-muted-foreground',
                )}
              />
            }
          >
            {appearance === 'add' ? (
              <>
                <PlusIcon data-icon="inline-start" />
                {label}
              </>
            ) : (
              <>
                {appearance === 'assignment' && prefix ? (
                  <span
                    className={cn(
                      'flex h-full shrink-0 items-center border-r px-2 font-mono text-xs font-semibold text-muted-foreground',
                      tone === 'dimension' ? 'border-dimension/30' : 'border-metric/30',
                    )}
                  >
                    {prefix}
                  </span>
                ) : null}
                {customName ? (
                  <span
                    className={cn(
                      'flex min-w-0 items-center gap-1',
                      appearance === 'assignment' && 'px-2',
                    )}
                  >
                    <span className="truncate italic">{customName.name}</span>
                    <CustomNameMarker defaultName={customName.defaultName} />
                  </span>
                ) : (
                  <span className={cn('truncate', appearance === 'assignment' && 'px-2')}>
                    {selected?.label ?? `Select ${label.toLocaleLowerCase()}`}
                  </span>
                )}
                {appearance === 'default' ? (
                  <ChevronsUpDownIcon className="shrink-0 text-muted-foreground" />
                ) : null}
              </>
            )}
          </PopoverTrigger>
        </FieldHelp>
        <PopoverContent
          className="max-h-(--available-height) w-(--anchor-width) gap-0 p-0 data-[side=bottom]:flex-col-reverse"
          align="start"
          anchor={anchor}
        >
          <Command label={label}>
            <CommandInput placeholder={`Search ${label.toLocaleLowerCase()}...`} />
            <CommandList className={onCreate ? 'metric-scroll-shadows' : undefined}>
              <CommandEmpty>No matching field.</CommandEmpty>
              {groups.map((group) => (
                <CommandGroup key={group || 'fields'} heading={group || undefined}>
                  {fields
                    .filter((field) => (field.group ?? '') === group)
                    .map((field) => (
                      <OptionHelp
                        key={field.id || 'empty'}
                        value={`${field.label} ${field.id}`}
                        help={field.help}
                      >
                        <CommandItem
                          value={`${field.label} ${field.id}`}
                          className={cn(
                            tone && 'my-1 h-7 rounded-full border py-0',
                            tone === 'dimension' &&
                              'border-dimension/30 bg-dimension/10 data-selected:bg-dimension/20',
                            tone === 'metric' &&
                              'border-metric/30 bg-metric/10 data-selected:bg-metric/20',
                          )}
                          data-checked={field.id === value}
                          onSelect={() => {
                            onChange(field.id);
                            setOpen(false);
                          }}
                        >
                          {field.prefix ? (
                            <span className="w-10 shrink-0 font-mono text-xs font-semibold text-muted-foreground">
                              {field.prefix}
                            </span>
                          ) : null}
                          <span className="truncate">{field.label}</span>
                        </CommandItem>
                      </OptionHelp>
                    ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
          {onCreate ? (
            <Button
              variant="ghost"
              className="h-9 justify-start text-primary"
              onClick={() => {
                setOpen(false);
                onCreate.action();
              }}
            >
              <span aria-hidden="true" data-icon="inline-start" className="w-4 font-semibold">
                ƒx
              </span>
              {onCreate.label}
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
    </Field>
  );
}

// cmdk keeps DOM focus on the search input while arrow keys move the active option.
function OptionHelp({
  value,
  help,
  children,
}: {
  value: string;
  help?: string;
  children: ReactElement;
}) {
  const active = useCommandState((state) => state.value === value.trim());
  return (
    <FieldHelp help={help} active={active}>
      {children}
    </FieldHelp>
  );
}
export function FieldHelp({
  help,
  children,
  active,
}: {
  help?: string;
  children: ReactElement;
  active?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!help?.trim()) return children;
  return (
    <Tooltip open={active ?? open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={children}
        onFocusCapture={(event) => {
          if (event.target.matches(':focus-visible')) setOpen(true);
        }}
        onBlurCapture={() => setOpen(false)}
      />
      <TooltipContent side="left" className="pointer-events-none whitespace-pre-wrap break-words">
        {help}
      </TooltipContent>
    </Tooltip>
  );
}

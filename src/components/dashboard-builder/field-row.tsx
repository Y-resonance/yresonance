import { Children, createContext, useContext, useRef, type ReactNode, type RefObject } from 'react';
import { PaletteIcon, Trash2Icon } from 'lucide-react';
import { browserAnalytics } from '#/analytics/browser';
import { type WidgetDefinition } from '#/domain/schema';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Tooltip, TooltipTrigger, TooltipContent } from '#/components/ui/tooltip';
import { cn } from '#/lib/utils';
import { FieldHelp, FieldPicker, type FieldPickerProps } from './field-picker';

type Tone = 'dimension' | 'metric';

const pillTones: Record<Tone, string> = {
  dimension: 'border-dimension/40 bg-dimension/10',
  metric: 'border-metric/40 bg-metric/10',
};

const leadTones: Record<Tone, string> = {
  dimension: 'border-dimension/30',
  metric: 'border-metric/30',
};

// The whole row, so dropdowns opened from inside a pill span the full width of the sidebar.
const RowAnchor = createContext<RefObject<HTMLDivElement | null> | undefined>(undefined);

/** The element a dropdown inside a field row positions against. */
export function useFieldRowAnchor() {
  return useContext(RowAnchor);
}

/** Scorecards and gauges name their value in the card title, so their metric has no name to edit. */
export function showsFieldNames(type: WidgetDefinition['type']) {
  return type !== 'scorecard' && type !== 'gauge';
}

/**
 * A field assigned to a widget: a pill with a fixed-width lead slot (type, aggregation or formula)
 * and the field name, then fixed trailing slots for its settings and removal. Every row in a list
 * reserves the same slots, so names start and pills end at the same points. Children render below
 * as the row's indented sub-settings.
 */
export function FieldRow({
  tone,
  lead,
  leadClassName,
  picker,
  action,
  settings,
  remove,
  children,
}: {
  tone: Tone;
  lead: ReactNode;
  /** Fixed width of the lead slot, shared by every row of the list. */
  leadClassName: string;
  picker: Omit<FieldPickerProps, 'appearance' | 'tone'>;
  /** A small button inside the pill, after the name. */
  action?: ReactNode;
  /** Omitted where the field name never shows, which also drops both trailing slots. */
  settings?: SettingsToggleProps;
  remove?: { label: string; onRemove: () => void };
  children?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <div ref={row} className="flex items-center gap-0.5">
        <FieldHelp help={picker.fields.find((field) => field.id === picker.value)?.help}>
          <div
            data-field-pill
            className={cn(
              'flex h-7 min-w-0 flex-1 overflow-hidden rounded-full border',
              pillTones[tone],
            )}
          >
            <div
              className={cn(
                'flex shrink-0 items-stretch border-r [&>*]:flex-1',
                leadTones[tone],
                leadClassName,
              )}
            >
              <RowAnchor.Provider value={row}>{lead}</RowAnchor.Provider>
            </div>
            <FieldPicker appearance="embedded" tone={tone} anchor={row} {...picker} />
            {action ? <div className="flex shrink-0 items-center pr-1">{action}</div> : null}
          </div>
        </FieldHelp>
        {settings ? (
          <TrailingSlots settings={settings} remove={remove} />
        ) : remove ? (
          <RemoveButton {...remove} />
        ) : null}
      </div>
      <SubSettings tone={tone}>{children}</SubSettings>
    </div>
  );
}

/** The settings and remove slots beside a field. An absent action still takes its space. */
export function TrailingSlots({
  settings,
  remove,
}: {
  settings?: SettingsToggleProps;
  remove?: { label: string; onRemove: () => void };
}) {
  return (
    <div className="flex h-7 shrink-0 items-center">
      {settings ? <SettingsToggle {...settings} /> : <span className="size-6" />}
      {remove ? <RemoveButton {...remove} /> : <span className="size-6" />}
    </div>
  );
}

function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onRemove}>
      <Trash2Icon className="size-3.5" />
    </Button>
  );
}

/** The one indent every sub-setting of a field row uses. Renders nothing without content. */
export function SubSettings({ tone, children }: { tone: Tone; children?: ReactNode }) {
  if (!Children.toArray(children).length) return null;
  return (
    <div
      className={cn(
        'ml-1.5 grid gap-2 border-l-2 pl-2.5',
        tone === 'dimension' ? 'border-dimension/40' : 'border-metric/40',
      )}
    >
      {children}
    </div>
  );
}

interface SettingsToggleProps {
  label: string;
  tone: Tone;
  open: boolean;
  onToggle: () => void;
  /** Tinted while the field carries a custom setting, so it stands out while closed. */
  customized: boolean;
}

// Opens a field's panel: its name, date grouping or formatting.
function SettingsToggle({ label, tone, open, onToggle, customized }: SettingsToggleProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            aria-expanded={open}
            data-customized={customized || undefined}
            className={cn(
              customized &&
                (tone === 'metric'
                  ? 'bg-metric/10 text-metric hover:bg-metric/15 hover:text-metric'
                  : 'bg-dimension/10 text-dimension hover:bg-dimension/15 hover:text-dimension'),
              open && (tone === 'metric' ? 'ring-2 ring-metric/50' : 'ring-2 ring-dimension/50'),
            )}
            onClick={onToggle}
          />
        }
      >
        <PaletteIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>Customize</TooltipContent>
    </Tooltip>
  );
}

/** One labelled setting in a field's panel. Labels share a width so the controls line up. */
export function PanelSetting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="w-16 shrink-0">{label}</span>
      {children}
    </label>
  );
}

/**
 * The custom name of a metric or dimension in one chart. Empty restores the default, which shows
 * as the placeholder. Saves on blur or Enter.
 */
export function FieldNameInput({
  label,
  name,
  defaultName,
  chartType,
  role,
  onCommit,
}: {
  label: string;
  name: string | undefined;
  defaultName: string;
  chartType: WidgetDefinition['type'];
  role: Tone;
  onCommit: (name: string | undefined) => void;
}) {
  return (
    <PanelSetting label="Name">
      <Input
        key={name ?? ''}
        aria-label={label}
        className="h-7 flex-1"
        placeholder={defaultName}
        defaultValue={name}
        onBlur={(event) => {
          const next = event.currentTarget.value.trim() || undefined;
          event.currentTarget.value = next ?? '';
          if (next === name) return;
          browserAnalytics()?.capture('widget_field_renamed', {
            chart_type: chartType,
            role,
            action: next ? 'renamed' : 'reset',
          });
          onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </PanelSetting>
  );
}

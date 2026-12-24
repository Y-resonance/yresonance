import { SelectField } from '#/components/ui/select-field';
import { percentOptionLabel } from '#/domain/datasource-fields';
import type { WidgetMetric } from '#/domain/schema';

type Format = WidgetMetric['dataType'];

const labels = {
  number: 'Number',
  percent: 'Percent',
  currency: 'Currency',
  duration: 'Duration',
};

export function MetricFormatSelect({
  value,
  automatic,
  label,
  onChange,
}: {
  value: Format | 'auto';
  automatic?: Format;
  label: string;
  onChange: (format: Format, auto: boolean) => void;
}) {
  return (
    <SelectField
      className="w-full"
      aria-label={label}
      value={value}
      onValueChange={(selected) => {
        if (selected === 'auto' && automatic) onChange(automatic, true);
        else if (selected !== 'auto') onChange(selected, false);
      }}
      items={[
        ...(automatic ? [{ value: 'auto' as const, label: `Auto (${labels[automatic]})` }] : []),
        { value: 'number', label: labels.number },
        { value: 'percent', label: percentOptionLabel },
        { value: 'currency', label: labels.currency },
        { value: 'duration', label: 'Duration (seconds)' },
      ]}
    />
  );
}

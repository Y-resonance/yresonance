import { NativeSelect, NativeSelectOption } from '#/components/ui/native-select';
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
    <NativeSelect
      className="w-full"
      aria-label={label}
      value={value}
      onChange={(event) => {
        const selected = event.target.value;
        if (selected === 'auto' && automatic) onChange(automatic, true);
        else onChange(selected as Format, false);
      }}
    >
      {automatic && (
        <NativeSelectOption value="auto">Auto ({labels[automatic]})</NativeSelectOption>
      )}
      <NativeSelectOption value="number">Number</NativeSelectOption>
      <NativeSelectOption value="percent">{percentOptionLabel}</NativeSelectOption>
      <NativeSelectOption value="currency">Currency</NativeSelectOption>
      <NativeSelectOption value="duration">Duration (seconds)</NativeSelectOption>
    </NativeSelect>
  );
}

import { Combobox as ComboboxPrimitive } from '@base-ui/react/combobox';
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from './combobox';

export function SuggestionInput({
  items,
  value,
  onChange,
  ...props
}: {
  items: string[];
  value: string;
  onChange: (value: string) => void;
  id?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  placeholder?: string;
  required?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <Combobox
      items={items}
      inputValue={value}
      onInputValueChange={(next, { reason }) => {
        // Closing the popup otherwise restores the selected label over a typed prefix.
        if (reason === 'input-change' || reason === 'item-press') onChange(next);
      }}
    >
      <ComboboxInput {...props} showTrigger={false} className="min-w-0 flex-1" />
      <Suggestions />
    </Combobox>
  );
}

function Suggestions() {
  // A mounted popup hides sibling controls from assistive technology even when visually empty.
  const matches = ComboboxPrimitive.useFilteredItems<string>();
  if (!matches.length) return null;
  return (
    <ComboboxContent>
      <ComboboxList>
        {(item: string) => (
          <ComboboxItem key={item} value={item}>
            {item}
          </ComboboxItem>
        )}
      </ComboboxList>
    </ComboboxContent>
  );
}

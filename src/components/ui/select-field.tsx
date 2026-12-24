import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { cn } from '#/lib/utils';

export function SelectField<const T extends string>({
  value,
  items,
  onValueChange,
  disabled,
  className,
  ...trigger
}: {
  value: T;
  items: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
  onValueChange: (value: T) => void;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
  size?: 'sm' | 'default';
}) {
  return (
    <Select<T>
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectTrigger {...trigger} className={cn('w-full min-w-0', className)}>
        <SelectValue className="truncate" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

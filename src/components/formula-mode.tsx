import { SelectField } from '#/components/ui/select-field';
import { Field, FieldLabel } from '#/components/ui/field';
import type { SqlDialect } from '#/query/dialect';

export function FormulaModeSelect({
  dialect,
  native,
  onChange,
}: {
  dialect: SqlDialect;
  native: boolean;
  onChange: (native: boolean) => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor="formula-language">Formula language</FieldLabel>
      <SelectField
        id="formula-language"
        value={native ? 'native' : 'legacy'}
        onValueChange={(selected) => onChange(selected === 'native')}
        items={[
          { value: 'legacy', label: 'Portable formula' },
          { value: 'native', label: `${dialect} SQL` },
        ]}
      />
      {native ? (
        <p className="text-sm text-muted-foreground">
          Use {'{{canonical_field_name}}'} references. Validated by {dialect}.
        </p>
      ) : null}
    </Field>
  );
}

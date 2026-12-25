import { SquareFunctionIcon } from 'lucide-react';
import { cn } from '#/lib/utils';
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group';
import { Field, FieldTitle } from '#/components/ui/field';
import type { SqlDialect } from '#/query/dialect';

const dialectNames = { bigquery: 'BigQuery', clickhouse: 'ClickHouse', duckdb: 'DuckDB' };

export function FormulaModeToggle({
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
      <FieldTitle>Formula language</FieldTitle>
      <ToggleGroup
        aria-label="Formula language"
        variant="outline"
        spacing={0}
        value={[native ? 'native' : 'portable']}
        onValueChange={([value]) => {
          if (value) onChange(value === 'native');
        }}
      >
        <ToggleGroupItem value="native">
          <img
            alt=""
            src={`/analytics-backends/${dialect}.svg`}
            className={cn(
              'size-4',
              !native && 'opacity-70 grayscale',
              native && dialect === 'clickhouse' && 'filter-[sepia(1)_saturate(8)]',
            )}
          />
          {dialectNames[dialect]} SQL
        </ToggleGroupItem>
        <ToggleGroupItem value="portable">
          <SquareFunctionIcon
            aria-hidden
            className={native ? 'text-muted-foreground' : 'text-primary'}
          />
          Portable formula
        </ToggleGroupItem>
      </ToggleGroup>
      {native ? (
        <p className="text-sm text-muted-foreground">Use {'{{}}'} to reference fields.</p>
      ) : null}
    </Field>
  );
}

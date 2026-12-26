import { aggregationSchema, semanticTypeSchema } from '#/domain/schema';
import { slug, type Definitions } from '#/domain/metric-catalogue';
import { semanticTypeLabel } from '#/domain/datasource-fields';
import { Input } from './ui/input';
import { Button } from './ui/button';
import { SelectField } from './ui/select-field';
import { Trash2Icon } from 'lucide-react';

const unchanged = { value: '' as const, label: 'Unchanged' };
const formats = ['count', 'ratio', 'currency', 'duration'] as const;
const formatItems = formats.map((value) => ({
  value,
  label: value === 'count' ? 'Number' : semanticTypeLabel(value),
}));

export function MetricInputs({
  metric,
  onChange,
}: {
  metric: Definitions['metrics'][number];
  onChange: (metric: Definitions['metrics'][number]) => void;
}) {
  return (
    <div className="grid grow gap-2 sm:grid-cols-3">
      <Input
        aria-label="Metric name"
        placeholder="Metric name"
        value={metric.name}
        onChange={(e) =>
          onChange({
            ...metric,
            name: e.target.value,
            canonicalName:
              slug(metric.name) === metric.canonicalName
                ? slug(e.target.value)
                : metric.canonicalName,
          })
        }
      />
      <SelectField
        aria-label="Metric format"
        value={metric.semanticType}
        items={formatItems}
        onValueChange={(semanticType) => onChange({ ...metric, semanticType })}
      />
      <SelectField
        aria-label="Formula dialect"
        value={metric.formulaDialect ?? ''}
        items={[
          { value: '', label: 'Portable' },
          { value: 'duckdb', label: 'DuckDB' },
          { value: 'clickhouse', label: 'ClickHouse' },
          { value: 'bigquery', label: 'BigQuery' },
        ]}
        onValueChange={(v) => onChange({ ...metric, formulaDialect: v || undefined })}
      />
      <Input
        className="font-mono sm:col-span-2"
        aria-label="Aggregate formula"
        placeholder={
          metric.formulaDialect
            ? 'SUM({{clicks}}) / SUM({{impressions}})'
            : 'SUM(clicks) / SUM(impressions)'
        }
        value={metric.expression}
        onChange={(e) => onChange({ ...metric, expression: e.target.value })}
      />
      <Input
        aria-label="Metric description"
        placeholder="Description"
        value={metric.description ?? ''}
        onChange={(e) => onChange({ ...metric, description: e.target.value })}
      />
    </div>
  );
}

export function CatalogueEditor({
  value,
  onChange,
  local = false,
}: {
  value: Definitions;
  onChange: (next: Definitions) => void;
  local?: boolean;
}) {
  const { fields, metrics } = value;
  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Existing fields</h3>
        {!local && (
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange({ ...value, fields: [...fields, { canonicalName: '' }] })}
          >
            Add field
          </Button>
        )}
      </div>
      {fields.length > 0 && (
        <div className="hidden gap-2 text-xs text-muted-foreground md:grid md:grid-cols-[1fr_2fr_1fr_1fr_1fr_2rem]">
          <span>Canonical name</span>
          <span>Description</span>
          <span>Type</span>
          <span>Currency</span>
          <span>Aggregation</span>
        </div>
      )}
      {fields.map((f, i) => {
        function patch(change: Partial<typeof f>) {
          onChange({
            ...value,
            fields: fields.map((item, index) => (index === i ? { ...item, ...change } : item)),
          });
        }
        return (
          <div key={i} className="grid min-w-0 gap-2 md:grid-cols-[1fr_2fr_1fr_1fr_1fr_2rem]">
            <Input
              aria-label="Canonical name"
              readOnly={local}
              placeholder="campaign_name"
              value={f.canonicalName}
              onChange={(e) => patch({ canonicalName: e.target.value })}
            />
            <Input
              aria-label={`Description for ${f.canonicalName}`}
              placeholder="Description"
              value={f.description ?? ''}
              onChange={(e) => patch({ description: e.target.value })}
            />
            <SelectField
              aria-label="Field type"
              value={f.semanticType ?? ''}
              items={[
                unchanged,
                ...semanticTypeSchema.options.map((value) => ({
                  value,
                  label: semanticTypeLabel(value),
                })),
              ]}
              onValueChange={(v) =>
                patch({
                  semanticType: v || undefined,
                  ...(v && v !== 'currency' ? { currency: undefined } : {}),
                })
              }
            />
            <SelectField
              aria-label="Currency"
              disabled={!!f.semanticType && f.semanticType !== 'currency'}
              value={f.currency ?? ''}
              items={[unchanged, { value: 'EUR', label: 'EUR' }, { value: 'USD', label: 'USD' }]}
              onValueChange={(v) => patch({ currency: v || undefined })}
            />
            <SelectField
              aria-label="Default aggregation"
              value={f.defaultAggregation ?? ''}
              items={[
                unchanged,
                ...aggregationSchema.options.map((value) => ({ value, label: value })),
              ]}
              onValueChange={(v) => patch({ defaultAggregation: v || undefined })}
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`Remove ${f.canonicalName}`}
              onClick={() => onChange({ ...value, fields: fields.filter((item) => item !== f) })}
            >
              <Trash2Icon />
            </Button>
          </div>
        );
      })}
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Custom metrics</h3>
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            onChange({
              ...value,
              metrics: [
                ...metrics,
                { name: '', canonicalName: '', semanticType: 'count', expression: '' },
              ],
            })
          }
        >
          Add metric
        </Button>
      </div>
      {metrics.map((m, i) => (
        <div className="flex items-start gap-2" key={i}>
          <MetricInputs
            metric={m}
            onChange={(next) =>
              onChange({
                ...value,
                metrics: metrics.map((item, index) => (index === i ? next : item)),
              })
            }
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Remove ${m.name}`}
            onClick={() => onChange({ ...value, metrics: metrics.filter((item) => item !== m) })}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
    </div>
  );
}

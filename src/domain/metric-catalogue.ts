import { z } from 'zod';
import {
  aggregationSchema,
  currencySchema,
  semanticTypeSchema,
  formulaDialectSchema,
} from './schema';
import type { DatasourceDescription } from './datasource-fields';

export function slug(value: string) {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .replace(/[^A-Za-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .toLowerCase();
}

const canonicalName = z
  .string()
  .trim()
  .min(1)
  .refine((value) => Boolean(slug(value)), 'Enter a canonical field name.');
const field = z.object({
  canonicalName,
  description: z.string().optional(),
  semanticType: semanticTypeSchema.optional(),
  currency: currencySchema.optional(),
  defaultAggregation: aggregationSchema.optional(),
});
const metric = z.object({
  canonicalName,
  name: z.string().trim().min(1),
  description: z.string().optional(),
  expression: z.string().trim().min(1),
  formulaDialect: formulaDialectSchema,
  semanticType: semanticTypeSchema
    .extract(['count', 'currency', 'ratio', 'duration'])
    .default('count'),
});
function distinct(entries: { canonicalName: string }[]) {
  return new Set(entries.map((entry) => slug(entry.canonicalName))).size === entries.length;
}
export const definitionsSchema = z.object({
  fields: z.array(field).refine(distinct, 'Duplicate field names.'),
  metrics: z.array(metric).max(100).refine(distinct, 'Duplicate metric names.'),
});
export const catalogueSettingsSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    defaultId: z.string().nullable(),
    catalogues: z.array(
      definitionsSchema.extend({ id: z.string().min(1), name: z.string().trim().min(1) }),
    ),
  })
  .refine(
    ({ catalogues, defaultId }) =>
      new Set(catalogues.map((c) => c.id)).size === catalogues.length &&
      (defaultId === null || catalogues.some((c) => c.id === defaultId)),
    'Check catalogue IDs and default.',
  );
export type CatalogueSettings = z.infer<typeof catalogueSettingsSchema>;
export type Definitions = z.infer<typeof definitionsSchema>;
// Assign a key once when a new draft is submitted. Display names can change independently.
export function withMetricKeys<T extends Definitions>(draft: T) {
  return {
    ...draft,
    metrics: draft.metrics.map((m) => ({ ...m, canonicalName: m.canonicalName || slug(m.name) })),
  };
}
export type Catalogue = CatalogueSettings['catalogues'][number];
export type CataloguePreview = { changes: string[]; definitions: Definitions };
export function definitionsFromSource(source: DatasourceDescription): Definitions {
  return {
    fields: source.fields.map(
      ({ canonicalName, description, semanticType, currency, defaultAggregation }) => ({
        canonicalName,
        description: description ?? undefined,
        semanticType,
        currency: semanticType === 'currency' ? currency : undefined,
        defaultAggregation: defaultAggregation ?? undefined,
      }),
    ),
    metrics: source.libraryMetrics
      .filter((m) => m.dataSourceId === source.id)
      .flatMap((m) => {
        const parsed = metric.safeParse({ ...m, description: m.description ?? undefined });
        return parsed.success ? [parsed.data] : [];
      }),
  };
}

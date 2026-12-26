import { validPageOrder } from './dashboard-pages.ts';
import { z } from 'zod';
import { lastThirtyDaysRange, withoutToday } from './dates';
import { migrateTextDefinition, textContentSchema } from './text-content.ts';

export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (timezone) => {
      if (/^[+-]/.test(timezone)) return false;
      try {
        new Intl.DateTimeFormat('en', { timeZone: timezone });
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Use a valid IANA timezone name.' },
  );

export const fieldRoleSchema = z.enum(['dimension', 'metric']);
export const semanticTypeSchema = z.enum([
  'currency',
  'count',
  'ratio',
  'duration',
  'text',
  'date',
  'id',
]);
// ISO 4217 code a currency field is shown in. Fields default to EUR.
export const currencySchema = z.enum(['EUR', 'USD']);
export const aggregationSchema = z.enum([
  'sum',
  'average',
  'count',
  'countDistinct',
  'min',
  'max',
  'median',
  'standardDeviation',
  'variance',
]);

const relativeDateSchema = z.object({
  amount: z.number().int().nonnegative(),
  unit: z.enum(['day', 'week', 'month', 'quarter', 'year']),
  direction: z.enum(['past', 'future']),
  anchor: z.enum([
    'now',
    'startOfDay',
    'startOfWeek',
    'startOfMonth',
    'startOfQuarter',
    'startOfYear',
  ]),
});

const dateValueSchema = z.union([
  z.object({ fixed: z.iso.date() }),
  z.object({ relative: relativeDateSchema }),
]);

export const dateRangeSchema = z
  .object({ startDate: dateValueSchema, endDate: dateValueSchema })
  .refine(
    (value) =>
      !('fixed' in value.startDate) ||
      !('fixed' in value.endDate) ||
      value.startDate.fixed <= value.endDate.fixed,
    {
      message: 'The start date must not be after the end date.',
    },
  );

const stylingSchema = z.record(z.string(), z.unknown()).optional();

// Presentation-only text options shared by text widgets and card titles. Unset properties keep the
// element's own default, so a widget that never sets a style still renders like the rest of the app.
export const textStyleSchema = z.object({
  size: z.enum(['xs', 'sm', 'base', 'lg', 'xl', '2xl']).optional(),
  weight: z.enum(['normal', 'medium', 'semibold', 'bold']).optional(),
  italic: z.boolean().optional(),
  // One value because the classes for each line set the same CSS property, so they can't combine.
  decoration: z.enum(['underline', 'strikethrough']).optional(),
  transform: z.enum(['none', 'uppercase']).optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  // Only meaningful for elements that own free vertical space, which today is the text widget.
  verticalAlign: z.enum(['top', 'center', 'bottom']).optional(),
  tone: z.enum(['default', 'muted', 'primary']).optional(),
});
// One shared instance so the emitted WebMCP JSON Schema references it instead of inlining a copy
// into every widget variant.
const optionalTextStyle = textStyleSchema.optional();

// The big number on a scorecard or gauge. Its default size grows with the tile width, so its sizes
// step around that default (base is the default) instead of using the fixed title sizes.
export const valueStyleSchema = textStyleSchema
  .omit({ size: true, verticalAlign: true })
  .extend({ size: z.enum(['sm', 'base', 'lg']).optional() });
const optionalValueStyle = valueStyleSchema.optional();

// A theme reference or a fixed colour. Theme references follow the dashboard brand and dark mode;
// hex values render as stored in both modes.
export const themeColorSchema = z.enum([
  'theme:brand',
  'theme:surface',
  'theme:muted',
  'theme:foreground',
]);
const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i);
export const colorSchema = z.union([themeColorSchema, hexColorSchema]);

// Background and border of a widget box. Used on a widget and as the dashboard theme's widget
// defaults; resolveAppearance in ./appearance merges the two field by field.
export const appearanceSchema = z.object({
  background: colorSchema.optional(),
  backgroundOpacity: z.number().int().min(0).max(100).optional(),
  borderColor: colorSchema.optional(),
  borderRadius: z.number().int().min(0).max(32).optional(),
  borderWidth: z.number().int().min(0).max(16).optional(),
  borderStyle: z.enum(['solid', 'dashed', 'dotted']).optional(),
  shadow: z.boolean().optional(),
});
const optionalAppearance = appearanceSchema.optional();

const columnWidth = z.number().int().min(48).max(640).optional();

// How a table is drawn. Used on a table widget and as the dashboard theme's table defaults;
// resolveTableStyle in ./appearance merges the two field by field.
export const tableStyleSchema = z.object({
  density: z.enum(['comfortable', 'compact']).optional(),
  textSize: z.enum(['2xs', 'xs', 'sm']).optional(),
  // Fit shrinks names before scrolling. Metrics always keep their formatted values.
  columnSizing: z.enum(['content', 'fit']).optional(),
  dimensionColumnWidth: columnWidth,
  headerSeparatorColor: colorSchema.optional(),
  headerSeparatorWidth: z.number().int().min(0).max(8).optional(),
});
const optionalTableStyle = tableStyleSchema.optional();

// A light and an optional dark image. The dark one replaces the light one wherever dark mode
// applies, so a dark logo can stay readable on a dark surface.
const themedImage = {
  assetId: z.string().min(1),
  darkAssetId: z.string().min(1).optional(),
};

// Logo and tagline shown above every page of the dashboard, new pages included.
export const dashboardHeaderSchema = z.object({
  logo: z.object({ ...themedImage, alt: z.string().trim().min(1) }).optional(),
  tagline: z.string().trim().min(1).max(200).optional(),
});

export const dashboardThemeSchema = z.object({
  brandColor: hexColorSchema.optional(),
  canvasBackground: colorSchema.optional(),
  widgetDefaults: optionalAppearance,
  tableDefaults: optionalTableStyle,
  // 'brand' derives the chart series colours from brandColor.
  chartPalette: z.enum(['default', 'brand']).optional(),
  header: dashboardHeaderSchema.optional(),
});

export const dateGranularitySchema = z.enum([
  'auto',
  'raw',
  'day',
  'week',
  'month',
  'quarter',
  'year',
]);

const semanticColorSchema = z.enum(['positive', 'warning', 'negative', 'neutral']);

const conditionalFormatSchema = z.discriminatedUnion('comparator', [
  z.object({
    comparator: z.enum(['gt', 'lt', 'gte', 'lte']),
    value: z.number(),
    color: semanticColorSchema,
  }),
  z
    .object({
      comparator: z.literal('between'),
      min: z.number(),
      max: z.number(),
      color: semanticColorSchema,
    })
    .refine((rule) => rule.min <= rule.max, {
      message: 'The minimum threshold must not exceed the maximum.',
    }),
]);

// Shades a table metric relative to its own minimum and maximum in the whole result. invert gives
// the lowest value full intensity, for metrics where lower is better such as CPA.
const colorScaleSchema = z.object({
  style: z.enum(['heatmap', 'bar']),
  color: semanticColorSchema,
  invert: z.boolean().optional(),
});

export const filterConditionSchema = z.object({
  // Legacy timestamp and numeric comparisons must survive grouping and promotion unchanged.
  typed: z.boolean().optional(),
  exclude: z.boolean().optional(),
  fieldId: z.string().min(1),
  operator: z.enum([
    'equals',
    'notEquals',
    'contains',
    'notContains',
    'literalContains',
    'startsWith',
    'endsWith',
    'regexContains',
    'regexMatch',
    'between',
    'in',
    'notIn',
    'greaterThan',
    'greaterThanOrEqual',
    'lessThan',
    'lessThanOrEqual',
    'isEmpty',
    'isNotEmpty',
  ]),
  value: z.unknown().optional(),
});

const filterGroupSchema = z.object({
  conditions: z.array(filterConditionSchema),
  connector: z.enum(['and', 'or']).default('and'),
});

export const filterSchema = filterGroupSchema.extend({
  and: z.array(filterGroupSchema).optional(),
});
export const namedFilterSchema = filterSchema.extend({
  // Only new save requests omit a revision. Older documents need a stable edit token.
  revision: z.string().min(1).default('legacy'),
  id: z.string().min(1),
  name: z.string().trim().min(1),
  dataSourceId: z.string().min(1),
});
export type NamedFilter = z.infer<typeof namedFilterSchema>;
export const filterIdsSchema = z
  .array(z.string().min(1))
  .refine((ids) => new Set(ids).size === ids.length, 'Filter links must be unique.')
  .optional();

export const formulaDialectSchema = z
  .enum(['duckdb', 'clickhouse', 'bigquery'])
  .nullable()
  .optional();

const metricSchema = z
  .object({
    source: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('field'),
        fieldId: z.string().min(1),
        aggregation: aggregationSchema,
      }),
      z.object({ kind: z.literal('library'), libraryMetricId: z.string().min(1) }),
      z.object({
        kind: z.literal('expression'),
        expression: z.string().min(1),
        formulaDialect: formulaDialectSchema,
      }),
    ]),
    userDefinedName: z.string().trim().min(1).optional(),
    dataType: z.enum(['number', 'percent', 'duration', 'currency']),
    overrideDataType: z
      .boolean()
      .optional()
      .describe('Use dataType instead of the current field or library format in this widget.'),
    displayFormat: z
      .object({
        radix: z.number().int().min(0).max(10).optional(),
        // Always shows `radix` decimals, trailing zeroes included (0.10 % instead of 0.1 %).
        fixedDecimals: z.boolean().optional(),
      })
      .optional(),
    conditionalFormat: z.array(conditionalFormatSchema).optional(),
    colorScale: colorScaleSchema.optional(),
    styling: stylingSchema,
    // Table columns only.
    columnWidth,
    resizedWidth: columnWidth,
    pivotWidths: z.record(z.string(), columnWidth.unwrap()).optional(),
  })
  .refine((metric) => !(metric.colorScale && metric.conditionalFormat?.length), {
    message: 'A metric uses either conditionalFormat threshold rules or a colorScale, not both.',
    path: ['colorScale'],
  });

// A combo chart draws each metric as bars or a line on the left or right axis, so a ratio can sit
// next to a currency value without flattening against its scale.
const comboMetricSchema = metricSchema.extend({
  mark: z.enum(['bar', 'line']),
  axis: z.enum(['left', 'right']),
});

const dateFormatSchema = z.enum(['DD.MM.YYYY', 'YYYY-MM-DD', 'MMM YYYY']);
export type DateFormat = z.infer<typeof dateFormatSchema>;

const dimensionSchema = z.object({
  fieldId: z.string().min(1),
  userDefinedName: z.string().trim().min(1).optional(),
  dateGranularity: dateGranularitySchema.optional(),
  dateFormat: dateFormatSchema
    .optional()
    .describe('Display date labels without changing grouping. Omit for automatic formatting.'),
  styling: stylingSchema,
  // Table columns only.
  columnWidth,
  resizedWidth: columnWidth,
});

// Recharts paints a colour per series, so a bar chart with a single series draws every bar in the
// same colour. 'category' hands each bar its own palette slot instead.
export const barColorBySchema = z.enum(['series', 'category']);

// Further levels a viewer can drill into from the chart's `dimension`, in order. The editor defines
// the levels; viewers only pick values. Every level they click is filtered by equality, so date
// fields are only allowed as the last level.
const drillDimensionsSchema = z.array(dimensionSchema).optional();

const comparisonSchema = z.object({ mode: z.enum(['none', 'previousPeriod', 'previousYear']) });
// Tables are sorted by their first entry; viewers can pass one in place of it (see table-sort.ts).
export const sortSchema = z.object({
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('dimension'), fieldId: z.string().min(1) }),
    z.object({ kind: z.literal('metric'), index: z.number().int().nonnegative() }),
  ]),
  direction: z.enum(['asc', 'desc']),
});

// Viewers see the widget as tall as its content instead of its stored height, so it neither
// leaves empty space nor clips rows after a refresh. The builder keeps the stored box.
const autoHeight = z.boolean().optional();

const cardBase = {
  title: z.string().trim().min(1),
  titleStyle: optionalTextStyle,
  dataSourceId: z.string().min(1),
  dateRangeFieldId: z.string().min(1),
  filter: filterSchema.optional(),
  filterIds: filterIdsSchema,
  appearance: optionalAppearance,
};

export const widgetDefinitionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('control'),
    dataSourceId: z.string().min(1),
    fieldId: z.string().min(1),
    userDefinedName: z.string().trim().min(1).optional(),
    defaultValues: z.array(z.unknown()).optional(),
    allowMultiple: z.boolean().default(true),
    filter: filterSchema.optional(),
    filterIds: filterIdsSchema,
    optionsSortDirection: z.enum(['asc', 'desc']).optional(),
    appearance: optionalAppearance,
  }),
  z.object({
    type: z.literal('dateControl'),
    defaultDateRange: dateRangeSchema.optional(),
    appearance: optionalAppearance,
  }),
  z.object({
    type: z.literal('text'),
    content: textContentSchema,
    textStyle: optionalTextStyle,
    autoHeight,
    appearance: optionalAppearance,
  }),
  // An uploaded workspace image, such as a client logo. `assetId` comes from `listAssets`. Without
  // one the widget is a placeholder in the builder, and viewers don't see it.
  z
    .object({
      type: z.literal('image'),
      assetId: z.string().min(1).optional(),
      // Shown instead of assetId in dark mode.
      darkAssetId: themedImage.darkAssetId,
      alt: z.string().trim().min(1).optional(),
      fit: z.enum(['contain', 'cover']).default('contain'),
      // Clickable logos and creatives open in a new tab. Only https links are stored.
      href: z.url({ protocol: /^https$/u }).optional(),
      title: z.string().trim().min(1).optional(),
      appearance: optionalAppearance,
    })
    .refine((definition) => !definition.assetId || definition.alt, {
      message: 'An image needs alt text.',
      path: ['alt'],
    })
    .refine((definition) => !definition.darkAssetId || definition.assetId, {
      message: 'A dark mode image needs a light mode assetId.',
      path: ['darkAssetId'],
    }),
  z.object({
    ...cardBase,
    type: z.literal('scorecard'),
    metric: metricSchema,
    valueStyle: optionalValueStyle,
    comparison: comparisonSchema.optional(),
  }),
  z.object({
    ...cardBase,
    type: z.literal('gauge'),
    metric: metricSchema,
    valueStyle: optionalValueStyle,
    comparison: comparisonSchema.optional(),
    upperLimit: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('manual'), value: z.number() }),
        z.object({ kind: z.literal('library'), libraryMetricId: z.string().min(1) }),
      ])
      .optional(),
  }),
  z.object({
    ...cardBase,
    type: z.literal('line'),
    showDataLabels: z.boolean().optional(),
    dimension: dimensionSchema,
    drillDimensions: drillDimensionsSchema,
    metrics: z.array(metricSchema).min(1),
    comparison: comparisonSchema.optional(),
  }),
  z
    .object({
      ...cardBase,
      type: z.literal('combo'),
      showDataLabels: z.boolean().optional(),
      dimension: dimensionSchema,
      metrics: z.array(comboMetricSchema).min(1),
      comparison: comparisonSchema.optional(),
    })
    // One axis has one tick format, so it cannot carry both a currency and a percentage.
    .refine(
      (definition) =>
        (['left', 'right'] as const).every(
          (axis) =>
            new Set(
              definition.metrics
                .filter((metric) => metric.axis === axis)
                .map((metric) => metric.dataType),
            ).size <= 1,
        ),
      { message: 'Metrics on the same axis must share a data type.', path: ['metrics'] },
    ),
  z.object({
    ...cardBase,
    type: z.literal('bar'),
    showDataLabels: z.boolean().optional(),
    metric: metricSchema,
    dimension: dimensionSchema,
    drillDimensions: drillDimensionsSchema,
    breakdownDimension: dimensionSchema.optional(),
    comparison: comparisonSchema.optional(),
    colorBy: barColorBySchema.optional(),
    sort: z.array(sortSchema).optional(),
    limit: z.number().int().positive().max(500).optional(),
  }),
  z.object({
    ...cardBase,
    type: z.literal('pie'),
    showDataLabels: z.boolean().optional(),
    metric: metricSchema,
    dimension: dimensionSchema,
    drillDimensions: drillDimensionsSchema,
    breakdownDimension: dimensionSchema.optional(),
    sort: z.array(sortSchema).optional(),
    limit: z.number().int().positive().max(500).optional(),
  }),
  z.object({
    ...cardBase,
    type: z.literal('table'),
    dimensions: z.array(dimensionSchema),
    pivotDimension: dimensionSchema.optional(),
    metrics: z.array(metricSchema).min(1),
    comparison: comparisonSchema.optional(),
    resultLimit: z.object({
      mode: z.enum(['pagination', 'top']),
      amount: z.number().int().positive().max(500),
    }),
    showSubtotals: z.boolean().optional(),
    showSummaryRow: z.boolean().optional(),
    sort: z.array(sortSchema).optional(),
    tableStyle: optionalTableStyle,
    autoHeight,
  }),
]);

export const gridPlacementSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export const dashboardWidgetSchema = z.object({
  id: z.string().min(1),
  layout: gridPlacementSchema,
  // Stored documents may predate Markdown text; the API itself only accepts `markdown-v1`.
  definition: z.preprocess(migrateTextDefinition, widgetDefinitionSchema),
  definitionHash: z.string().min(1),
  // Older documents predate edit revisions. The query hash excludes presentation edits.
  revision: z.string().min(1).optional(),
});

const dashboardFields = {
  id: z.string().min(1),
  workspaceId: z.string().min(1),
  name: z.string().trim().min(1),
  timezone: z.string().min(1).default('Europe/Berlin'),
  defaultDateRange: dateRangeSchema,
  columns: z.number().int().positive().default(12),
  theme: dashboardThemeSchema.optional(),
  createdBy: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
};

export const dashboardPageSchema = z
  .object({
    parentId: z.string().min(1).optional(),
    hidden: z.boolean().default(false),
    id: z.string().min(1),
    name: z.string().trim().min(1),
    canvasRows: z.number().int().min(10),
    widgets: z.array(dashboardWidgetSchema),
    filterIds: filterIdsSchema,
  })
  .refine(
    (page) =>
      page.widgets.every((widget) => widget.layout.y + widget.layout.height <= page.canvasRows),
    {
      message: 'Canvas rows must contain every widget.',
      path: ['canvasRows'],
    },
  );

const currentDashboardSchema = z
  .object({
    ...dashboardFields,
    schemaVersion: z.literal(3),
    filterLibrary: z.array(namedFilterSchema).optional(),
    pages: z.array(dashboardPageSchema).min(1),
  })
  .refine((document) => validPageOrder(document.pages), {
    message: 'Invalid page hierarchy.',
    path: ['pages'],
  })
  .refine(
    (document) => new Set(document.pages.map((page) => page.id)).size === document.pages.length,
    {
      message: 'Page IDs must be unique.',
      path: ['pages'],
    },
  )
  .refine(
    (document) => {
      const ids = document.pages.flatMap((page) => page.widgets.map((widget) => widget.id));
      return new Set(ids).size === ids.length;
    },
    { message: 'Widget IDs must be unique across the dashboard.', path: ['pages'] },
  );

const legacyDashboardSchema = z
  .object({
    ...dashboardFields,
    schemaVersion: z.literal(2),
    canvasRows: z.number().int().min(10).optional(),
    widgets: z.array(dashboardWidgetSchema),
  })
  .transform(({ widgets, canvasRows, ...document }) => ({
    ...document,
    schemaVersion: 3 as const,
    // A stable ID keeps old deep links usable before the migrated document is next saved.
    pages: [
      {
        id: `${document.id}_page`,
        name: 'Overview',
        hidden: false,
        widgets,
        canvasRows:
          canvasRows ??
          Math.max(10, ...widgets.map((widget) => widget.layout.y + widget.layout.height + 2)),
      },
    ],
  }));

export const dashboardDocumentSchema = z
  .preprocess((input) => {
    const legacy = legacyDashboardSchema.safeParse(input);
    return legacy.success ? legacy.data : input;
  }, currentDashboardSchema)
  .transform((document) => ({
    ...document,
    defaultDateRange: withoutToday(document.defaultDateRange),
    pages: document.pages.map((page) => ({
      ...page,
      widgets: page.widgets.map((widget) =>
        widget.definition.type === 'dateControl' && widget.definition.defaultDateRange
          ? {
              ...widget,
              definition: {
                ...widget.definition,
                defaultDateRange: withoutToday(widget.definition.defaultDateRange),
              },
            }
          : widget,
      ),
    })),
  }));

export function dashboardWidgets(document: DashboardDocument) {
  return document.pages.flatMap((page) => page.widgets);
}

export function dashboardControlWidgets(document: DashboardDocument) {
  return document.pages.filter((page) => !page.hidden).flatMap((page) => page.widgets);
}

export type DashboardPage = z.infer<typeof dashboardPageSchema>;
// One clicked value per drilled level, starting at the chart's top-level `dimension`.
export const drillPathSchema = z.array(z.union([z.string(), z.number(), z.boolean()]));

export const controlStateSchema = z.object({
  dateRange: dateRangeSchema.optional(),
  values: z.record(z.string(), z.array(z.unknown())).optional(),
});

export const datasourceCachePolicySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('default') }),
  z.object({ mode: z.literal('disabled') }),
  z.object({ mode: z.literal('duration'), ttlSeconds: z.number().int().min(1).max(86_400) }),
]);
export type DatasourceCachePolicy = z.infer<typeof datasourceCachePolicySchema>;

export const fileDataSourceLocationSchema = z.object({
  kind: z.enum(['object', 'prefix']),
  key: z.string().trim().min(1),
  format: z.enum(['parquet', 'csv']),
});

export const clickhouseLocationSchema = z.object({
  kind: z.literal('clickhouse'),
  database: z.string().trim().min(1).max(255),
  table: z.string().trim().min(1).max(255),
  ownership: z.enum(['managed', 'external']),
  cacheTtlSeconds: z.number().int().min(0).max(86_400).default(300),
});

export const bigqueryProjectIdSchema = z.string().regex(/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/u);
export const bigqueryDatasetIdSchema = z.string().regex(/^[A-Za-z0-9_]{1,1024}$/u);

export const dataSourceLocationSchema = z.union([
  fileDataSourceLocationSchema,
  clickhouseLocationSchema,
  z.object({
    kind: z.literal('bigquery'),
    project: bigqueryProjectIdSchema,
    dataset: bigqueryDatasetIdSchema,
    table: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,1023}$/u),
    location: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{2,64}$/u)
      .default('EU'),
  }),
]);

export type DashboardDocument = z.infer<typeof dashboardDocumentSchema>;
export type DashboardWidget = z.infer<typeof dashboardWidgetSchema>;
export type WidgetDefinition = z.infer<typeof widgetDefinitionSchema>;
export type WidgetMetric = z.infer<typeof metricSchema>;
export type ComboMetric = z.infer<typeof comboMetricSchema>;
export type DateGranularity = z.infer<typeof dateGranularitySchema>;
export type ControlState = z.infer<typeof controlStateSchema>;
export type DrillPath = z.infer<typeof drillPathSchema>;
export type WidgetSort = z.infer<typeof sortSchema>;
export type DateRange = z.infer<typeof dateRangeSchema>;
export type FieldRole = z.infer<typeof fieldRoleSchema>;
export type SemanticType = z.infer<typeof semanticTypeSchema>;
export type Currency = z.infer<typeof currencySchema>;
export type Aggregation = z.infer<typeof aggregationSchema>;
export type DataSourceLocation = z.infer<typeof dataSourceLocationSchema>;
export type TextStyle = z.infer<typeof textStyleSchema>;
export type ValueStyle = z.infer<typeof valueStyleSchema>;
export type BarColorBy = z.infer<typeof barColorBySchema>;
export type Appearance = z.infer<typeof appearanceSchema>;
export type DashboardTheme = z.infer<typeof dashboardThemeSchema>;
export type DashboardHeader = z.infer<typeof dashboardHeaderSchema>;
export type TableStyle = z.infer<typeof tableStyleSchema>;

export const defaultDateRange: DateRange = lastThirtyDaysRange;

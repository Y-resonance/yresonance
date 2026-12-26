import { z } from 'zod';
import {
  filterIdsSchema,
  widgetDefinitionSchema,
  gridPlacementSchema,
  dateRangeSchema,
  dashboardThemeSchema,
  namedFilterSchema,
  timezoneSchema,
  type DashboardDocument,
} from '#/domain/schema';

export const definitionSchema = z.strictObject({
  version: z.literal(1),
  name: z.string().trim().min(1),
  timezone: timezoneSchema.default('Europe/Berlin'),
  defaultDateRange: dateRangeSchema.optional(),
  theme: dashboardThemeSchema.optional(),
  filterLibrary: z.array(namedFilterSchema).optional(),
  pages: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        name: z.string().trim().min(1),
        hidden: z.boolean().default(false),
        filterIds: filterIdsSchema,
        canvasRows: z.number().int().min(10).default(10),
        widgets: z.array(
          z.strictObject({
            id: z.string().min(1),
            layout: gridPlacementSchema,
            definition: widgetDefinitionSchema,
            revision: z.string().optional(),
          }),
        ),
      }),
    )
    .min(1)
    .optional(),
});

export function publicDefinition(document: DashboardDocument) {
  const { name, timezone, defaultDateRange, theme, filterLibrary, pages } = document;
  return {
    version: 1,
    name,
    timezone,
    defaultDateRange,
    theme,
    filterLibrary,
    pages: pages.map(({ id, name, hidden, canvasRows, filterIds, widgets }) => ({
      id,
      name,
      hidden,
      canvasRows,
      filterIds,
      widgets: widgets.map(({ id, definition, layout, revision }) => ({
        id,
        definition,
        layout,
        revision,
      })),
    })),
  };
}

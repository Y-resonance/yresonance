import { z } from 'zod';
import { apiRequestSchema, type ApiRequest } from '#/api/contracts';

export interface WebMcpOptions {
  dashboardId?: string;
  shareToken?: string;
  canCreate?: boolean;
  canEdit?: boolean;
  canManageDataSources?: boolean;
  // Admins and dashboard editors. Viewers cannot rename a datasource or change its caching.
  isEditor?: boolean;
  isAdmin?: boolean;
  onMutation?: () => void | Promise<void>;
}

interface ToolSpec {
  action: ApiRequest['action'];
  description: string;
  readOnly: boolean;
  fixed?: Record<string, unknown>;
}

const duplicateDashboardDescription =
  'Copy a dashboard under a new name. dataSourceMapping ({ sourceId: targetId }) points widgets at another datasource, matching fields by canonical name. Fails without storing anything and lists the unmatched canonical fields per widget when the target lacks them. Share links and grants are not copied. Returns the new dashboard.';

export function pageTools(options: WebMcpOptions) {
  const fixed = options.dashboardId
    ? {
        dashboardId: options.dashboardId,
        shareToken: options.shareToken,
      }
    : {};
  const viewTools: ToolSpec[] = [
    ...(!options.shareToken
      ? ([
          {
            action: 'listDashboards',
            description:
              'List dashboards the signed-in user can see, starred ones first. Returns ids, names, widget counts, update times, whether the user starred it, and collaborators with names, emails, profile images, and roles.',
            readOnly: true,
          },
          {
            action: 'listLibraryMetrics',
            description:
              'List aggregate metrics in the active workspace, including datasource IDs.',
            readOnly: true,
          },
        ] satisfies ToolSpec[])
      : []),
    ...(options.dashboardId
      ? ([
          {
            action: 'getDashboard',
            description:
              'Read the dashboard, including pages, their widget definitions, controls, placements, canvas row counts, timezone, and datasource names.',
            readOnly: true,
            fixed,
          },
          {
            action: 'queryWidget',
            description:
              'Run a stored widget with optional dashboard control state. For bar, pie, and line widgets with drillDimensions, drillPath lists one clicked value per level and returns the next level filtered by those values. For table widgets, sort reorders the rows for this query only, by a dimension (fieldId) or metric (zero-based index) the table already shows, otherwise the saved sort applies; pivot tables sort by dimensions only, and updateWidget changes the saved sort. Set refresh to bypass cached results and replace them. Viewers cannot submit SQL or field names. Returns rows and applied control state.',
            readOnly: true,
            fixed,
          },
          {
            action: 'explainWidget',
            description:
              'Explain a stored widget from the dashboard. Returns compiled SQL and the formula definitions used by its metrics.',
            readOnly: true,
            fixed,
          },
          {
            action: 'getControlOptions',
            description:
              'Get up to 100 selectable values for one control on the dashboard, optionally narrowed by search.',
            readOnly: true,
            fixed,
          },
          {
            action: 'getDataAvailability',
            description:
              'Get the latest day a page of the dashboard has data for: the earliest of the latest dates in the date fields its widgets filter by. Defaults to the first page. Returns through as YYYY-MM-DD, or null when the page has no dated data or when any source fails or has no readable date, meaning availability is unknown. Set refresh to bypass cached dates.',
            readOnly: true,
            fixed,
          },
          {
            action: 'describeDatasource',
            description:
              'Describe a datasource used by the dashboard. Returns visible fields, semantics, samples, calculated fields, and applicable library metrics.',
            readOnly: true,
            fixed,
          },
        ] satisfies ToolSpec[])
      : []),
    ...(options.canManageDataSources
      ? ([
          {
            action: 'listDataSources',
            description: 'List datasources registered in the active workspace.',
            readOnly: true,
          },
        ] satisfies ToolSpec[])
      : []),
  ];
  const editTools: ToolSpec[] =
    options.canEdit && options.dashboardId
      ? [
          {
            action: 'suggestFilterValues',
            description:
              'Search up to 100 values for a filter field. Manual entries are also allowed.',
            readOnly: true,
            fixed,
          },
          {
            action: 'updateDashboard',
            description:
              'Manage filterLibrary with saveFilter (id, name, dataSourceId, current revision for edits, conditions, connector "and" or "or", optional groups in "and") or deleteFilterId. Use typed: true for day and numeric comparisons, literalContains for literal search and exclude to negate. To promote, copy the full inline filter including connectors and groups with a new id, name and dataSourceId, then replace filter with a filterIds link via updateWidget. Update the dashboard name, timezone, default date range, or theme. theme replaces the stored theme: brandColor, canvasBackground, chartPalette (brand derives series colors from brandColor), widgetDefaults, the appearance every widget inherits unless it sets its own, tableDefaults, the tableStyle every table inherits, and header, a logo ({ assetId, darkAssetId, alt } from listAssets) and tagline shown above every page. Colors are theme:brand, theme:surface, theme:muted, theme:foreground, or #rrggbb. Theme references follow the viewer light or dark mode; a hex background pins the mode its text reads on, so prefer theme:surface and theme:muted for neutral surfaces.',
            readOnly: false,
            fixed,
          },
          {
            action: 'addPage',
            description:
              'Add a named page, optionally under parentId or hidden as a draft. Returns the stored dashboard.',
            readOnly: false,
            fixed,
          },
          {
            action: 'updatePage',
            description:
              'Send current filterIds as baseFilterIds ([] if absent) and the full new filterIds ([] detaches all). On filter_conflict reread and reapply the change. Rename, hide, publish, or reorder a page using its zero-based sibling position. Set parentId to move the subtree, null for top level. Returns the stored dashboard.',
            readOnly: false,
            fixed,
          },
          {
            action: 'removePage',
            description:
              'Delete a page and its widgets. Subpages move up one level. Populated pages require confirm: true. The last page cannot be removed. Returns the stored dashboard.',
            readOnly: false,
            fixed,
          },
          {
            action: 'addWidget',
            description:
              'Validate and append a widget to the specified page of the dashboard. Provide its full definition and size. Table metrics can include ordered conditionalFormat threshold rules or a colorScale (heatmap or in-cell bar scaled from the metric minimum to maximum, invert when lower is better), not both; tables with two or more dimensions can set showSubtotals, and pivotDimension creates grouped columns. Use showDataLabels for category and value labels. It defaults to true for pie charts and false for bar, line and combo charts. Bar charts take colorBy to paint one color per metric or one per bar. Combo charts give each metric a mark (bar or line) and an axis (left or right); metrics on one axis must share a dataType. Card titles take titleStyle, scorecard and gauge values take valueStyle (its size sm, base or lg steps around the default that scales with the tile), and text widgets take textStyle. Image widgets take an assetId from listAssets with alt text, fit (contain or cover), an optional https href and an optional title; without assetId they are a placeholder viewers do not see. Every widget takes an optional appearance (background, border, radius, shadow) that overrides the theme widgetDefaults field by field. Table dimensions and metrics accept columnWidth (48 to 640 px, preferred name width or minimum metric width) and resizedWidth (48 to 640 px). Automatic columns fill spare space, or all columns scale proportionally if every width is set. For pivot metrics use pivotWidths keyed by JSON.stringify([pivot fieldId, typed value]) where typed values include string:Meta, number:1 or null:. Tables take tableStyle (density comfortable or compact, textSize 2xs, xs or sm, columnSizing fit to shrink names before scrolling for numbers, dimensionColumnWidth in px, headerSeparatorColor and headerSeparatorWidth for a line under the headings) that overrides the theme tableDefaults field by field. Metric displayFormat takes radix (decimal places) and fixedDecimals: true to keep trailing zeroes. Text and table widgets take autoHeight: true so viewers see them as tall as their content; widgets below move with it. Image widgets take an optional darkAssetId shown in dark mode. yresonance computes its coordinates.',
            readOnly: false,
            fixed,
          },
          {
            action: 'updateWidget',
            description:
              'Replace a widget definition. Pass its revision from getDashboard as baseRevision. On widget_conflict, read again and reapply the intended change to the latest definition. Table metrics support ordered conditionalFormat threshold rules with semantic colors or a colorScale heatmap or in-cell bar (invert when lower is better), not both; showSubtotals groups by the first dimension, and pivotDimension creates grouped columns. Use showDataLabels for category and value labels. It defaults to true for pie charts and false for bar, line and combo charts. Bar charts take colorBy to paint one color per metric or one per bar. Combo charts give each metric a mark (bar or line) and an axis (left or right); metrics on one axis must share a dataType. Card titles take titleStyle, scorecard and gauge values take valueStyle (its size sm, base or lg steps around the default that scales with the tile), and text widgets take textStyle. Table dimensions and metrics accept columnWidth (48 to 640 px, preferred name width or minimum metric width) and resizedWidth (48 to 640 px). Automatic columns fill spare space, or all columns scale proportionally if every width is set. For pivot metrics use pivotWidths keyed by JSON.stringify([pivot fieldId, typed value]) where typed values include string:Meta, number:1 or null:. Tables take tableStyle (density, textSize, columnSizing fit, dimensionColumnWidth, headerSeparatorColor, headerSeparatorWidth) over the theme tableDefaults; metric displayFormat takes radix and fixedDecimals: true to keep trailing zeroes; text and table widgets take autoHeight: true to fit viewers to their content; image widgets take an optional darkAssetId for dark mode. Every widget takes an optional appearance (background, border, radius, shadow) that overrides the theme widgetDefaults field by field. Fails with widget_locked while another editor holds the widget.',
            readOnly: false,
            fixed,
          },
          {
            action: 'listAssets',
            description:
              'List images uploaded to the active workspace, newest first. Returns ids, names, content types, pixel dimensions, byte sizes, and the upload limit. Place one with addWidget or updateWidget as { type: "image", assetId, alt }, optionally with a darkAssetId for dark mode, or as the dashboard theme header logo with updateDashboard. Uploading stays a GUI action.',
            readOnly: true,
            fixed,
          },
          {
            action: 'removeWidget',
            description:
              'Permanently remove a widget from the dashboard. Fails with widget_locked while another editor holds the widget.',
            readOnly: false,
            fixed,
          },
          {
            action: 'moveWidget',
            description:
              'Move or resize a widget, optionally to another pageId on the dashboard. The placement must stay inside the grid and may overlap other widgets. Resizing on the same page pushes widgets below that it now covers further down. Later widgets on a page paint on top; a widget moved to another page lands on top. Set stacking to front or back to move it to the top or bottom, for example to put a text widget behind a group of charts.',
            readOnly: false,
            fixed,
          },
          {
            action: 'updateLayout',
            description:
              'Replace every widget placement and the canvas row count on the specified page in one validated write. Include all placements on that page. Empty rows and overlapping widgets are allowed, but widgets cannot leave the 12-column grid. Later widgets paint on top; an entry with stacking front or back moves that widget to the top or bottom, applied in list order.',
            readOnly: false,
            fixed,
          },
          {
            action: 'duplicateDashboard',
            description: duplicateDashboardDescription,
            readOnly: false,
            fixed,
          },
          {
            action: 'copyWidget',
            description:
              'Copy a widget from another visible dashboard into the specified page of the dashboard. Optionally select a target datasource; referenced fields are remapped by canonical name.',
            readOnly: false,
            fixed,
          },
          {
            action: 'previewWidget',
            description:
              'Compile and run an unsaved widget definition without storing it. Width controls automatic date bucketing.',
            readOnly: true,
            fixed,
          },
          {
            action: 'validateCalculatedField',
            description:
              'Validate a row-level calculated field without saving it. Returns its type and referenced field IDs, or an error position.',
            readOnly: true,
            fixed,
          },
          {
            action: 'upsertCalculatedField',
            description:
              'Create or update a calculated field. Omit formulaDialect for a portable formula; set it to the datasource dialect for native SQL with {{canonical_field_name}} references. Native expressions are checked by the backend before saving.',
            readOnly: false,
            fixed,
          },
          {
            action: 'validateMetricExpression',
            description:
              'Validate an aggregate metric expression without saving. Set formulaDialect to the datasource dialect for native SQL with {{canonical_field_name}} references. Returns backend errors for native expressions; omit formulaDialect for portable formulas.',
            readOnly: true,
            fixed,
          },
          {
            action: 'updateFieldMetadata',
            description:
              'Update visible field metadata for a datasource used by the dashboard. Hiding, casting, and canonical names remain admin-only.',
            readOnly: false,
            fixed,
          },
          {
            action: 'upsertLibraryMetric',
            description:
              'Create or update a datasource aggregate metric written against canonical field names.',
            readOnly: false,
            fixed,
          },
          {
            action: 'shareDashboard',
            description:
              'Create or revoke an unlisted link, or grant or revoke a user role on the dashboard. This changes access.',
            readOnly: false,
            fixed,
          },
          {
            action: 'listVersions',
            description:
              'List earlier versions of the dashboard, newest first, with author and time. Saves by one person within 10 minutes share a version. Returns ids for getVersion and restoreVersion.',
            readOnly: true,
            fixed,
          },
          {
            action: 'getVersion',
            description:
              'Return one earlier version of the dashboard with its full document, to compare before restoring.',
            readOnly: true,
            fixed,
          },
          {
            action: 'restoreVersion',
            description:
              'Save an earlier version as the current dashboard. The restore is itself a new version and can be reverted. Fails with widget_locked while another editor holds a widget. Returns the restored dashboard.',
            readOnly: false,
            fixed,
          },
          {
            action: 'undo',
            description:
              "Undo this tab's latest change, made in the builder or by tools. A change someone else edited or holds since is skipped and dropped. Returns result (applied, dropped or empty), a message, and the remaining undo and redo depth.",
            readOnly: false,
            fixed,
          },
          {
            action: 'redo',
            description:
              "Redo this tab's latest undone change. Returns result (applied, dropped or empty), a message, and the remaining undo and redo depth.",
            readOnly: false,
            fixed,
          },
        ]
      : [];
  const createTools: ToolSpec[] = options.canCreate
    ? [
        {
          action: 'createDashboard',
          description:
            'Create a dashboard in the active workspace. This stores a new dashboard and grants the creator editor access.',
          readOnly: false,
        },
      ]
    : [];
  const overviewTools: ToolSpec[] =
    options.canCreate && !options.dashboardId
      ? [
          {
            action: 'updateDashboard',
            description:
              'Rename a dashboard or update its timezone, default date range, or theme. Requires editor access.',
            readOnly: false,
          },
          {
            action: 'shareDashboard',
            description:
              'Create or revoke read-only dashboard links, or manage user grants. Requires editor access and changes access.',
            readOnly: false,
          },
          {
            action: 'duplicateDashboard',
            description: duplicateDashboardDescription,
            readOnly: false,
          },
          {
            action: 'deleteDashboard',
            description:
              'Permanently delete a dashboard and all its share links and user grants. Datasources are kept. Requires editor access.',
            readOnly: false,
          },
          {
            action: 'setDashboardFavorite',
            description:
              'Star or unstar a dashboard for the signed-in user only. Starred dashboards are listed first. Returns the dashboard id and its favorite state.',
            readOnly: false,
          },
        ]
      : [];
  const dataSourceTools: ToolSpec[] = options.canManageDataSources
    ? [
        {
          action: 'listDatasourceProviders',
          description:
            'List managed and bring your own datasource providers with their setup fields and capabilities. No credentials are returned.',
          readOnly: true,
        },
        {
          action: 'browseDatasource',
          description:
            'Browse metadata using your own connection. For BigQuery, omit project and dataset to list projects, supply project to list datasets, and both to list tables and views. Returns entries and a pagination cursor. Dataset entries include location. No queries are run.',
          readOnly: true,
        },
        {
          action: 'listDatasourceConnections',
          description:
            'List your personal OAuth connections in this workspace and their status. Tokens are never returned. Optional dataSourceId identifies its current connection only if you own it; canManageCurrentConnection is false otherwise, with currentConnectionOwnerName showing their yresonance profile name when available. connectionUnavailable reports an unreadable saved reference; canReplaceConnection allows workspace admins to replace it.',
          readOnly: true,
        },
        {
          action: 'beginDatasourceConnection',
          description:
            'Start or reconnect your personal datasource authorization in this workspace. Returns an authorizationUrl for the human to open and consent. All permitted dashboard viewers use this account. For workspace admins, replace: true with dataSourceId creates a new personal grant and replaces only that datasource connection after consent; omit connectionId.',
          readOnly: false,
        },
        {
          action: 'disconnectDatasourceConnection',
          description:
            'Disconnect your personal authorization in this workspace. Queries stop for every datasource using it until it is reconnected.',
          readOnly: false,
        },
        {
          action: 'listR2Objects',
          description: 'List R2 objects only under the active workspace prefix.',
          readOnly: true,
        },
        ...(options.isEditor
          ? [
              {
                action: 'updateDatasource',
                description:
                  'Rename a datasource and/or update its caching policy for all dashboards using it. Pass only the fields to change. Names are unique per workspace. Caching is default, disabled, or a duration in seconds. Returns the saved datasource.',
                readOnly: false,
              } satisfies ToolSpec,
            ]
          : []),
        {
          action: 'registerDatasource',
          description:
            'Register a datasource using a provider from listDatasourceProviders. Bring your own providers require connection fields. Credentials are encrypted server-side and never returned. Use previewOnly to inspect without saving. Pass definitions from listMetricCatalogues, with optional local edits.',
          readOnly: false,
        },
      ]
    : [];
  const adminTools: ToolSpec[] = options.isAdmin
    ? [
        ...(!options.dashboardId
          ? ([
              {
                action: 'saveMetricCatalogues',
                description:
                  'Save the organization catalogue list and defaultId using the current revision. Use null for no default.',
                readOnly: false,
              },
              {
                action: 'applyMetricCatalogue',
                description:
                  'Pass one catalogue as definitions. Preview with previewOnly, then apply. Fill gaps by default or set overwrite.',
                readOnly: false,
              },
              {
                action: 'validateCalculatedField',
                description:
                  'Validate a row-level calculated field without saving it. Returns its type and referenced field IDs, or an error position.',
                readOnly: true,
              },
              {
                action: 'upsertCalculatedField',
                description:
                  'Create or update a calculated field. Omit formulaDialect for a portable formula; set it to the datasource dialect for native SQL with {{canonical_field_name}} references. Native expressions are checked by the backend before saving.',
                readOnly: false,
              },
              {
                action: 'validateMetricExpression',
                description:
                  'Validate an aggregate metric expression without saving. Set formulaDialect to the datasource dialect for native SQL with {{canonical_field_name}} references. Returns backend errors for native expressions; omit formulaDialect for portable formulas.',
                readOnly: true,
              },
              {
                action: 'updateFieldMetadata',
                description:
                  'Update field semantics, currency (EUR or USD), label, canonical name, visibility, description, default aggregation, or cast override.',
                readOnly: false,
              },
              {
                action: 'upsertLibraryMetric',
                description:
                  'Create or update a datasource aggregate metric written against canonical field names.',
                readOnly: false,
              },
            ] satisfies ToolSpec[])
          : []),
      ]
    : [];
  return [
    ...viewTools,
    ...createTools,
    ...overviewTools,
    ...editTools,
    ...(options.canManageDataSources && !options.dashboardId
      ? ([
          {
            action: 'listMetricCatalogues',
            description:
              'Read organization catalogues and the default. Pass one catalogue as definitions to registerDatasource with previewOnly before creating.',
            readOnly: true,
          },
          {
            action: 'describeDatasource',
            description: 'Read fields and local aggregate metrics for catalogue generation.',
            readOnly: true,
          },
        ] satisfies ToolSpec[])
      : []),
    ...dataSourceTools,
    ...adminTools,
  ];
}
export function inputSchemaFor(action: ApiRequest['action'], fixed?: Record<string, unknown>) {
  const option = apiRequestSchema.options.find((schema) => schema.shape.action.value === action);
  if (!option) throw new Error(`No API schema exists for ${action}.`);
  return toolSchema(option, fixed);
}

export function toolSchema(option: z.ZodObject, fixed?: Record<string, unknown>) {
  const json = z.toJSONSchema(option, {
    target: 'draft-07',
    unrepresentable: 'any',
    reused: 'ref',
    // Tools describe what an agent may send, so defaulted fields stay optional and unknown keys
    // are not forbidden; zod strips them. This also keeps descriptors within browser size limits.
    io: 'input',
    // Zod writes JavaScript's safe-integer range onto every `.int()`. It tells an agent nothing
    // and costs descriptor budget, and the API still validates the input with the same schema.
    override: ({ jsonSchema }) => {
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
      // Likewise, `format: "date"` already names the shape; zod's long calendar regex adds nothing.
      if (jsonSchema.format === 'date') delete jsonSchema.pattern;
      // A string enum or constant already fixes the type, and widget schemas carry dozens of them.
      if (
        jsonSchema.type === 'string' &&
        (typeof jsonSchema.const === 'string' ||
          jsonSchema.enum?.every((value) => typeof value === 'string'))
      )
        delete jsonSchema.type;
      // Zod wraps some references in a one-item `allOf`, and JSON keys are always strings, so a
      // bare string `propertyNames` adds nothing.
      const [onlyMember, ...others] = jsonSchema.allOf ?? [];
      if (onlyMember && !others.length && Object.keys(jsonSchema).length === 1) {
        delete jsonSchema.allOf;
        Object.assign(jsonSchema, onlyMember);
      }
      if (
        typeof jsonSchema.propertyNames === 'object' &&
        jsonSchema.propertyNames.type === 'string' &&
        Object.keys(jsonSchema.propertyNames).length === 1
      )
        delete jsonSchema.propertyNames;
    },
  });
  // The seven data cards share their filter, source and presentation schemas. Describe
  // those once, keeping the per-card required lists and discriminators in the inner oneOf.
  const definition = json.properties?.definition;
  if (definition && typeof definition === 'object' && definition.oneOf) {
    const cards = definition.oneOf.filter(
      (item) => typeof item === 'object' && item.properties?.dateRangeFieldId,
    );
    if (cards.length > 1) {
      const first = cards[0]!;
      if (typeof first === 'object') {
        const properties = Object.fromEntries(
          Object.entries(first.properties ?? {}).filter(([key, value]) =>
            cards.every(
              (card) =>
                typeof card === 'object' &&
                JSON.stringify(card.properties?.[key]) === JSON.stringify(value),
            ),
          ),
        );
        for (const card of cards)
          if (typeof card === 'object' && card.properties)
            for (const key of Object.keys(properties)) delete card.properties[key];
        definition.oneOf = [
          ...definition.oneOf.filter((item) => !cards.includes(item)),
          { type: 'object', properties, oneOf: cards },
        ];
      }
    }
  }
  // The host already interprets this as a JSON Schema; omit the repeated dialect URI.
  delete json.$schema;
  const removed = new Set(['action', ...Object.keys(fixed ?? {})]);
  if (json.properties) for (const key of removed) delete json.properties[key];
  if (json.required) json.required = json.required.filter((key) => !removed.has(key));
  const compact = JSON.stringify(inlineSingleUseDefinitions(compactSchema(json)));
  // Zod's generated definition names repeat on every reference and mean nothing to an agent.
  return JSON.parse(compact.replaceAll('__schema', 's')) as Record<string, unknown>;
}

const definitionRef = /"\$ref":"#\/definitions\/([^"]+)"/g;

/**
 * Moves definitions referenced only once back to where they are used: the reference and the
 * definition's key cost more than they save, and refined objects turn every field into one.
 */
function inlineSingleUseDefinitions(schema: unknown) {
  const { definitions, ...root } = schema as Record<string, unknown> & {
    definitions?: Record<string, unknown>;
  };
  if (!definitions) return schema;
  const uses = new Map<string, number>();
  for (const [, name] of JSON.stringify(schema).matchAll(definitionRef))
    uses.set(name, (uses.get(name) ?? 0) + 1);
  const inline = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(inline);
    if (!node || typeof node !== 'object') return node;
    const ref = (node as { $ref?: unknown }).$ref;
    const name = typeof ref === 'string' ? ref.replace('#/definitions/', '') : undefined;
    if (name && uses.get(name) === 1) return inline(definitions[name]);
    return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, inline(item)]));
  };
  const kept = Object.entries(definitions).filter(([name]) => uses.get(name) !== 1);
  return {
    ...(inline(root) as object),
    ...(kept.length ? { definitions: inline(Object.fromEntries(kept)) } : {}),
  };
}

/**
 * Drops JSON Schema noise that tells an agent nothing, to stay within the descriptor budget:
 * - the long regex zod adds next to a `format` that already names the shape (the API validates it)
 * - `allOf` wrappers around a single reference, which zod adds to optional reused schemas
 * - `propertyNames: { type: 'string' }`, which every JSON object key already satisfies
 * - empty `required` lists
 * Only schema keywords are walked, so property names and default values are never touched.
 */
function compactSchema(node: unknown): unknown {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const { allOf, pattern, propertyNames, required, ...rest } = node as Record<string, unknown>;
  if (Array.isArray(allOf) && allOf.length === 1 && Object.keys(node).length === 1)
    return compactSchema(allOf[0]);
  const schemaMap = (value: unknown) =>
    value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, compactSchema(item)]))
      : value;
  const schemaList = (value: unknown) => (Array.isArray(value) ? value.map(compactSchema) : value);
  return {
    ...rest,
    ...(pattern === undefined || rest.format !== undefined ? {} : { pattern }),
    ...(required === undefined || (Array.isArray(required) && !required.length)
      ? {}
      : { required }),
    ...(propertyNames === undefined ||
    JSON.stringify(propertyNames) === JSON.stringify({ type: 'string' })
      ? {}
      : { propertyNames: compactSchema(propertyNames) }),
    ...(allOf === undefined ? {} : { allOf: schemaList(allOf) }),
    ...(rest.properties === undefined ? {} : { properties: schemaMap(rest.properties) }),
    ...(rest.definitions === undefined ? {} : { definitions: schemaMap(rest.definitions) }),
    ...(rest.items === undefined ? {} : { items: compactSchema(rest.items) }),
    ...(rest.additionalProperties === undefined
      ? {}
      : { additionalProperties: compactSchema(rest.additionalProperties) }),
    ...(rest.anyOf === undefined ? {} : { anyOf: schemaList(rest.anyOf) }),
    ...(rest.oneOf === undefined ? {} : { oneOf: schemaList(rest.oneOf) }),
  };
}

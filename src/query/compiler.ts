import { quoteSqlIdentifier, type SqlDialect } from './dialect';
import type {
  Aggregation,
  ControlState,
  DashboardDocument,
  SemanticType,
  WidgetDefinition,
} from '#/domain/schema';
import { semanticTypeLabel } from '#/domain/datasource-fields';
import { expressionMetricName } from '#/domain/query-result';
import { resolveDateRange } from '#/domain/dates';
import { filterConditionValues, isIncompleteFilterCondition } from '#/domain/widget-editing';
import { resolveDateGranularity } from '#/domain/date-granularity';
import type {
  CalculatedFieldRecord,
  DataSourceRecord,
  FieldRecord,
  LibraryMetricRecord,
} from './types';
import {
  compileFormula,
  formulaIdentifiers,
  formulaTypeForSemanticType,
  type FormulaField,
  type FormulaType,
} from './formula';

export interface QueryContext {
  dashboard: DashboardDocument;
  definition: WidgetDefinition;
  dataSource: DataSourceRecord;
  fields: FieldRecord[];
  calculatedFields: CalculatedFieldRecord[];
  libraryMetrics: LibraryMetricRecord[];
  controlState: ControlState;
  bucketName: string;
  sourceSql?: string;
  resolvedControls?: Array<{ fieldId: string; values: unknown[] }>;
  offset?: number;
  // Return one row with min_N and max_N per metric over every data row instead of a page.
  scaleBounds?: boolean;
  dateBucketTarget?: number;
  dialect?: SqlDialect;
}

export interface CompiledQuery {
  sql: string;
  parameters: unknown[];
  definitions: Array<{ name: string; expression: string; description: string | null }>;
}

export function compileWidgetQuery(context: QueryContext): CompiledQuery {
  const quoteIdentifier = (value: string) => quoteSqlIdentifier(value, context.dialect);
  const definition = context.definition;
  if (!('dateRangeFieldId' in definition))
    throw new Error('This widget does not query a datasource.');
  const dimensions = widgetDimensions(definition);
  const metrics = widgetMetrics(definition);
  const dateRange = context.controlState.dateRange ?? context.dashboard.defaultDateRange;
  const resolved = resolveDateRange(dateRange, context.dashboard.timezone);
  const dimensionExpressions = dimensions.map((dimension) =>
    dimensionExpression(dimension, context, resolved),
  );
  const definitions: CompiledQuery['definitions'] = [];
  const select = [
    ...dimensionExpressions.map(
      (expression, index) =>
        `${expression} AS ${quoteSqlIdentifier(`dimension_${index + 1}`, context.dialect)}`,
    ),
    ...metrics.map((metric, index) => {
      const compiled = metricExpression(metric, context, definitions);
      return `${compiled} AS ${quoteIdentifier(`metric_${index + 1}`)}`;
    }),
    ...(definition.type === 'gauge' && definition.upperLimit?.kind === 'library'
      ? [
          `${metricExpression(
            {
              source: { kind: 'library', libraryMetricId: definition.upperLimit.libraryMetricId },
              dataType: 'number',
            },
            context,
            definitions,
          )} AS ${quoteIdentifier('upper_limit')}`,
        ]
      : []),
  ];
  const parameters: unknown[] = [];
  const conditions: string[] = [];
  conditions.push(
    `${comparisonField(definition.dateRangeFieldId, context, true)} BETWEEN ${comparisonParameter(definition.dateRangeFieldId, context, true)} AND ${comparisonParameter(definition.dateRangeFieldId, context, true)}`,
  );
  parameters.push(resolved.start, resolved.end);
  if (definition.filter) conditions.push(compileFilter(definition.filter, context, parameters));
  for (const control of context.resolvedControls ?? []) {
    if (!control.values.length) continue;
    const field = comparisonField(control.fieldId, context);
    parameters.push(...control.values);
    conditions.push(
      `${field} IN (${control.values.map(() => comparisonParameter(control.fieldId, context)).join(', ')})`,
    );
  }
  const source = context.sourceSql
    ? context.sourceSql
    : compileSourceSql(context.dataSource, context.bucketName);
  const tableRowDimensions = definition.type === 'table' ? definition.dimensions : [];
  const pivotPosition =
    definition.type === 'table' && definition.pivotDimension ? dimensions.length : undefined;
  const groupedTable =
    definition.type === 'table' &&
    tableRowDimensions.length > 0 &&
    (definition.showSummaryRow || (definition.showSubtotals && tableRowDimensions.length > 1));
  if (groupedTable) {
    select.push(
      context.dialect === 'bigquery'
        ? `(${dimensionExpressions
            .slice(0, tableRowDimensions.length)
            .map(
              (expression, index) =>
                `GROUPING(${expression}) * ${2 ** (tableRowDimensions.length - index - 1)}`,
            )
            .join(' + ')}) AS ${quoteIdentifier('__grouping')}`
        : `GROUPING(${dimensionExpressions.slice(0, tableRowDimensions.length).join(', ')}) AS ${quoteIdentifier('__grouping')}`,
    );
  }
  const dimensionPositions = dimensions.map((_, index) =>
    context.dialect === 'bigquery'
      ? quoteIdentifier(`dimension_${index + 1}`)
      : context.dialect === 'clickhouse'
        ? dimensionExpressions[index]
        : index + 1,
  );
  const pivotPositions = pivotPosition === undefined ? [] : [dimensionPositions[pivotPosition - 1]];
  const groupingSets = groupedTable
    ? [
        `(${dimensionPositions.join(', ')})`,
        ...(definition.type === 'table' && definition.showSubtotals && tableRowDimensions.length > 1
          ? [`(${[dimensionPositions[0], ...pivotPositions].join(', ')})`]
          : []),
        ...(definition.type === 'table' && definition.showSummaryRow
          ? [`(${pivotPositions.join(', ')})`]
          : []),
      ]
    : [];
  const groupBy = dimensions.length
    ? groupedTable
      ? ` GROUP BY GROUPING SETS (${groupingSets.join(', ')})`
      : ` GROUP BY ${dimensionPositions.join(', ')}`
    : '';
  const explicitSort =
    'sort' in definition && definition.sort?.length
      ? compileSort(definition.sort, dimensions)
      : undefined;
  const stableDimensions = dimensions.map((_, index) => `${index + 1} ASC`).join(', ');
  const subtotalGroups =
    definition.type === 'table' && definition.showSubtotals && tableRowDimensions.length > 1;
  // A sort on the first dimension orders the subtotal groups themselves; any other sort orders
  // rows within each group.
  const groupDirection =
    definition.type === 'table' &&
    definition.sort?.[0]?.target.kind === 'dimension' &&
    definition.sort[0].target.fieldId === tableRowDimensions[0]?.fieldId
      ? definition.sort[0].direction.toUpperCase()
      : 'ASC';
  // Subtotal tables keep each subtotal under its group. The grand total has a NULL first
  // dimension, and engines disagree where NULLs sort (BigQuery puts them first), so pin it last.
  // Totals then follow their detail rows, so a summary row alone stays at the bottom.
  const order = groupedTable
    ? [
        subtotalGroups ? `1 ${groupDirection} NULLS LAST` : undefined,
        `${quoteIdentifier('__grouping')} ASC`,
        explicitSort,
        stableDimensions,
      ]
        .filter(Boolean)
        .join(', ')
    : [explicitSort, stableDimensions].filter(Boolean).join(', ');
  const orderBy = order ? ` ORDER BY ${order}` : '';
  if (context.scaleBounds) {
    const bounds = metrics.flatMap((_, index) => {
      const column = quoteIdentifier(`metric_${index + 1}`);
      return [
        `MIN(${column}) AS ${quoteIdentifier(`min_${index + 1}`)}`,
        `MAX(${column}) AS ${quoteIdentifier(`max_${index + 1}`)}`,
      ];
    });
    return {
      sql: `SELECT ${bounds.join(', ')} FROM (SELECT ${select.join(', ')} FROM ${source} WHERE ${conditions.join(' AND ')}${groupBy}) AS scaled${groupedTable ? ` WHERE ${quoteIdentifier('__grouping')} = 0` : ''}`,
      parameters,
      definitions,
    };
  }
  const limit = widgetLimit(definition);
  return {
    sql: `SELECT ${select.join(', ')} FROM ${source} WHERE ${conditions.join(' AND ')}${groupBy}${orderBy}${limit ? ` LIMIT ${context.offset === undefined ? limit : limit + 1}` : ''}${context.offset ? ` OFFSET ${context.offset}` : ''}`,
    parameters,
    definitions,
  };
}

function dimensionExpression(
  dimension: ReturnType<typeof widgetDimensions>[number],
  context: QueryContext,
  range: { start: string; end: string },
) {
  const expression = fieldExpression(dimension.fieldId, context);
  const field = [...context.fields, ...context.calculatedFields].find(
    (candidate) => candidate.id === dimension.fieldId,
  );
  if (field?.semanticType !== 'date') return expression;
  const granularity = resolveDateGranularity(
    dimension.dateGranularity ?? (context.definition.type === 'table' ? 'raw' : 'auto'),
    range,
    context.dateBucketTarget ?? 60,
  );
  if (context.dialect === 'bigquery')
    return granularity === 'raw'
      ? `CAST(${expression} AS DATE)`
      : `DATE_TRUNC(CAST(${expression} AS DATE), ${granularity === 'week' ? 'WEEK(MONDAY)' : granularity.toUpperCase()})`;
  return granularity === 'raw' ? expression : `DATE_TRUNC('${granularity}', ${expression})`;
}

function widgetDimensions(definition: WidgetDefinition) {
  if (definition.type === 'line' || definition.type === 'combo') return [definition.dimension];
  if (definition.type === 'bar' || definition.type === 'pie') {
    return [
      definition.dimension,
      ...(definition.breakdownDimension ? [definition.breakdownDimension] : []),
    ];
  }
  return definition.type === 'table'
    ? [...definition.dimensions, ...(definition.pivotDimension ? [definition.pivotDimension] : [])]
    : [];
}

function widgetMetrics(definition: WidgetDefinition) {
  if (
    definition.type === 'scorecard' ||
    definition.type === 'gauge' ||
    definition.type === 'bar' ||
    definition.type === 'pie'
  )
    return [definition.metric];
  return definition.type === 'line' || definition.type === 'combo' || definition.type === 'table'
    ? definition.metrics
    : [];
}

function metricExpression(
  metric: ReturnType<typeof widgetMetrics>[number],
  context: QueryContext,
  definitions: CompiledQuery['definitions'],
) {
  if (metric.source.kind === 'field') {
    assertAggregationType(metric.source.aggregation, metric.source.fieldId, context);
    const expression = fieldExpression(metric.source.fieldId, context);
    if (metric.source.aggregation === 'median' && context.dialect === 'clickhouse') {
      // Widen integer operands before addition. Keep decimal scale and empty-result nulls.
      return `arrayReduce('sumOrNull', arrayMap(value -> CAST(value, replaceRegexpOne(toTypeName(value), 'U?Int[0-9]+', 'Float64')), [quantileExactLow(0.5)(${expression}), quantileExactHigh(0.5)(${expression})])) / 2`;
    }
    if (metric.source.aggregation === 'median' && context.dialect === 'bigquery') {
      const values = `ARRAY_AGG(${expression} IGNORE NULLS ORDER BY ${expression})`;
      return `(CAST(${values}[SAFE_OFFSET(DIV(COUNT(${expression}) - 1, 2))] AS BIGNUMERIC) / 2 + CAST(${values}[SAFE_OFFSET(DIV(COUNT(${expression}), 2))] AS BIGNUMERIC) / 2)`;
    }
    const aggregation = {
      sum: 'SUM',
      average: 'AVG',
      count: 'COUNT',
      countDistinct: 'COUNT(DISTINCT',
      min: 'MIN',
      max: 'MAX',
      median: 'MEDIAN',
      standardDeviation: context.dialect === 'clickhouse' ? 'stddevSampStable' : 'STDDEV_SAMP',
      variance: context.dialect === 'clickhouse' ? 'varSampStable' : 'VAR_SAMP',
    }[metric.source.aggregation];
    return metric.source.aggregation === 'countDistinct'
      ? `COUNT(DISTINCT ${expression})`
      : `${aggregation}(${expression})`;
  }
  if (metric.source.kind === 'expression') {
    const compiled = compileFormula(metric.source.expression, {
      formulaDialect: metric.source.formulaDialect,
      mode: 'aggregate',
      fields: formulaFields(context),
      dialect: context.dialect,
    });
    assertNumericMetric(compiled.type, metric.userDefinedName ?? expressionMetricName);
    definitions.push({
      name: metric.userDefinedName ?? expressionMetricName,
      expression: metric.source.expression,
      description: null,
    });
    return compiled.sql;
  }
  const libraryMetricId = metric.source.libraryMetricId;
  const library = context.libraryMetrics.find((item) => item.id === libraryMetricId);
  if (!library) throw new Error(`Unknown library metric ${libraryMetricId}.`);
  definitions.push({
    name: library.name,
    expression: library.expression,
    description: library.description,
  });
  const compiled = compileFormula(library.expression, {
    formulaDialect: library.formulaDialect,
    mode: 'aggregate',
    fields: formulaFields(context),
    dialect: context.dialect,
  });
  assertNumericMetric(compiled.type, `Library metric ${library.name}`);
  return compiled.sql;
}

function fieldExpression(fieldId: string, context: FilterContext) {
  const field = context.fields.find((item) => item.id === fieldId);
  if (field) {
    const identifier = quoteSqlIdentifier(field.columnName, context.dialect);
    return field.castTo
      ? `CAST(${identifier} AS ${safeCast(field.castTo, context.dialect)})`
      : identifier;
  }
  const calculated = context.calculatedFields.find((item) => item.id === fieldId);
  if (!calculated) throw new Error(`Unknown field ${fieldId}.`);
  const resolved = formulaFields(context).find(
    (field) =>
      field.canonicalName.toLocaleLowerCase('en-US') ===
      calculated.canonicalName.toLocaleLowerCase('en-US'),
  );
  if (!resolved) throw new Error(`Unknown calculated field ${calculated.canonicalName}.`);
  return resolved.sql;
}

export function compileLibraryExpression(
  expression: string,
  context: Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>,
) {
  return validateAggregateFormula(expression, context).sql;
}

export function validateAggregateFormula(
  expression: string,
  context: Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>,
  semanticType?: SemanticType,
  formulaDialect?: SqlDialect | null,
) {
  const compiled = compileFormula(expression, {
    formulaDialect,
    type: semanticType ? formulaTypeForSemanticType(semanticType) : undefined,
    mode: 'aggregate',
    fields: formulaFields(context),
    dialect: context.dialect,
  });
  const expected = semanticType ? formulaTypeForSemanticType(semanticType) : undefined;
  if (semanticType && compiled.type !== expected && compiled.type !== 'null')
    throw new Error(
      `Formula returns ${compiled.type}, but ${semanticTypeLabel(semanticType)} metrics require ${expected}.`,
    );
  return compiled;
}

export function validateRowFormula(
  expression: string,
  context: Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>,
  semanticType?: SemanticType,
  formulaDialect?: SqlDialect | null,
) {
  const compiled = compileFormula(expression, {
    formulaDialect,
    type: semanticType ? formulaTypeForSemanticType(semanticType) : undefined,
    mode: 'row',
    fields: formulaFields(context),
    dialect: context.dialect,
  });
  const expected = semanticType ? formulaTypeForSemanticType(semanticType) : undefined;
  if (semanticType && compiled.type !== expected && compiled.type !== 'null')
    throw new Error(
      `Formula returns ${compiled.type}, but ${semanticTypeLabel(semanticType)} fields require ${expected}.`,
    );
  return compiled;
}

type FilterContext = Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>;
export function compileFilter(
  filter: NonNullable<Extract<WidgetDefinition, { type: 'table' }>['filter']>,
  context: FilterContext,
  parameters: unknown[],
): string {
  // A condition still waiting for its value is left out rather than compared against nothing.
  const complete = filter.conditions.filter((condition) => !isIncompleteFilterCondition(condition));
  function predicate(condition: (typeof complete)[number]): string {
    const typed = condition.typed || condition.operator === 'between';
    const date = typed && isDateField(condition.fieldId, context);
    const rawField = comparisonField(condition.fieldId, context);
    const field =
      !date || context.dialect === 'bigquery'
        ? rawField
        : context.dialect === 'clickhouse'
          ? `toDate32(${rawField})`
          : `CAST(${rawField} AS DATE)`;
    const text =
      context.dialect === 'clickhouse'
        ? `toString(${field})`
        : `CAST(${field} AS ${context.dialect === 'bigquery' ? 'STRING' : 'VARCHAR'})`;
    const metadata =
      context.fields.find((f) => f.id === condition.fieldId) ??
      context.calculatedFields.find((f) => f.id === condition.fieldId);
    const numeric =
      context.dialect !== 'bigquery' &&
      typed &&
      metadata &&
      formulaTypeForSemanticType(metadata.semanticType) === 'number';
    function parameter(value: unknown) {
      parameters.push(value);
      // Keep string-encoded integers and decimal thresholds exact, even beyond 2^53.
      if (numeric) {
        const scale = String(value).split('.')[1]?.length ?? 0;
        if (context.dialect === 'clickhouse') {
          // Float32 equality needs the same rounding as the physical column.
          const type = `toTypeName(${field})`;
          const fallback =
            typeof value === 'number' && !Number.isInteger(value)
              ? 'Float64'
              : `Decimal(76,${scale})`;
          return `CAST(?, multiIf(position(${type}, 'Float32') > 0, 'Float32', position(${type}, 'Float64') > 0, 'Float64', '${fallback}'))`;
        }
        // DuckDB otherwise rounds a string threshold to the integer column type.
        if (typeof value === 'string') return `CAST(? AS DECIMAL(38, ${scale}))`;
      }
      if (context.dialect === 'clickhouse' && date) return 'toDate32(?)';
      return comparisonParameter(condition.fieldId, context);
    }
    if (condition.operator === 'between') {
      const [low, high] = filterConditionValues(condition);
      return `(${field} BETWEEN ${parameter(low)} AND ${parameter(high)})`;
    }
    if (condition.operator === 'regexContains' || condition.operator === 'regexMatch') {
      const pattern =
        condition.operator === 'regexMatch' ? `^(?:${condition.value})$` : String(condition.value);
      // ClickHouse alone enables dot-all by default. Explicit flags in the pattern still win.
      parameters.push(context.dialect === 'clickhouse' ? `(?-s)${pattern}` : pattern);
      const fn =
        context.dialect === 'clickhouse'
          ? 'match'
          : context.dialect === 'bigquery'
            ? 'REGEXP_CONTAINS'
            : 'regexp_matches';
      return `${fn}(${text}, ?)`;
    }
    if (
      condition.operator === 'literalContains' ||
      condition.operator === 'startsWith' ||
      condition.operator === 'endsWith'
    ) {
      parameters.push(condition.value);
      const fn =
        condition.operator === 'literalContains'
          ? context.dialect === 'clickhouse'
            ? 'positionUTF8'
            : 'strpos'
          : context.dialect === 'clickhouse'
            ? condition.operator
            : condition.operator === 'startsWith'
              ? 'STARTS_WITH'
              : 'ENDS_WITH';
      const lower = context.dialect === 'clickhouse' ? 'lowerUTF8' : 'LOWER';
      return `${fn}(${lower}(${text}), ${lower}(?))${condition.operator === 'literalContains' ? ' > 0' : ''}`;
    }
    if (condition.operator === 'isEmpty') return `(${field} IS NULL OR ${text} = '')`;
    if (condition.operator === 'isNotEmpty') return `(${field} IS NOT NULL AND ${text} <> '')`;
    const operators = {
      equals: '=',
      notEquals: '<>',
      greaterThan: '>',
      greaterThanOrEqual: '>=',
      lessThan: '<',
      lessThanOrEqual: '<=',
    } as const;
    if (condition.operator in operators) {
      return `${field} ${operators[condition.operator as keyof typeof operators]} ${parameter(condition.value)}`;
    }
    if (condition.operator === 'contains' || condition.operator === 'notContains') {
      parameters.push(`%${String(condition.value ?? '')}%`);
      if (context.dialect === 'bigquery')
        return `${condition.operator === 'notContains' ? 'NOT ' : ''}(LOWER(CAST(${field} AS STRING)) LIKE LOWER(?))`;
      return `${field} ${condition.operator === 'notContains' ? 'NOT ' : ''}ILIKE ?`;
    }
    const values = filterConditionValues(condition);
    // ClickHouse IN coerces each value to the column type, losing fractional thresholds.
    if (numeric && context.dialect === 'clickhouse')
      return `${condition.operator === 'notIn' ? 'NOT ' : ''}(${values.map((v) => `${field} = ${parameter(v)}`).join(' OR ')})`;
    return `${field} ${condition.operator === 'notIn' ? 'NOT ' : ''}IN (${values.map(parameter).join(', ')})`;
  }
  const conditions = complete.map((c) => (c.exclude ? `NOT (${predicate(c)})` : predicate(c)));
  const first = `(${conditions.join(filter.connector === 'or' ? ' OR ' : ' AND ') || 'TRUE'})`;
  return [
    first,
    ...(filter.and ?? []).map((group) => compileFilter(group, context, parameters)),
  ].join(' AND ');
}

// Field side of a filter, control, drill or date range predicate. BigQuery date dimensions are
// emitted as DATE, so date fields are compared at day precision regardless of column type. The
// date range field is always a date predicate, whatever semantic type the editor assigned it.
function comparisonField(
  fieldId: string,
  context: FilterContext,
  asDate = isDateField(fieldId, context),
) {
  const expression = fieldExpression(fieldId, context);
  return context.dialect === 'bigquery' && asDate ? `CAST(${expression} AS DATE)` : expression;
}

// Parameter side of the same predicates. Control, drill and filter values arrive as strings and
// GoogleSQL does not coerce string parameters to numbers or dates, unlike string literals.
function comparisonParameter(
  fieldId: string,
  context: FilterContext,
  asDate = isDateField(fieldId, context),
) {
  if (context.dialect !== 'bigquery') return '?';
  if (asDate) return 'CAST(? AS DATE)';
  const raw = context.fields.find((field) => field.id === fieldId);
  const field = raw ?? context.calculatedFields.find((field) => field.id === fieldId);
  const type = raw?.castTo
    ? safeCast(raw.castTo, 'bigquery')
    : field && formulaTypeForSemanticType(field.semanticType) === 'number'
      ? 'BIGNUMERIC'
      : undefined;
  return type ? `CAST(? AS ${type})` : '?';
}

function isDateField(fieldId: string, context: FilterContext) {
  const field =
    context.fields.find((field) => field.id === fieldId) ??
    context.calculatedFields.find((field) => field.id === fieldId);
  return field !== undefined && formulaTypeForSemanticType(field.semanticType) === 'date';
}

function compileSort(
  sort: NonNullable<Extract<WidgetDefinition, { type: 'table' }>['sort']>,
  dimensions: ReturnType<typeof widgetDimensions>,
) {
  return sort
    .map((item) => {
      if (item.target.kind === 'metric')
        return `${dimensions.length + item.target.index + 1} ${item.direction.toUpperCase()}`;
      const fieldId = item.target.fieldId;
      const position = dimensions.findIndex((dimension) => dimension.fieldId === fieldId) + 1;
      if (position < 1) throw new Error(`Cannot sort by unknown dimension ${fieldId}.`);
      return `${position} ${item.direction.toUpperCase()}`;
    })
    .join(', ');
}

function widgetLimit(definition: WidgetDefinition) {
  if (definition.type === 'table') return definition.resultLimit.amount;
  if (definition.type === 'bar' || definition.type === 'pie') return definition.limit;
  return undefined;
}

export function compileSourceSql(dataSource: DataSourceRecord, bucketName: string) {
  return compileSourceSqlFromBaseUrl(dataSource, `r2://${bucketName}`);
}

export function compileSourceSqlFromBaseUrl(
  dataSource: DataSourceRecord,
  baseUrl: string,
  objectKeys?: string[],
) {
  if (dataSource.location.kind !== 'object' && dataSource.location.kind !== 'prefix')
    throw new Error('File source required.');
  const key =
    dataSource.location.kind === 'prefix'
      ? `${dataSource.location.key}*.${dataSource.location.format}`
      : dataSource.location.key;
  const keys = objectKeys ?? [key];
  return compileSourceSqlFromUrls(
    dataSource,
    keys.map((objectKey) => sourceUrl(baseUrl, objectKey)),
  );
}

export function compileSourceSqlFromUrls(dataSource: DataSourceRecord, urls: string[]) {
  if (dataSource.location.kind !== 'object' && dataSource.location.kind !== 'prefix')
    throw new Error('File source required.');
  const uris = urls.map((url) => sqlString(url));
  const source = uris.length === 1 ? uris[0] : `[${uris.join(', ')}]`;
  return dataSource.location.format === 'csv'
    ? `read_csv_auto(${source}, header = true)`
    : `read_parquet(${source})`;
}

function sourceUrl(baseUrl: string, key: string) {
  const base = baseUrl.replace(/\/$/u, '');
  if (base.startsWith('r2://')) return `${base}/${key}`;
  return `${base}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

function sqlString(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}
function safeCast(value: string, dialect?: SqlDialect) {
  if (dialect === 'bigquery') {
    const types: Record<string, string> = {
      VARCHAR: 'STRING',
      TEXT: 'STRING',
      BIGINT: 'INT64',
      INTEGER: 'INT64',
      DOUBLE: 'FLOAT64',
      FLOAT: 'FLOAT64',
      BOOLEAN: 'BOOL',
      'TIMESTAMP WITH TIME ZONE': 'TIMESTAMP',
    };
    if (types[value.toUpperCase()]) return types[value.toUpperCase()];
    if (/^DECIMAL\(/iu.test(value)) return 'BIGNUMERIC';
  }
  if (!/^[A-Z][A-Z0-9_]*(?:\([0-9, ]+\))?$/iu.test(value))
    throw new Error(`Invalid cast type ${value}.`);
  return value;
}

function rawFormulaFields(fields: FieldRecord[], dialect?: SqlDialect): FormulaField[] {
  return fields.map((field) => ({
    canonicalName: field.canonicalName,
    sql: field.castTo
      ? `CAST(${quoteSqlIdentifier(field.columnName, dialect)} AS ${safeCast(field.castTo, dialect)})`
      : quoteSqlIdentifier(field.columnName, dialect),
    type: formulaTypeForSemanticType(field.semanticType),
  }));
}

export function formulaFields(
  context: Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>,
): FormulaField[] {
  const raw = rawFormulaFields(context.fields, context.dialect);
  const rawNames = new Set(raw.map((field) => field.canonicalName.toLocaleLowerCase('en-US')));
  const calculatedByName = new Map<string, CalculatedFieldRecord>();
  for (const field of context.calculatedFields) {
    const key = field.canonicalName.toLocaleLowerCase('en-US');
    // Keep reading legacy data that predates collision checks. Raw fields have always won.
    if (rawNames.has(key)) continue;
    if (calculatedByName.has(key))
      throw new Error(`Calculated field name ${field.canonicalName} is ambiguous.`);
    calculatedByName.set(key, field);
  }
  if (calculatedByName.size > 256) throw new Error('Too many calculated fields. Use at most 256.');
  let totalSqlLength = 0;
  const resolved = new Map<string, FormulaField>();
  const resolving: string[] = [];

  const resolve = (key: string): FormulaField => {
    const cached = resolved.get(key);
    if (cached) return cached;
    const cycleStart = resolving.indexOf(key);
    if (cycleStart >= 0) {
      const cycle = [...resolving.slice(cycleStart), key].map(
        (name) => calculatedByName.get(name)?.canonicalName ?? name,
      );
      throw new Error(`Calculated field cycle: ${cycle.join(' -> ')}.`);
    }
    const field = calculatedByName.get(key);
    if (!field) throw new Error(`Unknown calculated field ${key}.`);
    if (resolving.length >= 64) throw new Error('Calculated field dependencies exceed 64 levels.');
    resolving.push(key);
    try {
      for (const identifier of formulaIdentifiers(field.expression, field.formulaDialect)) {
        const dependency = identifier.toLocaleLowerCase('en-US');
        if (calculatedByName.has(dependency)) resolve(dependency);
      }
      const compiled = compileFormula(field.expression, {
        formulaDialect: field.formulaDialect,
        type: formulaTypeForSemanticType(field.semanticType),
        mode: 'row',
        fields: [...raw, ...resolved.values()],
        dialect: context.dialect,
      });
      const result: FormulaField = {
        canonicalName: field.canonicalName,
        sql: `(${compiled.sql})`,
        type: compiled.type,
      };
      totalSqlLength += result.sql.length;
      if (totalSqlLength > 1_000_000)
        throw new Error('Formula expansion exceeds the calculated field SQL limit.');
      resolved.set(key, result);
      return result;
    } finally {
      resolving.pop();
    }
  };

  for (const key of calculatedByName.keys()) resolve(key);
  return [...raw, ...resolved.values()];
}

export function assertCalculatedFieldNameAvailable(
  canonicalName: string,
  context: Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>,
  editingId?: string,
) {
  const key = canonicalName.toLocaleLowerCase('en-US');
  const raw = context.fields.find(
    (field) => field.canonicalName.toLocaleLowerCase('en-US') === key,
  );
  if (raw) throw new Error(`Field ID ${canonicalName} is already used by raw field ${raw.label}.`);
  const calculated = context.calculatedFields.find(
    (field) => field.id !== editingId && field.canonicalName.toLocaleLowerCase('en-US') === key,
  );
  if (calculated)
    throw new Error(`Field ID ${canonicalName} is already used by ${calculated.label}.`);
}

function assertAggregationType(
  aggregation: Aggregation,
  fieldId: string,
  context: Pick<QueryContext, 'fields' | 'calculatedFields' | 'dialect'>,
) {
  if (aggregation === 'count' || aggregation === 'countDistinct') return;
  const field = context.fields.find((item) => item.id === fieldId);
  const calculated = context.calculatedFields.find((item) => item.id === fieldId);
  const type = field
    ? formulaTypeForSemanticType(field.semanticType)
    : calculated
      ? formulaFields(context).find(
          (candidate) =>
            candidate.canonicalName.toLocaleLowerCase('en-US') ===
            calculated.canonicalName.toLocaleLowerCase('en-US'),
        )?.type
      : undefined;
  if (!type) throw new Error(`Unknown field ${fieldId}.`);
  if (type !== 'number')
    throw new Error(`${aggregation} requires a numeric field, received ${type}.`);
}

function assertNumericMetric(type: FormulaType, name: string) {
  if (type !== 'number') throw new Error(`${name} must return a number, received ${type}.`);
}

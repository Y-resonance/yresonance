import type { SqlDialect } from './dialect';
import type {
  Currency,
  DatasourceCachePolicy,
  DataSourceLocation,
  FieldRole,
  SemanticType,
} from '#/domain/schema';

export interface DataSourceRecord {
  id: string;
  workspaceId: string;
  name: string;
  connectorType: string;
  location: DataSourceLocation;
  cachePolicy?: DatasourceCachePolicy;
  version: string;
}

export interface FieldRecord {
  defaultAggregation?: string | null;
  id: string;
  dataSourceId: string;
  columnName: string;
  canonicalName: string;
  label: string;
  role: FieldRole;
  semanticType: SemanticType;
  /** Only read when semanticType is currency. Absent means EUR. */
  currency?: Currency;
  description: string | null;
  hidden: boolean;
  castTo: string | null;
  sampleValues: unknown[] | null;
  cardinality: number | null;
}

export interface CalculatedFieldRecord {
  id: string;
  dataSourceId: string;
  canonicalName: string;
  label: string;
  expression: string;
  formulaDialect?: SqlDialect | null;
  role: FieldRole;
  semanticType: SemanticType;
  description: string | null;
}

export interface LibraryMetricRecord {
  dataSourceId?: string | null;
  id: string;
  canonicalName: string;
  name: string;
  expression: string;
  formulaDialect?: SqlDialect | null;
  semanticType: SemanticType;
  description: string | null;
}

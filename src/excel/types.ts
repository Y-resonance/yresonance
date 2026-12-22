import type { WidgetQueryResult } from '../domain/export-data';
import type { WidgetDefinition } from '../domain/schema';

export type ExcelSheet = { name: string } & (
  | { kind: 'data'; definition: WidgetDefinition; result: WidgetQueryResult; range?: string }
  | { kind: 'text'; markdown: string }
  | { kind: 'image'; content: ArrayBuffer; format: 'png' | 'jpeg'; width: number; height: number }
);

export type ExcelExporter = (
  workspaceId: string,
  sheets: AsyncIterable<ExcelSheet>,
  signal: AbortSignal,
) => Promise<Blob>;

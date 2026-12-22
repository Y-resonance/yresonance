import { sizeError } from '../domain/export-data';
import { ApiError } from '../server/errors';
import type { ExcelExporter, ExcelSheet } from './types';

// Internal transport only. Keep binary images out of JSON and cap the serialized
// input independently of the workbook's cell count (a cell can contain 32K characters).
const maxBytes = 40_000_000;
export function containerExporter(
  send: (workspaceId: string, request: Request) => Promise<Response>,
): ExcelExporter {
  return async (workspaceId, sheets, signal) => {
    const body = new FormData();
    let size = 0;
    for await (const sheet of sheets) {
      const metadata = new Blob([JSON.stringify(sheet)]);
      size += metadata.size;
      body.append('sheet', metadata);
      if (sheet.kind === 'image') {
        size += sheet.content.byteLength;
        body.append('image', new Blob([sheet.content]));
      }
      if (size > maxBytes) throw new Error(sizeError);
    }
    const response = await send(
      workspaceId,
      new Request('http://query-engine/excel', { method: 'POST', signal, body }),
    );
    if (response.status === 413) throw new Error(sizeError);
    if (response.status === 503)
      throw new ApiError(503, 'export_busy', 'Excel export is busy. Please retry shortly.');
    if (!response.ok) throw new Error('Excel generation failed.');
    return response.blob();
  };
}

export async function receiveWorkbook(request: Request, run: ExcelExporter) {
  try {
    async function* sheets() {
      const data = await request.formData();
      const images = data.getAll('image').values();
      for (const file of data.getAll('sheet')) {
        if (typeof file === 'string') throw new Error('Missing sheet metadata');
        const sheet: ExcelSheet = JSON.parse(await file.text());
        if (sheet.kind === 'image') {
          const image = images.next().value;
          if (!image || typeof image === 'string') throw new Error('Missing image');
          sheet.content = await image.arrayBuffer();
        }
        yield sheet;
      }
    }
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(300_000)]);
    return new Response(await run('', sheets(), signal));
  } catch (error) {
    const status =
      error instanceof ApiError
        ? error.status
        : error instanceof Error && error.message === sizeError
          ? 413
          : 500;
    console.error('yresonance.excel_failed', { status });
    return new Response(null, { status });
  }
}

import { parentPort } from 'node:worker_threads';
import type { ExcelSheet } from './types';
import { createWorkbook } from './write';

const port = parentPort!;
const book = createWorkbook();
port.on('message', async (sheet: ExcelSheet | null) => {
  try {
    if (sheet) {
      book.add(sheet);
      port.postMessage(null);
    } else {
      const file = await book.finish().arrayBuffer();
      port.postMessage(file, [file]);
    }
  } catch (error) {
    port.postMessage(error instanceof Error ? error.message : 'Excel generation failed.');
  }
});

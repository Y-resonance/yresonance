import { Worker } from 'node:worker_threads';
import { ApiError } from '../server/errors';
import type { ExcelExporter, ExcelSheet } from './types';

// One job per thread releases the workbook heap after each download. Wait for the
// writer before querying another widget so a fast data source cannot fill its inbox.
export function threadedExporter(entry: URL, limit: number): ExcelExporter {
  let active = 0;
  return async (_, sheets, signal) => {
    signal.throwIfAborted();
    if (active >= limit)
      throw new ApiError(503, 'export_busy', 'Excel export is busy. Please retry shortly.');
    const worker = new Worker(entry);
    active++;
    try {
      return await new Promise<Blob>((resolve, reject) => {
        worker.once('error', reject);
        worker.once('exit', () => reject(new Error('Excel worker stopped unexpectedly.')));
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        worker.once('exit', () => signal.removeEventListener('abort', abort));
        const iterator = sheets[Symbol.asyncIterator]();
        async function next() {
          try {
            const item = await iterator.next();
            signal.throwIfAborted();
            const sheet: ExcelSheet | null = item.done ? null : item.value;
            worker.postMessage(sheet, sheet?.kind === 'image' ? [sheet.content] : []);
          } catch (error) {
            reject(error);
          }
        }
        worker.on('message', (message: ArrayBuffer | string | null) => {
          if (typeof message === 'string') reject(new Error(message));
          else if (message === null) void next();
          else resolve(new Blob([message]));
        });
        void next();
      });
    } finally {
      await worker.terminate();
      active--;
    }
  };
}

let local: ExcelExporter | undefined;
export const exportInWorker: ExcelExporter = (...args) => {
  local ??= threadedExporter(
    new URL('./dist/platform/worker.js', import.meta.resolve('@yresonance-dev/core/package.json')),
    2,
  );
  return local(...args);
};

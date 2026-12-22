import { pathToFileURL } from 'node:url';
import { receiveWorkbook } from '../src/excel/container.ts';
import { threadedExporter } from '../src/excel/threads.ts';
import { readRequestBytes } from '../src/http/body.ts';
import { executeQueryEngineRequest } from './query-engine.ts';
import { createQueryExecutor } from './query-executor.ts';

const executeQuery = createQueryExecutor(executeQueryEngineRequest);

const excel = threadedExporter(pathToFileURL('./worker.js'), 1);
const server = Bun.serve({
  port: 8080,
  maxRequestBodySize: 42_000_000,
  async fetch(request, server) {
    const url = new URL(request.url);
    if (url.pathname === '/ready') return Response.json({ ok: true });
    if (url.pathname === '/excel' && request.method === 'POST') {
      server.timeout(request, 0);
      return receiveWorkbook(request, excel);
    }
    if (url.pathname !== '/query' || request.method !== 'POST')
      return Response.json({ ok: false, error: 'Not found.' }, { status: 404 });

    try {
      const queryId = request.headers.get('x-yresonance-query-id') ?? crypto.randomUUID();
      const result = await executeQuery(
        JSON.parse(
          new TextDecoder().decode(
            (await readRequestBytes(request, 1024 * 1024)) ?? new Uint8Array(),
          ),
        ),
        {
          queryId,
          signal: request.signal,
          deadlineAt: queryDeadline(request.headers.get('x-yresonance-query-deadline')),
        },
      );
      return Response.json({
        ok: true,
        ...result,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown query engine error.';
      console.error('Query engine request failed', { message });
      return Response.json({ ok: false, error: message }, { status: timeoutStatus(error) });
    }
  },
});

console.info('yresonance.query_engine_ready', {
  port: server.port,
  processStartupMs: performance.now(),
});

function timeoutStatus(error: unknown) {
  return error instanceof DOMException && ['AbortError', 'TimeoutError'].includes(error.name)
    ? 408
    : 400;
}

function queryDeadline(value: string | null) {
  if (value === null) return undefined;
  const deadline = Number(value);
  return Number.isFinite(deadline) ? deadline : undefined;
}

import { containerExporter, receiveWorkbook } from '../src/excel/container';
import { defineConfig } from '../src/platform/config';
import { hyperdrive } from '../src/platform/adapters/hyperdrive';
import { r2 } from '../src/platform/adapters/r2';
import { workersKV } from '../src/platform/adapters/workers-kv';
import { cloudflareImages } from '../src/platform/adapters/cloudflare-images';
import { analyticsEngine } from '../src/platform/adapters/analytics-engine';
import { clerk } from '../src/platform/adapters/clerk';
import { currentDatasources } from '../src/platform/adapters/datasources';
import { duckdb } from '../src/platform/adapters/duckdb';
import { workersBackground } from '../src/platform/adapters/workers-background';

const resourceUrl = process.env.MCP_RESOURCE_URL;

const queryEngine = duckdb();
export default defineConfig({
  excelExporter: containerExporter(async (workspace, request) => {
    // The local query engine is a Vite middleware without a container.
    if (!process.env.DATA_SOURCE_BASE_URL?.startsWith('r2://'))
      return receiveWorkbook(request, async (_, sheets, signal) => {
        const { createWorkbook } = await import('../src/excel/write');
        signal.throwIfAborted();
        const book = createWorkbook();
        for await (const sheet of sheets) {
          signal.throwIfAborted();
          book.add(sheet);
        }
        signal.throwIfAborted();
        return book.finish();
      });
    return queryEngine.fetch(workspace, request);
  }),
  database: hyperdrive(),
  storage: r2(),
  cache: workersKV(),
  images: cloudflareImages(),
  productAnalytics: analyticsEngine(),
  auth: clerk(),
  rest:
    process.env.REST_ENABLED === 'true'
      ? {
          resourceUrl: () => process.env.REST_RESOURCE_URL!,
          clientIds: (process.env.REST_CLIENT_IDS ?? '')
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean),
        }
      : undefined,
  mcp:
    process.env.APP_ENV === 'preview' && resourceUrl
      ? { resourceUrl: () => resourceUrl }
      : undefined,
  datasources: currentDatasources(),
  queryEngine,
  background: workersBackground(),
});

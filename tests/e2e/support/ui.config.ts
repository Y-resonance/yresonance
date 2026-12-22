import { defineConfig } from '../../../src/platform/config';
import { currentDatasources } from '../../../src/platform/adapters/datasources';
import { clerk } from './auth-server';

function unexpected(): never {
  throw new Error('UI tests must mock the API.');
}

export default defineConfig({
  auth: clerk(),
  database: { connectionString: unexpected },
  storage: {
    get: unexpected,
    head: unexpected,
    list: unexpected,
    put: unexpected,
    delete: unexpected,
  },
  cache: { get: unexpected, put: unexpected, list: unexpected, delete: unexpected },
  images: { resize: unexpected, dimensions: unexpected },
  datasources: currentDatasources(),
  queryEngine: { url: unexpected, fetch: unexpected },
  background: { waitUntil: unexpected },
});

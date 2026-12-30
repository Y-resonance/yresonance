import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';
import { createDatabase } from '#/db/client';
import * as schema from '#/db/schema';
import type { Database } from '#/platform/config';

type DatabaseScope = {
  config: Database;
  client?: Client;
  closing?: boolean;
  database?: NodePgDatabase<typeof schema>;
};
const scopes = new AsyncLocalStorage<DatabaseScope>();
const pools = new Map<string, NodePgDatabase<typeof schema>>();

// Every request or Durable Object call runs in a scope. With `pool: false` the scope owns its
// client: a Worker scope stays alive for streamed responses, Durable Object callers close
// explicitly. Pooled connections outlive the scope and `close` does not apply to them.
export async function withDatabaseScope<T>(
  config: Database,
  operation: () => Promise<T>,
  close = false,
) {
  const scope: DatabaseScope = { config };
  return scopes.run(scope, async () => {
    try {
      return await operation();
    } finally {
      if (close && scope.client) {
        scope.closing = true;
        await scope.client.end();
      }
    }
  });
}

export function database() {
  const scope = scopes.getStore();
  if (!scope) throw new Error('database() requires an invocation scope.');
  if (!scope.database) {
    const connectionString = scope.config.connectionString();
    if (scope.config.pool === false) {
      scope.client = new Client({ connectionString });
      scope.client.on('error', (error) => {
        // pg-cloudflare can emit a socket error during an intentional close. Query errors
        // still reject their caller; idle failures need a listener to avoid an uncaught event.
        if (!scope.closing) logConnectionFailure(error);
      });
      scope.database = createDatabase(scope.client);
    } else {
      scope.database = pooledDatabase(connectionString);
    }
  }
  return scope.database;
}

function pooledDatabase(connectionString: string) {
  let pooled = pools.get(connectionString);
  if (!pooled) {
    // pg's defaults: at most 10 connections, closed after 10 idle seconds.
    const pool = new Pool({ connectionString });
    // An idle connection that fails is dropped from the pool; without a listener it would crash.
    pool.on('error', logConnectionFailure);
    pooled = drizzle(pool, { schema });
    pools.set(connectionString, pooled);
  }
  return pooled;
}

// One JSON line with pg's message and SQLSTATE code, for example 57P01 when an administrator
// ends the connection. Failures while connecting, such as 53300 when slots run out, reject the
// query instead and reach its caller.
function logConnectionFailure(error: Error & { code?: string }) {
  console.error(
    JSON.stringify({
      event: 'yresonance.database_connection_failed',
      reason: error.message,
      code: error.code,
    }),
  );
}

export const UPLOAD_CLAIM_LEASE_MS = 60 * 60 * 1000;

// Keep existing service calls (including nested Drizzle savepoints) on the same connection
// as the revision check and retry receipt.
export function inTransaction<T>(operation: () => Promise<T>) {
  const db = database();
  const config = scopes.getStore()!.config;
  return db.transaction((tx) => scopes.run({ config, database: tx }, operation));
}

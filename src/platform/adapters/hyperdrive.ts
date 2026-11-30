import { env } from 'cloudflare:workers';
import type { Database } from '../config';

// Worker sockets belong to one request, and Hyperdrive pools in front of Postgres.
export function hyperdrive(): Database {
  return { connectionString: () => env.HYPERDRIVE.connectionString, pool: false };
}

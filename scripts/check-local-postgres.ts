import { Client } from 'pg';

// Fails fast with a concrete next step when local Postgres is unreachable. Runs before `dev` and the
// local migrate commands, because drizzle-kit exits 1 without printing connection errors.
// Usage: bun run scripts/check-local-postgres.ts [connection string]
const connectionString =
  process.argv[2] ??
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
  'postgres://yresonance:yresonance@localhost:5432/yresonance';
const client = new Client({ connectionString, connectionTimeoutMillis: 3000 });
try {
  await client.connect();
  await client.query('SELECT 1');
} catch (error) {
  const { hostname, port, pathname } = new URL(connectionString);
  console.error(
    `Local Postgres at ${hostname}:${port}${pathname} is unavailable: ${describe(error)}`,
  );
  console.error(nextStep(hostname));
  process.exitCode = 1;
} finally {
  await client.end();
}

function nextStep(hostname: string) {
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  if (!isLocal) return `Check that the database at ${hostname} is reachable, then retry.`;
  if (!dockerIsRunning()) {
    return 'Docker is not running. Start Docker Desktop, then run docker compose up -d && bun run db:migrate:local.';
  }
  return 'Run docker compose up -d, then bun run db:migrate:local.';
}

function dockerIsRunning() {
  try {
    return Bun.spawnSync(['docker', 'info'], { stdout: 'ignore', stderr: 'ignore' }).success;
  } catch {
    return false;
  }
}

// pg surfaces ECONNREFUSED as an AggregateError with an empty message.
function describe(error: unknown): string {
  if (error instanceof AggregateError && error.errors.length > 0) return describe(error.errors[0]);
  if (error instanceof Error)
    return error.message || ('code' in error ? String(error.code) : error.name);
  return String(error);
}

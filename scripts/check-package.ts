// Proves the npm package works for a self-hoster: packs it, installs the tarball into a fresh
// project (tests/package), type-checks and builds that project, migrates a database with the
// packaged command, requests data from the running app and counts its Postgres connections.
//
// Needs Postgres. Uses TEST_DATABASE_URL, by default the local test database.
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { $, SQL } from 'bun';
import { z } from 'zod';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = await Bun.file(`${root}package.json`).json();
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgres://yresonance:yresonance@localhost:5432/yresonance_test';
// The app creates a workspace for its fixed identity, so this must never be a real database.
if (!new URL(databaseUrl).pathname.endsWith('_test'))
  throw new Error('TEST_DATABASE_URL must name a dedicated _test database.');
const port = 3187;
// Tags the app's connections, so the check can count them.
const applicationName = 'yresonance-package-check';
const appDatabaseUrl = new URL(databaseUrl);
appDatabaseUrl.searchParams.set('application_name', applicationName);
const postgres = new SQL(databaseUrl);

const project = await mkdtemp(join(tmpdir(), 'yresonance-package-'));
let app: Bun.Subprocess | undefined;
try {
  await $`bun pm pack --filename ${join(project, 'core.tgz')}`.cwd(root);
  await cp(`${root}tests/package`, project, { recursive: true });
  await Bun.write(
    join(project, 'package.json'),
    JSON.stringify({
      name: 'yresonance-package-check',
      private: true,
      type: 'module',
      dependencies: {
        '@yresonance-dev/core': 'file:./core.tgz',
        // The config file imports createMiddleware for its auth stand-in.
        '@tanstack/react-start': manifest.dependencies['@tanstack/react-start'],
        vite: manifest.devDependencies.vite,
      },
      devDependencies: {
        '@types/node': manifest.devDependencies['@types/node'],
        '@types/react': manifest.devDependencies['@types/react'],
        typescript: manifest.devDependencies.typescript,
      },
    }),
  );

  const run = $.cwd(project).env({ ...process.env, DATABASE_URL: databaseUrl, PORT: `${port}` });
  await run`bun install`;
  await run`bunx tsc -p .`;
  // Node, not Bun: the published plugin and command must run without a TypeScript loader.
  await run`node node_modules/vite/bin/vite.js build`;
  await run`node node_modules/.bin/yresonance migrate`;

  app = Bun.spawn(['bun', 'server.ts'], {
    cwd: project,
    env: { ...process.env, DATABASE_URL: appDatabaseUrl.href, PORT: `${port}` },
    stdout: 'inherit',
    stderr: 'inherit',
  });
  await retry(listDashboards);
  await checkExcel();
  const page = await fetch(`http://localhost:${port}/datasources`);
  const html = await page.text();
  if (!page.ok || !html.includes('<html'))
    throw new Error(`The packaged app answered ${page.status} for a page.`);
  if (!html.includes('<title>Datasources | Acme Reports</title>'))
    throw new Error('The packaged app ignores the name set in its Vite config.');

  // Extensionless links must serve the generated page, including its article before hydration.
  const path = '/docs/dashboards/scorecards';
  const article = await fetch(`http://localhost:${port}${path}`);
  const generated = await Bun.file(join(project, 'dist/client', path + '.html')).text();
  if (
    !article.ok ||
    (await article.text()) !== generated ||
    !generated.includes('id="aggregation"')
  )
    throw new Error('The packaged app did not serve the prerendered scorecard guide.');

  // A long-running server shares one pool, so request volume does not decide its connections.
  await Promise.all(Array.from({ length: 30 }, listDashboards));
  const [{ connections }] = await postgres`
    SELECT count(*)::int AS connections FROM pg_stat_activity
    WHERE application_name = ${applicationName}`;
  if (connections > 10)
    throw new Error(
      `The packaged app holds ${connections} Postgres connections after 30 requests.`,
    );
  console.log('The packaged app builds, migrates and serves pages and API requests.');
} finally {
  app?.kill();
  await postgres.close();
  await rm(project, { recursive: true, force: true });
}

async function listDashboards() {
  const response = await fetch(`http://localhost:${port}/api/yresonance`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'listDashboards' }),
  });
  const body = await response.text();
  if (!response.ok || !z.object({ ok: z.literal(true) }).safeParse(JSON.parse(body)).success)
    throw new Error(`The packaged app answered ${response.status}: ${body}`);
}

async function retry<T>(operation: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === 50) throw error;
      await Bun.sleep(100);
    }
  }
}

async function checkExcel() {
  const post = (body: object) =>
    fetch(`http://localhost:${port}/api/yresonance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const created = await post({ action: 'createDashboard', name: 'Worker export' });
  const {
    data: { id, pages },
  } = z
    .object({
      data: z.object({ id: z.string(), pages: z.array(z.object({ id: z.string() })).min(1) }),
    })
    .parse(await created.json());
  const widget = await post({
    action: 'addWidget',
    dashboardId: id,
    pageId: pages[0].id,
    width: 4,
    height: 3,
    definition: {
      type: 'text',
      content: { schemaVersion: 'markdown-v1', document: 'Worker export' },
    },
  });
  if (!widget.ok) throw new Error(await widget.text());
  const current = await post({ action: 'getDashboard', dashboardId: id });
  const {
    data: {
      dashboard: { updatedAt },
    },
  } = z
    .object({ data: z.object({ dashboard: z.object({ updatedAt: z.string() }) }) })
    .parse(await current.json());
  const file = await post({ action: 'exportExcel', dashboardId: id, updatedAt, controlState: {} });
  if (!file.ok) throw new Error(await file.text());
  const { unzipSync, strFromU8 } = await import('fflate');
  const sheets = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!strFromU8(sheets['xl/worksheets/sheet1.xml']!).includes('Worker export'))
    throw new Error('The packaged worker exported the wrong sheet.');
}

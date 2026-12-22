import { createServer } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackApiRequest } from './server';

const state = vi.hoisted(() => ({
  env: {
    POSTHOG_ENABLED: 'true',
    POSTHOG_PROJECT_TOKEN: 'phc_test',
    POSTHOG_HOST: '',
    APP_ENV: 'test',
  },
  pending: [] as Promise<unknown>[],
}));
vi.mock('#/platform/settings', () => ({
  settings: () => state.env,
}));

const requests: Array<{ url: string; body: string; authorization?: string }> = [];
const outage = new DrizzleQueryError(
  'select * from share_links where token = ?',
  ['secret-share-token', 'Confidential Client Report', 'sum(cost)/impressions'],
  new Error('D1 unavailable: secret-share-token'),
);
outage.stack = `${outage.name}: ${outage.message}\n    at executeQuery (/app/dist/server/index.js:23:7)`;
const server = createServer(async (request, response) => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const body = (
    request.headers['content-encoding'] === 'gzip' ? gunzipSync(bytes) : bytes
  ).toString();
  requests.push({ url: request.url ?? '', body, authorization: request.headers.authorization });
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end('{}');
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address.');
  state.env.POSTHOG_HOST = `http://127.0.0.1:${address.port}`;
});
afterAll(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    ),
);
beforeEach(() => {
  requests.length = 0;
  state.pending.length = 0;
  state.env.POSTHOG_ENABLED = 'true';
});

describe('server analytics delivery', () => {
  it('exports MCP permission failures with IDs and latency but no raw arguments', async () => {
    trackApiRequest({
      request: new Request('https://example.test/mcp'),
      source: 'mcp',
      input: { action: 'updateDashboard', dashboardId: 'dash_123', name: 'Private name' },
      userId: 'user_1',
      orgId: 'org_1',
      status: 403,
      errorCode: 'dashboard_access_denied',
      durationMs: 23,
    });
    await Promise.all(state.pending);
    const events = requests.find((r) => r.url === '/i/v1/analytics/events');
    expect(JSON.parse(events!.body)).toMatchObject({
      batch: [
        {
          properties: {
            source: 'mcp',
            action: 'updateDashboard',
            dashboard_id: 'dash_123',
            duration_ms: 23,
            error_code: 'dashboard_access_denied',
          },
        },
      ],
    });
    expect(JSON.stringify(requests)).not.toContain('Private name');
  });

  it.each([200, 400, 500])(
    'exports correlated events and OTLP logs for status %s without request content',
    async (status) => {
      trackApiRequest({
        request: new Request('https://yresonance.com/api/yresonance', {
          headers: {
            'X-POSTHOG-DISTINCT-ID': 'untrusted-browser-user',
            'X-POSTHOG-SESSION-ID': 'session_123',
            'X-YRESONANCE-SOURCE': 'webmcp',
          },
        }),
        input: {
          action: 'getDashboard',
          dashboardId: 'dash_123',
          shareToken: 'secret-share-token',
        },
        userId: 'user_authenticated',
        orgId: 'org_123',
        status,
        durationMs: 42,
        ...(status === 500 ? { error: outage, errorCode: 'internal_error' } : {}),
      });
      await Promise.all(state.pending);

      const eventRequests = requests.filter((request) => request.url === '/i/v1/analytics/events');
      const events = eventRequests.flatMap(
        (request) =>
          z
            .object({
              batch: z.array(
                z.object({
                  event: z.string(),
                  distinct_id: z.string(),
                  session_id: z.string().optional(),
                  properties: z.record(z.string(), z.unknown()),
                }),
              ),
            })
            .parse(JSON.parse(request.body)).batch,
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          event: 'product_action',
          distinct_id: 'user_authenticated',
          // posthog-node 6 moves $session_id out of properties into the event's session_id.
          session_id: 'session_123',
          properties: expect.objectContaining({
            workspace_id: 'org_123',
            action: 'getDashboard',
            source: 'webmcp',
            result: status === 200 ? 'success' : 'error',
          }),
        }),
      );
      const logRequest = requests.find((request) => request.url === '/i/v1/logs');
      expect(logRequest?.authorization).toBe('Bearer phc_test');
      const logs = JSON.parse(logRequest!.body).resourceLogs[0].scopeLogs[0].logRecords;
      expect(logs[0].body.stringValue).toBe('api_request_completed');
      expect(logs[0].severityText).toBe(
        status === 500 ? 'ERROR' : status === 400 ? 'WARN' : 'INFO',
      );
      expect(logRequest!.body).toContain('session_123');
      expect(JSON.stringify(requests)).not.toContain('secret-share-token');
      expect(JSON.stringify(requests)).not.toContain('Confidential Client Report');
      expect(JSON.stringify(requests)).not.toContain('sum(cost)/impressions');
      const expectedException = expect.objectContaining({
        properties: expect.objectContaining({
          $exception_list: expect.arrayContaining([
            expect.objectContaining({
              stacktrace: expect.objectContaining({
                frames: expect.arrayContaining([
                  expect.objectContaining({ function: 'executeQuery' }),
                ]),
              }),
            }),
          ]),
        }),
      });
      expect(events.filter((event) => event.event === '$exception')).toEqual(
        status === 500 ? [expectedException] : [],
      );
      expect(JSON.stringify(requests)).not.toContain('untrusted-browser-user');
    },
  );

  it('records which theme fields a dashboard save sets', async () => {
    trackApiRequest({
      request: new Request('https://yresonance.com/api/yresonance'),
      input: {
        action: 'updateDashboard',
        dashboardId: 'dash_123',
        theme: { brandColor: '#7c3aed', widgetDefaults: { borderWidth: 0 } },
      },
      userId: 'user_authenticated',
      status: 200,
      durationMs: 1,
    });
    await Promise.all(state.pending);

    const batch = requests.find((request) => request.url === '/i/v1/analytics/events');
    expect(JSON.parse(batch!.body).batch[0].properties.theme_fields).toEqual([
      'brandColor',
      'widgetDefaults.borderWidth',
    ]);
  });

  it('tells datasource renames, caching changes and currency switches apart', async () => {
    const request = () => new Request('https://yresonance.com/api/yresonance');
    const base = { userId: 'user_authenticated', status: 200, durationMs: 1 };
    trackApiRequest({
      ...base,
      request: request(),
      input: { action: 'updateDatasource', dataSourceId: 'ds_1', name: 'Secret client' },
    });
    trackApiRequest({
      ...base,
      request: request(),
      input: {
        action: 'updateDatasource',
        dataSourceId: 'ds_1',
        cachePolicy: { mode: 'duration', ttlSeconds: 60 },
      },
    });
    trackApiRequest({
      ...base,
      request: request(),
      input: {
        action: 'updateFieldMetadata',
        dataSourceId: 'ds_1',
        columnName: 'spend',
        patch: { currency: 'USD' },
      },
    });
    await Promise.all(state.pending);

    const events = requests
      .filter((request) => request.url === '/i/v1/analytics/events')
      .map((request) => JSON.parse(request.body).batch[0].properties);
    // Each request flushes its own client, so the events can arrive in any order.
    expect(events).toHaveLength(3);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'updateDatasource', datasource_changes: ['name'] }),
        expect.objectContaining({
          action: 'updateDatasource',
          datasource_changes: ['cache_policy'],
          cache_mode: 'duration',
        }),
        expect.objectContaining({
          action: 'updateFieldMetadata',
          field_changes: ['currency'],
          currency: 'USD',
        }),
      ]),
    );
    expect(JSON.stringify(requests)).not.toContain('Secret client');
  });

  it('reports text widget formatting without the text itself', async () => {
    trackApiRequest({
      request: new Request('https://yresonance.com/api/yresonance'),
      input: {
        action: 'updateWidget',
        dashboardId: 'dash_123',
        widgetId: 'w_text',
        baseRevision: 'initial',
        definition: {
          type: 'text',
          content: {
            schemaVersion: 'markdown-v1',
            document: 'Read the [secret plan](https://x.io)',
          },
          textStyle: { size: 'lg', italic: true },
        },
      },
      userId: 'user_authenticated',
      status: 200,
      durationMs: 1,
    });
    await Promise.all(state.pending);

    const body = requests.find((request) => request.url === '/i/v1/analytics/events')!.body;
    expect(JSON.parse(body).batch[0].properties).toMatchObject({
      action: 'updateWidget',
      widget_type: 'text',
      text_has_links: true,
      text_has_formatting: false,
      text_style_fields: ['size', 'italic'],
    });
    expect(JSON.stringify(requests)).not.toContain('secret plan');
  });

  it('marks saves made while typing as autosaves', async () => {
    trackApiRequest({
      request: new Request('https://yresonance.com/api/yresonance', {
        headers: { 'X-YRESONANCE-TRIGGER': 'autosave' },
      }),
      userId: 'user_authenticated',
      status: 200,
      durationMs: 1,
    });
    await Promise.all(state.pending);

    const body = requests.find((request) => request.url === '/i/v1/analytics/events')!.body;
    expect(JSON.parse(body).batch[0].properties).toMatchObject({ trigger: 'autosave' });
  });

  it('does not send telemetry when disabled', async () => {
    state.env.POSTHOG_ENABLED = 'false';
    trackApiRequest({
      request: new Request('https://yresonance.com/api/yresonance'),
      status: 200,
      durationMs: 1,
    });
    await Promise.all(state.pending);
    expect(requests).toEqual([]);
  });
});

vi.mock('#/platform/index.server', () => ({
  platform: {
    background: { waitUntil: (promise: Promise<unknown>) => state.pending.push(promise) },
  },
}));

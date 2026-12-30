import { describe, expect, it } from 'vitest';

import { Route } from './routes/health';

describe('health response', () => {
  it('reports a healthy service without allowing caches to hide a deployment', async () => {
    const handlers = Route.options.server?.handlers;
    if (typeof handlers !== 'object' || typeof handlers.GET !== 'function') {
      throw new Error('Missing GET /health handler');
    }
    const response = await handlers.GET({
      request: new Request('https://yresonance.test/health'),
    } as NonNullable<Parameters<typeof handlers.GET>[0]>);
    if (!(response instanceof Response)) throw new Error('Expected an HTTP response');

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({
      service: 'yresonance',
      status: 'ok',
    });
  });
});

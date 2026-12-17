import { getRequest } from '@tanstack/react-start/server';
import { isDocsPath } from '#/docs/path';
import { platform } from '#/platform/index.server';
import { createCsrfMiddleware, createIsomorphicFn, createStart } from '@tanstack/react-start';

// Request auth runs only on the server; keep deployment adapters out of the browser bundle.
const authMiddleware = createIsomorphicFn()
  .server(() => {
    const request = getRequest();
    // The static document is public. The deferred shell request still runs through auth.
    if (request.method === 'GET' && isDocsPath(new URL(request.url).pathname)) return [];
    return [platform.auth.middleware()];
  })
  .client(() => []);

export const startInstance = createStart(() => {
  return {
    requestMiddleware: [
      createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === 'serverFn' }),
      ...authMiddleware(),
    ],
  };
});

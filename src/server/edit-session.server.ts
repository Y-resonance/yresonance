import { AsyncLocalStorage } from 'node:async_hooks';
import { ApiError } from './errors';

/**
 * The browser tab a request comes from. Each tab sends its own random id in the
 * `X-YRESONANCE-SESSION` header, so presence, locks and undo belong to a tab rather than a person:
 * your other tab sees your widget as locked. Requests without a valid id have no session.
 */
const sessions = new AsyncLocalStorage<string | undefined>();
const sessionIdPattern = /^[A-Za-z0-9-]{16,64}$/;

export function withEditSession<T>(sessionId: string | null | undefined, operation: () => T) {
  return sessions.run(
    sessionId && sessionIdPattern.test(sessionId) ? sessionId : undefined,
    operation,
  );
}

export function editSessionId() {
  return sessions.getStore();
}

export function requireEditSession() {
  const sessionId = editSessionId();
  if (!sessionId)
    throw new ApiError(400, 'session_required', 'This action needs an editor session.');
  return sessionId;
}

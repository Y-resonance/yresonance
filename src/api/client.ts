import { apiResponseSchema, type ApiRequest } from './contracts';
import { analyticsHeaders, browserAnalytics } from '#/analytics/browser';

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let sessionId: string | undefined;

/**
 * This tab's editor session. Every request carries it, so presence, widget locks and undo belong
 * to the tab: a reload or a second tab is a new session.
 */
export function editorSessionId() {
  sessionId ??= crypto.randomUUID();
  return sessionId;
}

export async function callApi<T>(
  request: ApiRequest,
  options: { signal?: AbortSignal; source?: 'gui' | 'webmcp'; trigger?: 'autosave' } = {},
): Promise<T> {
  try {
    const response = await fetch('/api/yresonance', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...analyticsHeaders(),
        'X-YRESONANCE-SOURCE': options.source ?? 'gui',
        'X-YRESONANCE-SESSION': editorSessionId(),
        ...(options.trigger ? { 'X-YRESONANCE-TRIGGER': options.trigger } : {}),
      },
      body: JSON.stringify(request),
      signal: options.signal,
    });
    const body = apiResponseSchema.parse(await response.json());
    if (!body.ok) {
      browserAnalytics()?.logger.warn('api_request_failed', {
        action: request.action,
        error_code: body.error.code,
        status: response.status,
      });
      throw new ApiClientError(body.error.code, body.error.message);
    }
    return body.data as T;
  } catch (error) {
    if (!(error instanceof ApiClientError) && !options.signal?.aborted) {
      browserAnalytics()?.captureException(error, { action: request.action });
      browserAnalytics()?.logger.error('api_transport_failed', { action: request.action });
    }
    throw error;
  }
}

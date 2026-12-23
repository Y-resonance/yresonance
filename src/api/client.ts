import { apiResponseSchema, type ApiRequest } from './contracts';
import { analyticsHeaders, browserAnalytics } from '#/analytics/browser';

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly reference?: string,
  ) {
    super(message);
  }
}

// Direct calls such as exports and presence updates bypass React Query.
export const sessionEvents = new EventTarget();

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
        ...(request.action === 'exportExcel' ? { 'X-YRESONANCE-EXPORT': 'xlsx' } : {}),
        'X-YRESONANCE-SOURCE': options.source ?? 'gui',
        'X-YRESONANCE-SESSION': editorSessionId(),
        ...(options.trigger ? { 'X-YRESONANCE-TRIGGER': options.trigger } : {}),
      },
      body: JSON.stringify(request),
      signal: options.signal,
    });
    if (request.action === 'exportExcel' && response.ok) return (await response.blob()) as T;
    const body = apiResponseSchema.parse(await response.json());
    if (!body.ok) {
      browserAnalytics()?.logger.warn('api_request_failed', {
        action: request.action,
        error_code: body.error.code,
        status: response.status,
      });
      if (response.status === 401 && body.error.code === 'unauthenticated')
        sessionEvents.dispatchEvent(new Event('unauthenticated'));
      const ray = response.headers.get('cf-ray');
      throw new ApiClientError(
        body.error.code,
        body.error.message,
        response.status,
        ray && /^[a-f0-9]{16}(-[A-Z]{3})?$/i.test(ray) ? ray : undefined,
      );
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

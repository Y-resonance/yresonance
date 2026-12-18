// Cache only completed provider checks. Never retain bearer credentials or
// share in-flight I/O between Worker requests. JWT verification stays per call.
export function tokenCheck<T>() {
  const results = new Map<string, { until: number; value: T }>();
  return async (token: string, exp: number, check: () => Promise<T>) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    const key = String.fromCharCode(...new Uint8Array(digest));
    const now = Date.now();
    const previous = results.get(key);
    if (previous && previous.until > now) return previous.value;
    const value = await check();
    const until = Math.min(now + 30_000, exp * 1000);
    if (until > Date.now()) {
      if (results.size >= 512) results.clear();
      results.set(key, { until, value });
    }
    return value;
  };
}

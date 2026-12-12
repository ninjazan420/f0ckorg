/**
 * Tiny JSON fetch helper for optional sidecars.
 *
 * Never throws: a network error, a DNS failure, a timeout or a non-JSON body all
 * come back as a plain result object, so callers can degrade instead of
 * crashing a request handler. `cache: "no-store"` keeps Next.js from caching
 * sidecar responses.
 *
 * `AbortSignal.timeout()` is used on purpose (same as `monero.ts` /
 * `disposable-email.ts`): no timer bookkeeping, and the abort surfaces as a
 * `TimeoutError`, which is exactly what a caller wants to log as "timed out".
 */

export interface FetchJsonResult {
  /** HTTP 2xx. */
  ok: boolean;
  /** HTTP status, or 0 when the request never produced a response. */
  status: number;
  /** Parsed JSON body, or null when the body was empty/unparseable. */
  data: unknown;
  /** Present only for transport-level failures (status 0). */
  error?: string;
}

export async function fetchJson(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<FetchJsonResult> {
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      // Empty or non-JSON body: not an error by itself, callers validate.
      data = null;
    }

    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === "TimeoutError" || error.name === "AbortError"
          ? "request timed out"
          : error.message
        : String(error);
    return { ok: false, status: 0, data: null, error: message };
  }
}

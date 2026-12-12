/**
 * Once-per-condition logging for the optional search sidecars.
 *
 * A sidecar that is down must not be able to flood the log: every distinct
 * failure condition is reported exactly once per process. The key is a short,
 * stable string ("embeddings:embed-text", "qdrant:search", ...).
 */

const warned = new Set<string>();

function describe(error: unknown): string {
  if (error === undefined || error === null) return "";
  if (error instanceof Error) {
    return error.name === "AbortError" ? "request timed out" : error.message;
  }
  return String(error);
}

/** Logs `message` (+ optional error detail) the first time `key` is seen. */
export function warnOnce(key: string, message: string, error?: unknown): void {
  if (warned.has(key)) return;
  warned.add(key);
  const detail = describe(error);
  console.warn(`[search] ${message}${detail ? `: ${detail}` : ""}`);
}

/** Test helper: forget every reported condition. */
export function resetWarnOnce(): void {
  warned.clear();
}

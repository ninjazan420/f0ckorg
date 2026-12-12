/**
 * Validation helpers for the image-hash blocklist admin API.
 *
 * Pure functions only (no mongoose), so the route handler, the panel and the
 * unit tests share the exact same rules.
 */

/** Blocklist hashes are 64-bit dHashes: exactly 16 hex characters. */
export const IMAGE_HASH_PATTERN = /^[0-9a-f]{16}$/;

export const MAX_REASON_LENGTH = 300;
export const MIN_REASON_LENGTH = 3;
export const MAX_SOURCE_LENGTH = 100;

/** Strips a `0x` prefix, lowercases and rejects anything that is not 16 hex. */
export function normalizeImageHash(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().toLowerCase().replace(/^0x/, "");
  return IMAGE_HASH_PATTERN.test(cleaned) ? cleaned : null;
}

/** Short uppercase-friendly preview used in lists: `a1b2c3d4…e5f6`. */
export function shortHash(hash: string, head = 8, tail = 4): string {
  if (!hash) return "";
  if (hash.length <= head + tail + 1) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}

export function normalizeBlocklistReason(
  value: unknown,
  fallback = "blocked",
): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_REASON_LENGTH);
}

/** `null` when the reason is unusable, so callers can answer 400. */
export function validateBlocklistReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length < MIN_REASON_LENGTH) return null;
  return cleaned.slice(0, MAX_REASON_LENGTH);
}

export function normalizeBlocklistSource(value: unknown, fallback = "manual"): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/\s+/g, " ").trim().toLowerCase();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_SOURCE_LENGTH);
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface BlocklistSearchFilter {
  hash?: string;
  reason?: { $regex: string; $options: "i" };
}

/**
 * Search filter for `?q=`: a full hash searches by hash, anything else
 * searches the reason text. The regex is escaped and length-bounded so a
 * crafted query cannot turn into a pathological pattern.
 */
export function buildBlocklistSearch(q: string): BlocklistSearchFilter | null {
  const trimmed = q.trim();
  if (!trimmed) return null;

  const hash = normalizeImageHash(trimmed);
  if (hash) return { hash };

  const pattern = escapeRegExp(trimmed.slice(0, 64));
  return { reason: { $regex: pattern, $options: "i" } };
}

/** Parses `?active=` — `undefined` means "no filter". */
export function parseActiveFilter(value: string | null): boolean | undefined {
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return undefined;
}

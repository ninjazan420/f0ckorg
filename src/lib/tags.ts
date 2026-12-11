/**
 * Single source of truth for tag normalization & validation.
 *
 * Pipeline (identical on client and server):
 *   trim → lowercase → inner whitespace runs become "_" → length/regex check
 *
 * Limits: 3–30 chars per tag, max 30 tags per post, min 3 tags per post.
 * Charset (ONE regex everywhere, mirrors Tag model validator):
 *   lowercase letters, digits, German umlauts, "_" and "-".
 */

/** Minimum characters per tag. */
export const TAG_MIN_LENGTH = 3;
/** Maximum characters per tag. */
export const TAG_MAX_LENGTH = 30;
/** Minimum tags required per post. */
export const TAG_MIN_COUNT = 3;
/** Maximum tags allowed per post. */
export const TAG_MAX_COUNT = 30;

/**
 * The single tag charset regex used by every layer.
 * Input must already be lowercased (see normalizeTag) — no `i` flag on purpose.
 */
export const TAG_PATTERN = /^[a-z0-9äöüß_:-]+$/;

/**
 * Normalize a raw tag: trim, lowercase, collapse inner whitespace to "_".
 * Does NOT truncate — overlong input must be rejected with a visible error
 * (silent truncation is a form of tag loss).
 */
export function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, "_");
}

/** Structural reject reasons (reported, never silently dropped). */
export type TagRejectReason =
  | "empty"
  | "too_short"
  | "too_long"
  | "invalid_chars";

export interface TagRejected {
  input: string;
  reason: TagRejectReason;
}

/**
 * Structural validation: length + charset only.
 * Used by client AND server so both layers accept exactly the same tags.
 */
export function validateTagStructure(
  raw: string,
): { ok: true; tag: string } | ({ ok: false } & TagRejected & { normalized: string }) {
  const normalized = normalizeTag(raw);
  if (!normalized) {
    return { ok: false, reason: "empty", input: raw, normalized };
  }
  if (normalized.length < TAG_MIN_LENGTH) {
    return {
      ok: false,
      reason: "too_short",
      input: raw.trim(),
      normalized,
    };
  }
  if (normalized.length > TAG_MAX_LENGTH) {
    return {
      ok: false,
      reason: "too_long",
      input: raw.trim(),
      normalized,
    };
  }
  if (!TAG_PATTERN.test(normalized)) {
    return {
      ok: false,
      reason: "invalid_chars",
      input: raw.trim(),
      normalized,
    };
  }
  return { ok: true, tag: normalized };
}

// Client-side "meaningless input" guard. Deliberately narrow: it only rejects
// pure numbers, repeated single chars, placeholder words and keyboard walks —
// it must NOT reject ordinary short words (cat, dog, art, ...). Previous
// versions dropped every 3-letter tag here. Always surfaced as a visible
// error, never silent. Server does not apply this (persistence layer accepts
// everything structurally valid).
const NOISE_PATTERNS: RegExp[] = [
  /^\d{3,}$/, // only numbers like "123"
  /^([a-z])\1{2,}$/, // repeated characters like "aaa"
  /^(test|temp|tmp|xxx|yyy|zzz)$/,
  /^(qwe|asd|zxc|qaz|wsx|edc)$/, // keyboard walks
];

export function isNoiseTag(normalized: string): boolean {
  return NOISE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export type NewTagRejectReason = TagRejectReason | "noise";

export function validateNewTag(
  raw: string,
):
  | { ok: true; tag: string }
  | { ok: false; reason: NewTagRejectReason; input: string } {
  const structural = validateTagStructure(raw);
  if (!structural.ok) {
    return { ok: false, reason: structural.reason, input: structural.input };
  }
  if (isNoiseTag(structural.tag)) {
    return { ok: false, reason: "noise", input: raw.trim() };
  }
  return { ok: true, tag: structural.tag };
}

/** Human-readable, user-facing message for a rejected tag. */
export function tagRejectMessage(
  input: string,
  reason: NewTagRejectReason | TagRejectReason,
): string {
  const shown = input.trim() || "(empty)";
  switch (reason) {
    case "too_short":
      return `"${shown}": tags need at least ${TAG_MIN_LENGTH} characters.`;
    case "too_long":
      return `"${shown}": tags allow max ${TAG_MAX_LENGTH} characters.`;
    case "invalid_chars":
      return `"${shown}": only letters, numbers, äöüß, _ and - are allowed.`;
    case "noise":
      return `"${shown}": please use a meaningful tag.`;
    default:
      return `"${shown}": empty tag.`;
  }
}

/** Split free-text input into candidate tags (comma/whitespace separated). */
export function splitTagInput(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export interface NormalizeListResult {
  tags: string[];
  rejected: TagRejected[];
}

/**
 * Normalize + structurally validate a raw tag list.
 * - Dedupes (case/space-insensitive) — keeping the value is not a loss.
 * - Never throws; every non-empty invalid entry lands in `rejected`
 *   so callers can surface it instead of silently dropping it.
 */
export function normalizeTagList(rawTags: unknown[]): NormalizeListResult {
  const tags: string[] = [];
  const rejected: TagRejected[] = [];
  const seen = new Set<string>();
  for (const raw of rawTags) {
    if (typeof raw !== "string" || !raw.trim()) {
      if (typeof raw === "string" && raw.length > 0 && !raw.trim()) {
        rejected.push({ input: raw, reason: "empty" });
      }
      continue;
    }
    const result = validateTagStructure(raw);
    if (!result.ok) {
      if (result.reason !== "empty") {
        rejected.push({ input: result.input, reason: result.reason });
      }
      continue;
    }
    if (seen.has(result.tag)) continue;
    seen.add(result.tag);
    tags.push(result.tag);
  }
  return { tags, rejected };
}

/**
 * Merge tag arrays without loss: union, deduped, order-preserving
 * (existing first, additions appended). Pure helper so rapid successive
 * commits accumulate instead of overwriting each other (the stale-state
 * race that dropped the first-entered tags).
 */
export function unionTags(existing: string[], additions: string[]): string[] {
  return [...new Set([...existing, ...additions])];
}

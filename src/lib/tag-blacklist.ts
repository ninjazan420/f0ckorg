/**
 * Personal tag blacklist ("mute list") - one rule everywhere:
 *
 *   A tag is hidden when its EXACT name matches an entry of the blacklist,
 *   case-insensitively. There is no substring matching ("art" never hides
 *   "batman"), no wildcard and no fuzzy matching.
 *
 * The same list is stored per account (`User.contentFilters.hiddenTags`)
 * and mirrored to localStorage (`f0ck_hidden_tags`) so it also works for
 * anonymous visitors. This module is pure (no storage, no fetch) so the
 * API route, the hook and the views all share the same normalization.
 */

/** localStorage key (mirror for anonymous visitors + cache for accounts). */
export const HIDDEN_TAGS_STORAGE_KEY = "f0ck_hidden_tags";

/**
 * Same-tab broadcast event. The native `storage` event only fires in other
 * tabs, so multiple hook instances in one tab listen to this instead.
 */
export const HIDDEN_TAGS_EVENT = "f0ck:hidden-tags-changed";

/** Hard cap for one account (kept in sync with the API route). */
export const MAX_HIDDEN_TAGS = 200;
/** Hard cap for a single tag name (post tags are 30 chars max). */
export const MAX_HIDDEN_TAG_LENGTH = 64;

/** A tag as it appears in payloads: plain string or a populated `{ name }`. */
export type TagLike = string | { name?: unknown } | null | undefined;

/** Pull the name out of a tag-like value. */
function toTagName(tag: unknown): string {
  if (typeof tag === "string") return tag;
  if (tag && typeof tag === "object" && "name" in tag) {
    const name = (tag as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

/** Flatten a tag field that may be a single tag or an array of tags. */
function toTagNames(tags: unknown): string[] {
  if (Array.isArray(tags)) {
    return tags.map(toTagName).filter(Boolean);
  }
  const single = toTagName(tags);
  return single ? [single] : [];
}

function normalizeTagName(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Canonical stored form: trimmed, lowercased, deduplicated, order-preserving,
 * entries longer than MAX_HIDDEN_TAG_LENGTH are dropped and the list is capped
 * at MAX_HIDDEN_TAGS. Accepts anything (unknown JSON, `{ name }` objects,
 * nested arrays) so callers can pass raw API/localStorage values directly.
 */
export function normalizeBlacklist(input: unknown): string[] {
  const entries = Array.isArray(input) ? input : input == null ? [] : [input];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const entry of entries) {
    const name = normalizeTagName(toTagName(entry));
    if (!name || name.length > MAX_HIDDEN_TAG_LENGTH) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length >= MAX_HIDDEN_TAGS) break;
  }

  return out;
}

/**
 * Read the localStorage mirror. Accepts the JSON array we write, a JSON
 * string and a plain comma-separated value; anything broken yields `[]`
 * instead of throwing.
 */
export function parseStored(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return normalizeBlacklist(parsed);
    if (typeof parsed === "string") return normalizeBlacklist([parsed]);
    return [];
  } catch {
    // Legacy plain value: comma-separated tag names. Values that clearly
    // meant to be JSON but are broken must not become garbage tags.
    if (/^[[{"]/.test(trimmed)) return [];
    return normalizeBlacklist(trimmed.split(","));
  }
}

/**
 * True when at least one of `tags` is on the blacklist. `tags` may be a
 * single tag, an array, a `{ name }` object or a mix; empty/unknown values
 * are ignored. Case-insensitive, exact names only.
 */
export function isHidden(tags: unknown, blacklist: unknown): boolean {
  const blocked = new Set(normalizeBlacklist(blacklist));
  if (blocked.size === 0) return false;
  return toTagNames(tags).some((tag) =>
    blocked.has(normalizeTagName(tag)),
  );
}

/**
 * Render-time filter for lists of posts/comments. `getTags` extracts the tag
 * field of an item; items without tags always stay visible. Returns the
 * original array untouched (same reference) when the blacklist is empty, so
 * React does not re-render for nothing.
 */
export function filterHidden<T>(
  items: T[],
  getTags: (item: T) => unknown,
  blacklist: unknown,
): T[] {
  const blocked = new Set(normalizeBlacklist(blacklist));
  if (blocked.size === 0) return items;
  return items.filter(
    (item) =>
      !toTagNames(getTags(item)).some((tag) =>
        blocked.has(normalizeTagName(tag)),
      ),
  );
}

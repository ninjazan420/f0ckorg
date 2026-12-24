/**
 * The ONE content-rating filter used by every surface of the site.
 *
 * Historically three different keys existed:
 *   - `postFilterContentRating` (array) on the posts page
 *   - `poolFilterRating`          (array) on the pools page
 *   - `contentRating`             (single string) on the profile
 * so the pools filter and the posts filter could disagree, and the profile
 * ignored both. This module is now the single source of truth; the old keys
 * are read once and migrated.
 *
 * Storage is device-local (localStorage). Signed-in users additionally see the
 * ratings the server allows them; this filter can only narrow that, never
 * widen it (the API enforces the hard limit).
 */

import type { ContentRating } from "@/app/posts/components/PostsPage";

export const CONTENT_FILTER_STORAGE_KEY = "f0ck_content_rating_filter";
export const CONTENT_FILTER_EVENT = "f0ck:content-rating-changed";

/** Read once and removed after a successful migration. */
const LEGACY_ARRAY_KEYS = ["postFilterContentRating", "poolFilterRating"] as const;
const LEGACY_STRING_KEY = "contentRating";

/** Ratings an anonymous visitor may read - also the default filter. */
export const DEFAULT_CONTENT_FILTER: ContentRating[] = ["safe", "sketchy"];

export const ALL_CONTENT_RATINGS: ContentRating[] = ["safe", "sketchy", "unsafe"];

export function isContentRatingValue(value: unknown): value is ContentRating {
  return value === "safe" || value === "sketchy" || value === "unsafe";
}

/** De-duplicates, drops junk and keeps the canonical order. */
export function normalizeRatings(input: unknown): ContentRating[] {
  const raw = Array.isArray(input) ? input : input == null ? [] : [input];
  const set = new Set<ContentRating>();
  for (const value of raw) {
    if (isContentRatingValue(value)) set.add(value);
  }
  return ALL_CONTENT_RATINGS.filter((rating) => set.has(rating));
}

/** Parses one legacy value (JSON array or single string) into ratings. */
function parseLegacy(value: string | null): ContentRating[] | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    const normalized = normalizeRatings(parsed);
    return normalized.length > 0 ? normalized : null;
  } catch {
    const normalized = normalizeRatings(value);
    return normalized.length > 0 ? normalized : null;
  }
}

/**
 * Reads the stored filter, migrating the legacy keys on first use.
 * Never returns an empty list: an empty selection would hide everything.
 */
export function readContentFilter(): ContentRating[] {
  if (typeof window === "undefined") return DEFAULT_CONTENT_FILTER;

  try {
    const current = normalizeRatings(
      parseLegacy(window.localStorage.getItem(CONTENT_FILTER_STORAGE_KEY)),
    );
    if (current.length > 0) return current;

    for (const key of LEGACY_ARRAY_KEYS) {
      const migrated = parseLegacy(window.localStorage.getItem(key));
      if (migrated) {
        writeContentFilter(migrated);
        return migrated;
      }
    }

    const legacySingle = parseLegacy(
      window.localStorage.getItem(LEGACY_STRING_KEY),
    );
    if (legacySingle) {
      // A single "safe" historically meant "safe only".
      writeContentFilter(legacySingle);
      return legacySingle;
    }
  } catch {
    // localStorage can throw (private mode, quota) - fall back to the default.
  }

  return DEFAULT_CONTENT_FILTER;
}

export function writeContentFilter(ratings: ContentRating[]): void {
  if (typeof window === "undefined") return;
  const normalized = normalizeRatings(ratings);
  const value = normalized.length > 0 ? normalized : DEFAULT_CONTENT_FILTER;
  try {
    window.localStorage.setItem(CONTENT_FILTER_STORAGE_KEY, JSON.stringify(value));
    // Legacy keys are superseded; drop them so they cannot resurrect.
    for (const key of LEGACY_ARRAY_KEYS) window.localStorage.removeItem(key);
    window.localStorage.removeItem(LEGACY_STRING_KEY);
    window.dispatchEvent(
      new CustomEvent(CONTENT_FILTER_EVENT, { detail: { ratings: value } }),
    );
  } catch {
    // Ignore write failures - the in-memory state still applies this session.
  }
}

/** Is this rating allowed by the current filter? Unknown values count as safe. */
export function isRatingVisible(
  rating: string | null | undefined,
  ratings: readonly ContentRating[],
): boolean {
  const value = isContentRatingValue(rating) ? rating : "safe";
  return ratings.includes(value);
}

/**
 * Should media carrying this rating be blurred? True when the rating is not
 * part of the active filter - the same rule everywhere, so a hidden rating is
 * blurred rather than silently shown.
 */
export function isRatingBlurred(
  rating: string | null | undefined,
  ratings: readonly ContentRating[],
): boolean {
  return !isRatingVisible(rating, ratings);
}

/**
 * The ONE "may this media be shown sharp?" decision.
 *
 * Every surface that renders rated media in place (posts grid, related-post
 * tiles, the post page, activity thumbnails) used to answer this for itself,
 * and three of them answered it wrong: they only checked
 * `isRatingBlurred()` (= "hidden by the filter") and ignored the stored
 * `blurNsfw` behaviour setting, so `sketchy`/`unsafe` media the visitor still
 * has selected rendered sharp even with "Blur NSFW content" enabled.
 *
 * Rule (identical to `PostGrid.shouldBlur`):
 *   1. `safe` is never blurred;
 *   2. a rating the visitor filtered out is *hidden*, and a caller that renders
 *      it anyway (server-rendered card, offline cache, race) must treat it as
 *      covered - fail closed, never sharp;
 *   3. otherwise the stored `blurNsfw` setting decides.
 */
export function shouldBlurMedia(
  rating: string | null | undefined,
  ratings: readonly ContentRating[],
  blurNsfw: boolean,
): boolean {
  return shouldBlurMediaForViewer(rating, ratings, blurNsfw, true);
}

/**
 * Viewer-aware blur rule: anonymous visitors always see sketchy/unsafe media
 * blurred until they sign in, regardless of the stored "blur NSFW" setting.
 * Signed-in viewers keep the setting choice (plus the filter fail-closed rule).
 */
export function shouldBlurMediaForViewer(
  rating: string | null | undefined,
  ratings: readonly ContentRating[],
  blurNsfw: boolean,
  authenticated: boolean,
): boolean {
  const value: ContentRating = isContentRatingValue(rating) ? rating : "safe";
  if (value === "safe") return false;
  if (!isRatingVisible(value, ratings)) return true;
  if (!authenticated) return true;
  return blurNsfw;
}

/**
 * Inline post-page media cover rule.
 *
 * `safe` posts must NEVER render the sign-in/blur cover - including during
 * server rendering, when the client content filter has not hydrated yet
 * (`ratingsReady === false`). Rendering that cover in the initial HTML made
 * Google see a login/empty wall on every safe post (Search Console soft 404).
 *
 * Restricted posts still fail closed: anonymous visitors are covered until
 * they sign in, and signed-in viewers keep the filter/blur rule with an
 * explicit per-post reveal.
 */
export function shouldCoverPostMedia(input: {
  rating: string | null | undefined;
  authenticated: boolean;
  ratingsReady: boolean;
  hiddenByFilter: boolean;
  blurredBySetting: boolean;
  revealed: boolean;
}): boolean {
  const value: ContentRating = isContentRatingValue(input.rating)
    ? input.rating
    : "safe";
  if (value === "safe") return false;
  if (!input.authenticated) return true;
  if (input.revealed) return false;
  return !input.ratingsReady || input.hiddenByFilter || input.blurredBySetting;
}

/** Toggles one rating, never allowing an empty selection. */
export function toggleRating(
  ratings: readonly ContentRating[],
  rating: ContentRating,
): ContentRating[] {
  const next = ratings.includes(rating)
    ? ratings.filter((value) => value !== rating)
    : [...ratings, rating];
  return next.length > 0 ? normalizeRatings(next) : normalizeRatings(ratings);
}

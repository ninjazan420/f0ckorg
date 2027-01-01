/**
 * Shared SEO policy helpers.
 *
 * Every tag that carries at least one SAFE post gets its own indexable archive:
 * tags are a real discovery surface on f0ck.org (people search for a niche tag
 * and land on its page), so single-post tags like `ogerporn` must not be
 * hidden from search. Tags whose posts are all sketchy/unsafe stay
 * `noindex, follow`: search indexes safe content only, those pages remain
 * browsable for signed-in visitors.
 */
export const MIN_INDEXABLE_TAG_SAFE_POSTS = 1;

export function isTagIndexable(safePostCount: number): boolean {
  return (
    Number.isFinite(safePostCount) &&
    safePostCount >= MIN_INDEXABLE_TAG_SAFE_POSTS
  );
}

export type SeoQueryValue = string | string[] | string[][] | undefined;
export type SeoQueryParams = Record<string, SeoQueryValue | undefined>;

function hasNonEmptyValue(value: SeoQueryValue): boolean {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) {
    return value.some((entry) =>
      Array.isArray(entry)
        ? entry.some((part) => typeof part === "string" && part.trim().length > 0)
        : typeof entry === "string" && entry.trim().length > 0,
    );
  }
  return typeof value === "string" && value.trim().length > 0;
}

/** True when a list/filter page has at least one active query parameter. */
export function hasSeoQueryParams(
  searchParams: SeoQueryParams | null | undefined,
  ignoreKeys: readonly string[] = [],
): boolean {
  if (!searchParams) return false;
  const ignored = new Set(ignoreKeys.map((key) => key.toLowerCase()));
  return Object.entries(searchParams).some(
    ([key, value]) =>
      !ignored.has(key.toLowerCase()) && hasNonEmptyValue(value),
  );
}

/** Same check for a URLSearchParams instance (proxy / middleware). */
export function hasSeoQueryParamsInSearchParams(
  searchParams: URLSearchParams,
  ignoreKeys: readonly string[] = [],
): boolean {
  const ignored = new Set(ignoreKeys.map((key) => key.toLowerCase()));
  for (const [key, value] of searchParams.entries()) {
    if (ignored.has(key.toLowerCase())) continue;
    if (value.trim().length > 0) return true;
  }
  return false;
}

/**
 * Filtered list views (`/comments?author=…`, `/users?search=…`,
 * `/posts?search=…`, …) are duplicate/thin query URLs: they stay reachable
 * with `noindex, follow` via an X-Robots-Tag header, while the clean canonical
 * list pages remain indexable and statically cached. Keeping this decision in
 * the proxy lets the list pages stay ISR instead of forcing dynamic rendering
 * just to read searchParams in generateMetadata.
 */
export function isFilteredListView(
  path: string,
  searchParams: URLSearchParams,
): boolean {
  const normalized =
    path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  if (normalized === "/posts") {
    return hasSeoQueryParamsInSearchParams(searchParams, ["page", "_rsc"]);
  }
  if (
    normalized === "/comments" ||
    normalized === "/users" ||
    normalized === "/tags" ||
    normalized === "/pools"
  ) {
    return hasSeoQueryParamsInSearchParams(searchParams, ["_rsc"]);
  }
  return false;
}

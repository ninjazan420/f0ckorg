/**
 * Shared SEO policy helpers.
 *
 * Tag archives with only one or two safe posts are thin pages: Google crawls
 * thousands of them and leaves them "Crawled - currently not indexed", which
 * wastes crawl budget and dilutes the quality signal for the real pages.
 * Only tags with at least three safe posts are indexable and submitted in the
 * tags sitemap; all smaller tags stay reachable for visitors (noindex, follow).
 */
export const MIN_INDEXABLE_TAG_SAFE_POSTS = 3;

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

/**
 * Search request parsing + Mongo query building (pure, no I/O).
 *
 * `GET /api/search` is the only consumer of the query builder, but everything
 * here is deliberately free of database access so the whole filter matrix can
 * be unit-tested (tests/search-query.test.ts). The route only adds identity,
 * pagination execution and the optional semantic (CLIP + Qdrant) pass.
 *
 * Two rules that must never regress:
 *
 *  1. The readable rating set always comes from the caller
 *     (`readableRatings(access)`); this module never hardcodes a rating list.
 *  2. A requested rating the caller may not read is dropped, and if nothing
 *     readable is left the filter matches nothing (`$in: []`) instead of
 *     silently returning unrated-restricted posts.
 */

import {
  ratingsQueryFilter,
  type ContentRating,
} from "@/lib/content-access";
import { toPublicAuthor, type PublicAuthor } from "@/lib/public-post";

/** Media-type filter values. `all` means "no media filter". */
export const SEARCH_TYPES = ["all", "image", "gif", "video"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** Sort modes, mirroring the listing's `sortBy` vocabulary. */
export const SEARCH_SORTS = [
  "newest",
  "oldest",
  "most_liked",
  "most_commented",
] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

/** Hard input caps (the route returns 400 only for `limit`; the rest clamps). */
export const MAX_SEARCH_QUERY_LENGTH = 100;
export const MAX_SEARCH_TAGS = 10;
export const MAX_SEARCH_TAG_LENGTH = 50;
export const MAX_SEARCH_LIMIT = 50;
export const DEFAULT_SEARCH_LIMIT = 24;
/** Deep `skip()` values get expensive; pages beyond this clamp to it. */
export const MAX_SEARCH_PAGE = 1000;

/** Loose shape of a lean/populated post document. */
export interface SearchPostSource {
  _id?: unknown;
  id?: unknown;
  title?: unknown;
  imageUrl?: unknown;
  thumbnailUrl?: unknown;
  stats?: { likes?: number; comments?: number; favorites?: number } | null;
  contentRating?: unknown;
  isPinned?: unknown;
  isAd?: unknown;
  isAnimated?: unknown;
  tags?: unknown;
  author?: Parameters<typeof toPublicAuthor>[0];
  meta?: {
    isVideo?: unknown;
    format?: unknown;
    isAnimated?: unknown;
  } | null;
}

/** Exactly the post shape `GET /api/feed` returns, plus the optional score. */
export interface SearchPost {
  id: unknown;
  title: string;
  thumbnail: string;
  imageUrl: string;
  likes: number;
  comments: number;
  favorites: number;
  stats: { likes: number; comments: number; favorites: number };
  contentRating: ContentRating;
  isPinned: boolean;
  isAd: boolean;
  author: PublicAuthor;
  mediaType: Exclude<SearchType, "all">;
  isAnimated: boolean;
  hasAudio: boolean;
  tags: string[];
  /** Present only in semantic mode (Qdrant similarity, higher = closer). */
  score?: number;
}

export interface NormalizedSearchParams {
  /** Trimmed, capped at {@link MAX_SEARCH_QUERY_LENGTH}. Empty = browse mode. */
  q: string;
  type: SearchType;
  /** Normalized (`lowercase_with_underscores`) tag names, AND-combined. */
  tags: string[];
  /** Requested ratings (intersected with the readable set when building). */
  ratings: ContentRating[];
  sort: SearchSort;
  /** 1-based page number. */
  page: number;
  limit: number;
  dateFrom: Date | null;
  dateTo: Date | null;
}

export interface BuildSearchQueryOptions {
  /** Ratings the caller may read — `readableRatings(access)`. */
  readable: readonly ContentRating[];
  /** Author ids hidden by the global privacy rule (never for mods). */
  hiddenAuthorIds?: readonly string[];
  /**
   * Restrict to these numeric post ids (semantic hydration). An empty array
   * matches nothing on purpose.
   */
  ids?: readonly number[];
  /**
   * Semantic hydration already ranked by meaning; re-applying the literal
   * text filter would drop every hit whose title/tags do not contain the
   * query. Set this to hydrate without the `$or` text clause.
   */
  skipText?: boolean;
}

/** Mongo filter object (typed loosely: it is a driver document). */
export type MongoFilter = Record<string, unknown>;

/** Matches every regex metacharacter so user input stays a literal. */
export function escapeSearchRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** true when the string contains an ASCII control character. */
export function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/** Replaces ASCII control characters with spaces (keeps word boundaries). */
function stripControlCharacters(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? " " : char;
  }
  return out;
}

/**
 * Normalizes one tag the same way `Post.pre("save")` does (lowercase, trimmed,
 * spaces as underscores) so `/api/search?tag=Big Cats` matches `big_cats`.
 * Returns null for empty/oversized input.
 */
export function normalizeSearchTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Exactly the projection `Post.pre("save")` applies, so a filter value always
  // equals the stored tag.
  const value = stripControlCharacters(raw)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
  if (!value || value.length > MAX_SEARCH_TAG_LENGTH) return null;
  return value;
}

/** Keeps only the known media types; anything else becomes "all". */
export function normalizeSearchType(raw: unknown): SearchType {
  return typeof raw === "string" &&
    (SEARCH_TYPES as readonly string[]).includes(raw)
    ? (raw as SearchType)
    : "all";
}

/** Keeps only the known sort modes; anything else becomes "newest". */
export function normalizeSearchSort(raw: unknown): SearchSort {
  return typeof raw === "string" &&
    (SEARCH_SORTS as readonly string[]).includes(raw)
    ? (raw as SearchSort)
    : "newest";
}

/** Clamps `q` to the documented maximum and strips control characters. */
export function normalizeSearchText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return stripControlCharacters(raw).trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
}

function clampPage(raw: unknown): number {
  const parsed =
    typeof raw === "number" ? Math.floor(raw) : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_SEARCH_PAGE);
}

function clampLimit(raw: unknown): number {
  const parsed =
    typeof raw === "number" ? Math.floor(raw) : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_SEARCH_LIMIT;
  return Math.min(parsed, MAX_SEARCH_LIMIT);
}

/**
 * Parses one date boundary. A bare `YYYY-MM-DD` is read as UTC start/end of
 * that day (so `dateTo=2026-12-12` includes the whole day); anything else must
 * be a parseable date string. Unparseable input yields null (= no bound).
 */
export function parseSearchDate(
  raw: unknown,
  endOfDay = false,
): Date | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;

  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(
    dateOnly
      ? `${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
      : value,
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Minimal accessor so both `URLSearchParams` and plain objects work. */
interface ParamReader {
  get(name: string): string | null;
  getAll(name: string): string[];
}

export type SearchParamInput =
  | URLSearchParams
  | Record<string, string | string[] | number | null | undefined>;

function readerFor(input: SearchParamInput): ParamReader {
  if (
    typeof URLSearchParams !== "undefined" &&
    input instanceof URLSearchParams
  ) {
    return {
      get: (name) => input.get(name),
      getAll: (name) => input.getAll(name),
    };
  }

  const record = input as Record<
    string,
    string | string[] | number | null | undefined
  >;
  const toArray = (value: unknown): string[] => {
    if (value === null || value === undefined) return [];
    return Array.isArray(value) ? value.map(String) : [String(value)];
  };

  return {
    get: (name) => toArray(record[name])[0] ?? null,
    getAll: (name) => toArray(record[name]),
  };
}

/**
 * Normalizes raw query input into the canonical parameter set.
 *
 * Never throws and never returns an "all ratings" wildcard: an unparsable
 * `rating` value is dropped, and an empty list means "every readable rating"
 * (resolved later by `buildSearchQuery`).
 */
export function normalizeSearchParams(
  input: SearchParamInput,
): NormalizedSearchParams {
  const reader = readerFor(input);

  const tagSet = new Set<string>();
  for (const raw of reader.getAll("tag")) {
    const tag = normalizeSearchTag(raw);
    if (tag) tagSet.add(tag);
    if (tagSet.size >= MAX_SEARCH_TAGS) break;
  }

  const ratingSet = new Set<string>();
  for (const name of ["rating", "contentRating"]) {
    for (const raw of reader.getAll(name)) {
      if (raw === "safe" || raw === "sketchy" || raw === "unsafe") {
        ratingSet.add(raw);
      }
    }
  }
  const ratings = (["safe", "sketchy", "unsafe"] as const).filter((rating) =>
    ratingSet.has(rating),
  );

  return {
    q: normalizeSearchText(reader.get("q")),
    type: normalizeSearchType(reader.get("type")),
    tags: [...tagSet],
    ratings: [...ratings],
    sort: normalizeSearchSort(reader.get("sort") ?? reader.get("sortBy")),
    page: clampPage(reader.get("page")),
    limit: clampLimit(reader.get("limit")),
    dateFrom: parseSearchDate(reader.get("dateFrom")),
    dateTo: parseSearchDate(reader.get("dateTo"), true),
  };
}

/** Mongo sort document for a sort mode (id tie-break keeps pages stable). */
export function buildSearchSort(sort: SearchSort): Record<string, 1 | -1> {
  switch (sort) {
    case "oldest":
      return { id: 1 };
    case "most_liked":
      return { "stats.likes": -1, id: -1 };
    case "most_commented":
      return { "stats.comments": -1, id: -1 };
    case "newest":
    default:
      return { id: -1 };
  }
}

/** true when the request carries a text query (i.e. not a pure browse). */
export function hasSearchText(params: NormalizedSearchParams): boolean {
  return params.q.length > 0;
}

/**
 * The rating set this request may actually return: the requested ratings
 * intersected with the readable set, or every readable rating when the request
 * names none. Empty = nothing may be returned.
 *
 * Exported so the semantic pass can hand the exact same set to Qdrant instead of
 * letting the vector filter and the Mongo filter drift apart.
 */
export function allowedSearchRatings(
  params: NormalizedSearchParams,
  readable: readonly ContentRating[],
): ContentRating[] {
  if (params.ratings.length === 0) return [...readable];
  return params.ratings.filter((rating) => readable.includes(rating));
}

/**
 * Builds the Mongo filter for one search request.
 *
 * Always excludes ads (search results are content, not inventory) and hidden
 * authors (same rule as the listing: explicit `showUploads: false` only; a
 * private profile alone does not hide public posts).
 */
export function buildSearchQuery(
  params: NormalizedSearchParams,
  options: BuildSearchQueryOptions,
): MongoFilter {
  const filter: MongoFilter = { isAd: { $ne: true } };

  const hiddenAuthorIds = (options.hiddenAuthorIds ?? [])
    .filter((id) => typeof id === "string" && id.length > 0)
    .map(String);
  if (hiddenAuthorIds.length > 0) {
    filter.author = { $nin: hiddenAuthorIds };
  }

  if (!options.skipText && params.q) {
    const pattern = escapeSearchRegex(params.q);
    filter.$or = [
      { title: { $regex: pattern, $options: "i" } },
      { tags: { $regex: pattern, $options: "i" } },
      { uploaderName: { $regex: pattern, $options: "i" } },
      { source: { $regex: pattern, $options: "i" } },
    ];
  }

  if (params.tags.length > 0) {
    // All listed tags must be present (AND), like the listing's tag filter.
    filter.tags = { $all: [...params.tags] };
  }

  switch (params.type) {
    case "video":
      filter["meta.isVideo"] = true;
      break;
    case "gif":
      filter["meta.format"] = "gif";
      break;
    case "image":
      // Everything that is neither a video nor a stored GIF.
      filter["meta.isVideo"] = { $ne: true };
      filter["meta.format"] = { $ne: "gif" };
      break;
    case "all":
    default:
      break;
  }

  const readable = [...options.readable];
  const allowed = allowedSearchRatings(params, readable);
  if (params.ratings.length > 0) {
    // Nothing readable requested → match nothing (never leak restricted posts).
    filter.contentRating = { $in: allowed };
  } else {
    filter.contentRating = ratingsQueryFilter(readable);
  }

  if (params.dateFrom || params.dateTo) {
    const range: Record<string, Date> = {};
    if (params.dateFrom) range.$gte = params.dateFrom;
    if (params.dateTo) range.$lte = params.dateTo;
    filter.createdAt = range;
  }

  if (options.ids) {
    const ids = options.ids.filter((id) => Number.isFinite(id));
    filter.id = { $in: ids };
  }

  return filter;
}

/** Offset for a 1-based page. */
export function searchSkip(params: NormalizedSearchParams): number {
  return (params.page - 1) * params.limit;
}

/**
 * Serializes a post document into the feed-compatible response shape.
 *
 * Uses `toPublicAuthor()` so billing fields on a populated author can never
 * reach the client, and keeps every field the grid already reads. `score` is
 * only attached in semantic mode.
 */
export function toSearchPostShape(
  post: SearchPostSource | null | undefined,
  score?: number,
): SearchPost {
  const source = post ?? {};
  const stats = source.stats ?? {};
  const meta = source.meta ?? {};
  const id = source._id ?? source.id ?? null;

  const mediaType: Exclude<SearchType, "all"> = meta.isVideo
    ? "video"
    : meta.format === "gif"
      ? "gif"
      : "image";

  return {
    id,
    title: typeof source.title === "string" ? source.title : "",
    thumbnail:
      typeof source.thumbnailUrl === "string" && source.thumbnailUrl
        ? source.thumbnailUrl
        : "/images/placeholder.jpg",
    imageUrl: typeof source.imageUrl === "string" ? source.imageUrl : "",
    likes: stats.likes ?? 0,
    comments: stats.comments ?? 0,
    favorites: stats.favorites ?? 0,
    stats: {
      likes: stats.likes ?? 0,
      comments: stats.comments ?? 0,
      favorites: stats.favorites ?? 0,
    },
    contentRating:
      source.contentRating === "sketchy" || source.contentRating === "unsafe"
        ? source.contentRating
        : "safe",
    isPinned: source.isPinned === true,
    isAd: source.isAd === true,
    author: toPublicAuthor(source.author),
    mediaType,
    isAnimated:
      source.isAnimated === true ||
      meta.isAnimated === true ||
      meta.format === "gif",
    hasAudio: meta.isVideo === true,
    tags: Array.isArray(source.tags) ? (source.tags as string[]) : [],
    ...(typeof score === "number" && Number.isFinite(score) ? { score } : {}),
  };
}

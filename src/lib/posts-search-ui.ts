/**
 * `/posts` search UI contract (pure, no I/O, no server imports).
 *
 * The posts listing has two data sources:
 *
 *   - `GET /api/feed`   → the normal, ordered browse feed (unchanged);
 *   - `GET /api/search` → text / media-type / semantic search (see
 *     `docs/ops/7.0.0-search-architecture.md`).
 *
 * This module owns the *client-side* rules for that switch so they can be unit
 * tested without a browser or a database:
 *
 *   - which filter combination activates search mode (`isSearchModeActive`),
 *   - how `?search=`, `?type=`, `?semantic=` and repeated `?tag=` are read from
 *     and written back to the address bar (`parsePostsSearchParams`,
 *     `serializePostsSearchParams`),
 *   - how the `/api/search` query string is built (`buildPostsSearchParams`),
 *   - how a search (or feed) payload is mapped onto the grid's post shape
 *     (`mapPostsPayload`, `readPostsTotal`),
 *   - the session cache for the "semantic search available?" probe.
 *
 * Nothing here imports `@/lib/search`: that module pulls in the server-only
 * content-access stack (`next/headers`, Mongoose-adjacent helpers), which must
 * never end up in a client bundle. The few normalisation rules that both sides
 * share (build `q` limit, tag shape, media types) are duplicated here on
 * purpose and pinned by `tests/posts-search-ui.test.ts`.
 */

/** Media-type filter values. `all` means "no media filter". */
export const POSTS_SEARCH_MEDIA_TYPES = [
  "all",
  "image",
  "gif",
  "video",
] as const;
export type PostsMediaType = (typeof POSTS_SEARCH_MEDIA_TYPES)[number];

/** Sort vocabulary of the listing (identical to the search API's). */
export const POSTS_SEARCH_SORTS = [
  "newest",
  "oldest",
  "most_liked",
  "most_commented",
] as const;
export type PostsSearchSort = (typeof POSTS_SEARCH_SORTS)[number];

/** Mirrors `MAX_SEARCH_QUERY_LENGTH` in `@/lib/search`. */
export const MAX_POSTS_SEARCH_QUERY = 100;
/** Mirrors `MAX_SEARCH_TAGS` in `@/lib/search`. */
export const MAX_POSTS_SEARCH_TAGS = 10;
/** Mirrors `MAX_SEARCH_TAG_LENGTH` in `@/lib/search`. */
export const MAX_POSTS_SEARCH_TAG_LENGTH = 50;
/** Mirrors `MAX_SEARCH_LIMIT` in `@/lib/search`. */
export const MAX_POSTS_SEARCH_LIMIT = 50;
/** Mirrors `MAX_SEARCH_PAGE` in `@/lib/search`. */
export const MAX_POSTS_SEARCH_PAGE = 1000;
/** One grid page; the search route accepts up to {@link MAX_POSTS_SEARCH_LIMIT}. */
export const DEFAULT_POSTS_SEARCH_LIMIT = 28;

/** URL keys owned by the search controls (everything else is preserved). */
export const POSTS_SEARCH_QUERY_PARAM = "search";
export const POSTS_SEARCH_TYPE_PARAM = "type";
export const POSTS_SEARCH_SEMANTIC_PARAM = "semantic";
export const POSTS_SEARCH_TAG_PARAM = "tag";

const CONTENT_RATINGS = ["safe", "sketchy", "unsafe"] as const;
export type PostsSearchRating = (typeof CONTENT_RATINGS)[number];

/** Session-storage key for the cached `semanticAvailable` probe result. */
export const SEMANTIC_AVAILABILITY_STORAGE_KEY =
  "f0ck_search_semantic_available";

/**
 * The filter fields the search controls own. Both the URL and the request
 * builder are derived from exactly this shape.
 */
export interface PostsSearchUrlState {
  searchText: string;
  mediaType: PostsMediaType;
  semantic: boolean;
  tags: string[];
}

/** Anything with `get`/`getAll` — `URLSearchParams`, `ReadonlyURLSearchParams`. */
export interface QueryParamReader {
  get(name: string): string | null;
  getAll(name: string): string[];
}

/* -------------------------------------------------------------------------- */
/* Normalisation                                                              */
/* -------------------------------------------------------------------------- */

/** Replaces ASCII control characters with spaces, then trims and caps. */
export function normalizePostsSearchQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const char of raw) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? " " : char;
  }
  return out.trim().slice(0, MAX_POSTS_SEARCH_QUERY).trim();
}

/** Keeps only known media types (case-insensitive); anything else is `all`. */
export function normalizePostsMediaType(raw: unknown): PostsMediaType {
  if (typeof raw !== "string") return "all";
  const value = raw.trim().toLowerCase();
  return (POSTS_SEARCH_MEDIA_TYPES as readonly string[]).includes(value)
    ? (value as PostsMediaType)
    : "all";
}

/** Same shape `Post.pre("save")` stores: lowercase, trimmed, `_` for spaces. */
export function normalizePostsTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (!value || value.length > MAX_POSTS_SEARCH_TAG_LENGTH) return null;
  return value;
}

/** Normalised, de-duplicated tag list capped at {@link MAX_POSTS_SEARCH_TAGS}. */
export function normalizePostsTagList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const tag = normalizePostsTag(entry);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= MAX_POSTS_SEARCH_TAGS) break;
  }
  return out;
}

/** `1` / `true` / `yes` / `on` → true; everything else (incl. missing) → false. */
export function parseSemanticFlag(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const value = raw.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

/** Keeps only known sort modes; anything else becomes `newest`. */
export function normalizePostsSearchSort(raw: unknown): PostsSearchSort {
  if (typeof raw !== "string") return "newest";
  const value = raw.trim().toLowerCase();
  return (POSTS_SEARCH_SORTS as readonly string[]).includes(value)
    ? (value as PostsSearchSort)
    : "newest";
}

function normalizeRatingList(raw: unknown): PostsSearchRating[] {
  if (!Array.isArray(raw)) return [];
  const out: PostsSearchRating[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const value = entry.trim().toLowerCase();
    if (!(CONTENT_RATINGS as readonly string[]).includes(value)) continue;
    if (!out.includes(value as PostsSearchRating)) {
      out.push(value as PostsSearchRating);
    }
  }
  return out;
}

/**
 * Date bound as the search API expects it: a bare `YYYY-MM-DD` (what the date
 * inputs produce) or any parseable date string. Unusable input is dropped.
 */
export function normalizePostsSearchDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? value : null;
}

function clampPage(raw: unknown): number {
  const parsed =
    typeof raw === "number" ? Math.floor(raw) : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, MAX_POSTS_SEARCH_PAGE);
}

function clampLimit(raw: unknown): number {
  const parsed =
    typeof raw === "number" ? Math.floor(raw) : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_POSTS_SEARCH_LIMIT;
  return Math.min(parsed, MAX_POSTS_SEARCH_LIMIT);
}

/* -------------------------------------------------------------------------- */
/* Search mode                                                                */
/* -------------------------------------------------------------------------- */

/**
 * TRUE as soon as the visitor is searching rather than browsing: a text query,
 * a media-type filter or the semantic toggle. That single rule decides the
 * endpoint (`/api/search` vs `/api/feed`), the shuffle lock and whether the
 * server-rendered first page is still valid.
 */
export function isSearchModeActive(input: {
  searchText?: unknown;
  mediaType?: unknown;
  semantic?: unknown;
}): boolean {
  if (normalizePostsSearchQuery(input.searchText).length > 0) return true;
  if (normalizePostsMediaType(input.mediaType) !== "all") return true;
  return input.semantic === true;
}

/* -------------------------------------------------------------------------- */
/* URL parse / serialize                                                      */
/* -------------------------------------------------------------------------- */

/** Reads `/posts?search=&type=&semantic=1&tag=` (plus `?q=` as an alias). */
export function parsePostsSearchParams(
  input: QueryParamReader | null | undefined,
): PostsSearchUrlState {
  const get = (name: string): string | null => {
    try {
      return input?.get(name) ?? null;
    } catch {
      return null;
    }
  };
  const getAll = (name: string): string[] => {
    try {
      return input?.getAll(name) ?? [];
    } catch {
      return [];
    }
  };

  const rawQuery = get(POSTS_SEARCH_QUERY_PARAM) ?? get("q") ?? "";

  return {
    searchText: normalizePostsSearchQuery(rawQuery),
    mediaType: normalizePostsMediaType(get(POSTS_SEARCH_TYPE_PARAM)),
    semantic: parseSemanticFlag(get(POSTS_SEARCH_SEMANTIC_PARAM)),
    tags: normalizePostsTagList(getAll(POSTS_SEARCH_TAG_PARAM)),
  };
}

/**
 * Serializes the search controls back into a query string (`""` or `"?..."`).
 *
 * The four controlled keys are always rebuilt from `state` (so a cleared filter
 * really disappears), every other key present in `base` — `page`, `uploader`,
 * legacy params — is preserved untouched. Output order is deterministic:
 * `search`, `type`, `semantic`, `tag`* and then the preserved keys.
 */
export function serializePostsSearchParams(
  state: Partial<PostsSearchUrlState>,
  base?: QueryParamReader | null,
): string {
  const params = new URLSearchParams();

  const query = normalizePostsSearchQuery(state.searchText);
  if (query) params.set(POSTS_SEARCH_QUERY_PARAM, query);

  const mediaType = normalizePostsMediaType(state.mediaType);
  if (mediaType !== "all") params.set(POSTS_SEARCH_TYPE_PARAM, mediaType);

  if (state.semantic === true) params.set(POSTS_SEARCH_SEMANTIC_PARAM, "1");

  for (const tag of normalizePostsTagList(state.tags)) {
    params.append(POSTS_SEARCH_TAG_PARAM, tag);
  }

  const preserved = preservedEntries(base);
  for (const [key, value] of preserved) params.append(key, value);

  const queryString = params.toString();
  return queryString ? `?${queryString}` : "";
}

const CONTROLLED_URL_KEYS = new Set<string>([
  POSTS_SEARCH_QUERY_PARAM,
  POSTS_SEARCH_TYPE_PARAM,
  POSTS_SEARCH_SEMANTIC_PARAM,
  POSTS_SEARCH_TAG_PARAM,
  // Alias of `search`; must never survive as a second copy.
  "q",
]);

function preservedEntries(
  base?: QueryParamReader | null,
): Array<[string, string]> {
  if (!base) return [];
  const entries =
    typeof (base as URLSearchParams).entries === "function"
      ? [...(base as URLSearchParams).entries()]
      : [];
  return entries.filter(([key]) => !CONTROLLED_URL_KEYS.has(key));
}

/* -------------------------------------------------------------------------- */
/* Request building                                                           */
/* -------------------------------------------------------------------------- */

export interface PostsSearchRequestInput {
  searchText?: unknown;
  mediaType?: unknown;
  tags?: unknown;
  sortBy?: unknown;
  /** Ratings the viewer has selected (the API intersects them with access). */
  ratings?: unknown;
  dateFrom?: unknown;
  dateTo?: unknown;
  page?: unknown;
  limit?: unknown;
}

/**
 * Query string for `GET /api/search`.
 *
 * Deliberately contains no `shuffleSeed`: search results are ordered by
 * relevance/recentness, not by a random permutation. Ads and shuffle are
 * browse-mode concepts.
 */
export function buildPostsSearchParams(
  input: PostsSearchRequestInput,
): URLSearchParams {
  const params = new URLSearchParams();

  const query = normalizePostsSearchQuery(input.searchText);
  if (query) params.set("q", query);

  const mediaType = normalizePostsMediaType(input.mediaType);
  if (mediaType !== "all") params.set(POSTS_SEARCH_TYPE_PARAM, mediaType);

  for (const tag of normalizePostsTagList(input.tags)) {
    params.append(POSTS_SEARCH_TAG_PARAM, tag);
  }

  for (const rating of normalizeRatingList(input.ratings)) {
    params.append("rating", rating);
  }

  params.set("sort", normalizePostsSearchSort(input.sortBy));

  const dateFrom = normalizePostsSearchDate(input.dateFrom);
  if (dateFrom) params.set("dateFrom", dateFrom);

  const dateTo = normalizePostsSearchDate(input.dateTo);
  if (dateTo) params.set("dateTo", dateTo);

  params.set("page", String(clampPage(input.page)));
  params.set("limit", String(clampLimit(input.limit)));

  return params;
}

/* -------------------------------------------------------------------------- */
/* Response mapping                                                           */
/* -------------------------------------------------------------------------- */

export type GridContentRating = "safe" | "sketchy" | "unsafe";
export type GridMediaType = "image" | "gif" | "video";

export interface GridPostAuthor {
  username: string;
  avatar: string | null;
  role?: string;
  premium?: boolean;
  member?: boolean;
  admin?: boolean;
  moderator?: boolean;
}

/**
 * Exactly the post shape `PostGrid` renders. Both `/api/feed` and `/api/search`
 * answer with a superset of these fields, so one mapper serves both.
 */
export interface GridPost {
  id: string;
  title: string;
  thumbnail: string;
  url: string;
  likes: number;
  comments: number;
  favorites: number;
  contentRating: GridContentRating;
  mediaType: GridMediaType;
  hasAudio: boolean;
  isPinned?: boolean;
  isAd?: boolean;
  adUrl?: string;
  author: GridPostAuthor;
  tags?: string[];
}

function toFiniteCount(raw: unknown): number {
  const parsed = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function toGridAuthor(raw: unknown): GridPostAuthor {
  if (!raw || typeof raw !== "object") {
    return { username: "unknown", avatar: null };
  }
  const source = raw as Record<string, unknown>;
  const username =
    typeof source.username === "string" && source.username.trim()
      ? source.username
      : "anonymous";

  const author: GridPostAuthor = {
    username,
    avatar: typeof source.avatar === "string" ? source.avatar : null,
  };
  if (typeof source.role === "string" && source.role) author.role = source.role;
  if (typeof source.premium === "boolean") author.premium = source.premium;
  if (typeof source.member === "boolean") author.member = source.member;
  if (typeof source.admin === "boolean") author.admin = source.admin;
  if (typeof source.moderator === "boolean") {
    author.moderator = source.moderator;
  }
  return author;
}

function toTagLabel(raw: unknown): string | null {
  if (typeof raw === "string") return raw.trim() ? raw : null;
  if (raw && typeof raw === "object") {
    const name = (raw as { name?: unknown }).name;
    if (typeof name === "string" && name.trim()) return name;
  }
  return null;
}

function toRating(raw: unknown): GridContentRating {
  return raw === "sketchy" || raw === "unsafe" ? raw : "safe";
}

function toMediaType(raw: unknown): GridMediaType {
  return raw === "gif" || raw === "video" ? raw : "image";
}

/** Maps one API post onto the grid shape; null when it has no usable id. */
export function mapGridPost(raw: unknown): GridPost | null {
  if (!raw || typeof raw !== "object") return null;
  const post = raw as Record<string, unknown>;

  const rawId = post.id ?? post._id;
  if (rawId === null || rawId === undefined) return null;
  const id = String(rawId);
  if (!id || id === "undefined" || id === "null") return null;

  const stats = (post.stats ?? null) as Record<string, unknown> | null;

  const tags = Array.isArray(post.tags)
    ? post.tags
        .map(toTagLabel)
        .filter((tag): tag is string => typeof tag === "string")
    : [];

  const adUrl = typeof post.adUrl === "string" && post.adUrl ? post.adUrl : undefined;

  const mapped: GridPost = {
    id,
    title: typeof post.title === "string" && post.title ? post.title : "Untitled",
    thumbnail:
      (typeof post.thumbnailUrl === "string" && post.thumbnailUrl) ||
      (typeof post.thumbnail === "string" && post.thumbnail) ||
      "/placeholder.jpg",
    url: typeof post.imageUrl === "string" ? post.imageUrl : "",
    likes: toFiniteCount(stats?.likes ?? post.likes),
    comments: toFiniteCount(stats?.comments ?? post.comments),
    favorites: toFiniteCount(stats?.favorites ?? post.favorites),
    contentRating: toRating(post.contentRating),
    mediaType: toMediaType(post.mediaType),
    hasAudio: post.hasAudio === true,
    isPinned: post.isPinned === true,
    isAd: post.isAd === true,
    author: toGridAuthor(post.author),
    tags,
  } satisfies GridPost;

  if (adUrl) mapped.adUrl = adUrl;
  return mapped;
}

/**
 * Maps a feed or search payload onto grid posts. `hideAds` is the premium
 * "hide advertisements" backstop (the feed already excludes them server-side;
 * cached or pool responses may not).
 */
export function mapPostsPayload(
  payload: unknown,
  options: { hideAds?: boolean } = {},
): GridPost[] {
  const list =
    payload && typeof payload === "object"
      ? (payload as { posts?: unknown }).posts
      : null;
  if (!Array.isArray(list)) return [];

  const hideAds = options.hideAds === true;
  const posts: GridPost[] = [];
  for (const entry of list) {
    const post = mapGridPost(entry);
    if (!post) continue;
    if (hideAds && post.isAd) continue;
    posts.push(post);
  }
  return posts;
}

/**
 * Total result count of a feed (`totalPosts`) or search (`total`) payload, or
 * null when the server did not report one (then the grid falls back to
 * "did we get a full page?").
 */
export function readPostsTotal(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const pagination = (record.pagination ?? null) as {
    total?: unknown;
  } | null;

  for (const candidate of [record.totalPosts, record.total, pagination?.total]) {
    if (candidate === null || candidate === undefined || candidate === "") {
      continue;
    }
    const parsed =
      typeof candidate === "number" ? candidate : Number(candidate);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return null;
}

/** Reads `semanticAvailable` from a search response; null when absent. */
export function parseSemanticAvailable(payload: unknown): boolean | null {
  if (!payload || typeof payload !== "object") return null;
  const value = (payload as { semanticAvailable?: unknown }).semanticAvailable;
  return typeof value === "boolean" ? value : null;
}

/* -------------------------------------------------------------------------- */
/* Semantic probe cache (session storage)                                     */
/* -------------------------------------------------------------------------- */

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultSessionStorage(): KeyValueStorage | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Cached "does this deployment have semantic search?" answer for the session.
 * Pass `null` explicitly to bypass storage (tests / private mode).
 */
export function readCachedSemanticAvailability(
  storage?: KeyValueStorage | null,
): boolean | null {
  const store = storage === undefined ? defaultSessionStorage() : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(SEMANTIC_AVAILABILITY_STORAGE_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
    return null;
  } catch {
    return null;
  }
}

export function cacheSemanticAvailability(
  value: boolean,
  storage?: KeyValueStorage | null,
): void {
  const store = storage === undefined ? defaultSessionStorage() : storage;
  if (!store) return;
  try {
    store.setItem(SEMANTIC_AVAILABILITY_STORAGE_KEY, value ? "1" : "0");
  } catch {
    // Quota / private mode: the probe result just is not remembered.
  }
}

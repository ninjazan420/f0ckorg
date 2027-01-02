import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import { getClientIp } from "@/lib/client-ip";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  readableRatings,
  resolveContentAccess,
  type ContentRating,
} from "@/lib/content-access";
import {
  allowedSearchRatings,
  buildSearchQuery,
  buildSearchSort,
  normalizeSearchParams,
  searchSkip,
  toSearchPostShape,
  type NormalizedSearchParams,
  type SearchPostSource,
} from "@/lib/search";
import { isSemanticSearchEnabled, searchPostIds } from "@/lib/embeddings";
import { HIDDEN_UPLOADS_AUTHOR_FILTER } from "@/lib/post-visibility";

/**
 * GET /api/search — the one search endpoint for the site.
 *
 * Query parameters (all optional):
 *   q          free text, max 100 chars (title / tags / uploader / source)
 *   type       all | image | gif | video          (default all)
 *   rating     safe | sketchy | unsafe (repeatable, also `contentRating`)
 *   tag        tag name (repeatable, AND-combined, normalized)
 *   sort       newest | oldest | most_liked | most_commented  (default newest)
 *   dateFrom   ISO date or date-time, inclusive lower bound
 *   dateTo     ISO date or date-time, inclusive upper bound (whole day if bare)
 *   page       1-based page number            (default 1)
 *   limit      1..50                          (default 24)
 *
 * Response:
 *   { posts, total, page, totalPages, mode, limit, semanticAvailable }
 *
 * `mode` is "semantic" when Qdrant + the embedding sidecar are configured, `q`
 * is set and the vector pass produced results; otherwise "text". A broken or
 * missing sidecar therefore never fails the request — it logs once and the text
 * search answers.
 *
 * Access rules match the listing: the readable set comes from
 * `readableRatings(access)`, requested ratings the caller may not read are
 * dropped (never 401 — the grid must keep working), and authors whose profile
 * is private / hides uploads are excluded unless the caller is a moderator or
 * the author.
 */

/** 30 requests per minute per IP (search is the most expensive read route). */
const SEARCH_RATE_LIMIT = 30;
const SEARCH_RATE_WINDOW_SECONDS = 60;

/**
 * Semantic mode ranks at most this many nearest neighbours and paginates inside
 * that window, because Qdrant (unlike Mongo) is not asked to count matches.
 */
const SEMANTIC_RANK_WINDOW = 200;

/** Same projection the listing routes use (ads are always excluded). */
const POST_PROJECTION = {
  id: 1,
  title: 1,
  imageUrl: 1,
  thumbnailUrl: 1,
  stats: 1,
  contentRating: 1,
  meta: 1,
  author: 1,
  isPinned: 1,
  isAd: 1,
  isAnimated: 1,
  createdAt: 1,
  tags: 1,
  _id: 0,
} as const;

/** Display-only author fields (billing data never leaves the server). */
const AUTHOR_POPULATE =
  "username avatar role premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate";

interface SearchResponseBody {
  posts: ReturnType<typeof toSearchPostShape>[];
  total: number;
  page: number;
  totalPages: number;
  mode: "text" | "semantic";
  limit: number;
  semanticAvailable: boolean;
}

/**
 * Author ids hidden by the global privacy rule. Identical to /api/posts and
 * /api/feed so a search result can never surface a post the grid would hide.
 */
async function hiddenAuthorIdsFor(
  isModeratorOrAdmin: boolean,
  ownUserId: string | null,
): Promise<string[]> {
  if (isModeratorOrAdmin) return [];

  const hidden = await User.find(HIDDEN_UPLOADS_AUTHOR_FILTER)
    .select("_id")
    .lean();

  return hidden
    .map((user) => String((user as { _id: unknown })._id))
    .filter((id) => id !== ownUserId);
}

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = rateLimitLegacy(
      `search_${ip}`,
      SEARCH_RATE_LIMIT,
      SEARCH_RATE_WINDOW_SECONDS,
    );
    if (rateLimited) return rateLimited;

    const url = new URL(req.url);
    const params = normalizeSearchParams(url.searchParams);
    const access = await resolveContentAccess(req);
    const readable = readableRatings(access);
    const semanticAvailable = isSemanticSearchEnabled();

    // Fewer than one readable rating (never happens today, but the matrix is the
    // source of truth): answer with an empty page instead of a Mongo query.
    if (readable.length === 0) {
      return NextResponse.json({
        posts: [],
        total: 0,
        page: params.page,
        totalPages: 0,
        mode: "text",
        limit: params.limit,
        semanticAvailable,
      } satisfies SearchResponseBody);
    }

    await dbConnect();

    const isModeratorOrAdmin =
      !!access.role && ["admin", "moderator"].includes(access.role);
    const hiddenAuthorIds = await hiddenAuthorIdsFor(
      isModeratorOrAdmin,
      access.userId,
    );

    // NOTE: ratings are filtered, not rejected. /api/posts answers 401 for an
    // unreadable selection; the grid this route feeds must keep working, so the
    // unreadable part of the selection is dropped (and if nothing is left the
    // filter matches nothing). Same policy as /api/feed.
    const allowedRatings: ContentRating[] = allowedSearchRatings(
      params,
      readable,
    );

    if (semanticAvailable && params.q) {
      const semantic = await trySemanticSearch({
        params,
        allowedRatings,
        hiddenAuthorIds,
      });
      if (semantic) return NextResponse.json(semantic);
    }

    const filter = buildSearchQuery(params, { readable, hiddenAuthorIds });
    const total = await Post.countDocuments(filter);
    const skip = searchSkip(params);

    const docs = await Post.find(filter)
      .select(POST_PROJECTION)
      .populate("author", AUTHOR_POPULATE)
      .sort(buildSearchSort(params.sort))
      .skip(skip)
      .limit(params.limit)
      .lean();

    const body: SearchResponseBody = {
      posts: (docs as unknown as SearchPostSource[]).map((post) =>
        toSearchPostShape(post),
      ),
      total,
      page: params.page,
      totalPages: Math.ceil(total / params.limit),
      mode: "text",
      limit: params.limit,
      semanticAvailable,
    };

    return NextResponse.json(body);
  } catch (error) {
    console.error("Error running search:", error);
    return NextResponse.json(
      { error: "Search is temporarily unavailable" },
      { status: 500 },
    );
  }
}

/**
 * Vector pass. Returns the response body, or null when the caller should use
 * the text path instead (disabled, sidecar error/timeout, nothing ranked or
 * nothing survived the Mongo filters).
 *
 * Order is the vector order: Qdrant ranks, Mongo only hydrates and enforces the
 * same access/media/tag/date filters, so a stale vector for a now-hidden post
 * silently drops out.
 */
async function trySemanticSearch(input: {
  params: NormalizedSearchParams;
  allowedRatings: ContentRating[];
  hiddenAuthorIds: string[];
}): Promise<SearchResponseBody | null> {
  const { params, allowedRatings, hiddenAuthorIds } = input;
  if (allowedRatings.length === 0) return null;

  const rankWindow = Math.min(
    SEMANTIC_RANK_WINDOW,
    Math.max(params.page * params.limit, params.limit),
  );

  const hits = await searchPostIds(params.q, {
    limit: rankWindow,
    filter: {
      ratings: allowedRatings,
      ...(params.type === "all" ? {} : { mediaType: params.type }),
    },
  });

  // null = disabled/sidecar problem (already logged once inside the lib).
  if (!hits || hits.length === 0) return null;

  const orderedIds: number[] = [];
  const scoreById = new Map<number, number>();
  for (const hit of hits) {
    if (scoreById.has(hit.postId)) continue;
    scoreById.set(hit.postId, hit.score);
    orderedIds.push(hit.postId);
  }

  const rankFilter = buildSearchQuery(params, {
    readable: allowedRatings,
    hiddenAuthorIds,
    ids: orderedIds,
    skipText: true,
  });

  const docs = await Post.find(rankFilter)
    .select(POST_PROJECTION)
    .populate("author", AUTHOR_POPULATE)
    .lean();

  const byId = new Map<number, SearchPostSource>();
  for (const doc of docs as unknown as SearchPostSource[]) {
    const id = Number((doc as { id?: unknown }).id);
    if (Number.isFinite(id)) byId.set(id, doc);
  }

  const ranked = orderedIds
    .map((id) => byId.get(id))
    .filter((doc): doc is SearchPostSource => !!doc);

  if (ranked.length === 0) return null;

  const skip = searchSkip(params);
  const pageDocs = ranked.slice(skip, skip + params.limit);

  return {
    posts: pageDocs.map((doc) =>
      toSearchPostShape(doc, scoreById.get(Number(doc.id))),
    ),
    // Semantic mode paginates inside the ranked window, so `total` is the number
    // of matches actually ranked (a lower bound, capped by SEMANTIC_RANK_WINDOW).
    total: ranked.length,
    page: params.page,
    totalPages: Math.ceil(ranked.length / params.limit),
    mode: "semantic",
    limit: params.limit,
    semanticAvailable: true,
  };
}

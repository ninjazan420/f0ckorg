import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import type { Types } from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import {
  findPostByAnyId,
  getCanonicalPostId,
  isNumericPostRouteId,
  isObjectIdString,
} from "@/lib/post-id";
import { resolveAdToken } from "@/lib/ad-token";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  validRatingsIn,
  type ContentRating,
} from "@/lib/content-access";

interface AdjacentSource {
  _id?: Types.ObjectId;
  id?: number | string | null;
  numericId?: number | string | null;
}

/**
 * Resolves a public route id to the id `findPostByAnyId` expects.
 *
 * Order: `ad-<token>` (already-issued links) → as-is when it is a numeric id or
 * an ObjectId → otherwise the value itself as a bare ad token (the newer,
 * opaque `/post/<token>` shape).
 */
function resolveRouteId(rawId: string): string | null {
  const id = rawId.trim();
  if (!id) return null;

  if (id.startsWith("ad-")) {
    const numericId = resolveAdToken(id.slice(3));
    return numericId === null ? null : String(numericId);
  }

  if (isNumericPostRouteId(id) || isObjectIdString(id)) return id;

  const numericId = resolveAdToken(id);
  return numericId === null ? null : String(numericId);
}

/** Public neighbour node: canonical URL id only, never `_id`. */
function toNeighbour(post: AdjacentSource | null): { id: string } | null {
  if (!post) return null;
  const id = getCanonicalPostId(post);
  return id ? { id } : null;
}

/**
 * Reads the visitor's own rating selection from `?ratings=` (comma separated)
 * and/or repeated `?ratings=` / `?rating=` parameters.
 *
 * Returns `null` when nothing usable was sent — "no narrowing", i.e. the full
 * readable set. A non-empty result is a *request*, it is never trusted on its
 * own: it is intersected with the readable set by the caller.
 */
function parseRequestedRatings(url: URL): ContentRating[] | null {
  const raw = [
    ...url.searchParams.getAll("ratings"),
    ...url.searchParams.getAll("rating"),
  ]
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (raw.length === 0) return null;
  const requested = validRatingsIn(raw);
  return requested.length > 0 ? requested : null;
}

/** `?shuffle=1|true|yes|on` (case-insensitive). Anything else means "off". */
function parseShuffle(url: URL): boolean {
  const value = url.searchParams.get("shuffle");
  if (!value) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

/**
 * GET /api/posts/[id]/navigation
 *
 * Returns `{ previous: { id } | null, next: { id } | null }` for the given
 * post — the neighbours the lightbox (and the post page's top arrows) use for
 * their prev/next flow.
 *
 * Query parameters (both optional):
 *   - `ratings=safe,sketchy` (or repeated `ratings`/`rating`): the visitor's
 *     own filter. The answer is the intersection of the readable ratings and
 *     this set, so a neighbour is never a post the visitor filtered out.
 *   - `shuffle=1`: shuffle mode is active. Instead of the chronological
 *     neighbours, two DISTINCT random readable posts are returned (Mongo
 *     `$sample`, current post excluded).
 *
 * Without `?shuffle` the ordering and visibility rules are unchanged: numeric
 * `id` order, only ratings the caller may read (`readableRatings()` →
 * `ratingsQueryFilter()`), ad posts excluded. The route id is resolved through
 * `resolveRouteId()` + `findPostByAnyId`, so numeric ids, legacy numericId
 * values and rotating ad tokens (with or without the `ad-` prefix) all work.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttle = rateLimitLegacy(
      `fetch_post_navigation_${
        getClientIp(request)
      }`,
      120,
      60,
    );
    if (throttle) return throttle;

    await dbConnect();

    const { id } = await params;
    const resolvedId = resolveRouteId(id);
    if (resolvedId === null) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const currentPost = (await findPostByAnyId<AdjacentSource>(
      Post,
      resolvedId,
      (query) =>
        (query as { select: (fields: string) => unknown }).select(
          "numericId id",
        ),
    )) as AdjacentSource | null;

    if (!currentPost) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const sortValue = Number(getCanonicalPostId(currentPost));
    if (!Number.isFinite(sortValue)) {
      return NextResponse.json({ previous: null, next: null });
    }

    // Single policy source: the caller's readable ratings (safe + sketchy for
    // anonymous visitors, + unsafe for a session or API key), narrowed by the
    // visitor's own filter when it was sent. The request can only ever reduce
    // the readable set, never widen it.
    const url = new URL(request.url);
    const readable = readableRatings(await resolveContentAccess(request));
    const requested = parseRequestedRatings(url);
    const allowed = requested
      ? requested.filter((rating) => readable.includes(rating))
      : readable;

    // Nothing readable left (e.g. "unsafe only" for an anonymous visitor):
    // there is no valid neighbour in either direction.
    if (allowed.length === 0) {
      return NextResponse.json({ previous: null, next: null });
    }

    const neighbourFilter = {
      isAd: { $ne: true },
      contentRating: ratingsQueryFilter(allowed),
    };

    if (parseShuffle(url)) {
      // Two distinct random posts, current post excluded. `$sample` is the
      // documented way to do this without a sort over the whole collection.
      const sampled = await Post.aggregate<AdjacentSource>([
        {
          $match: {
            _id: { $ne: currentPost._id },
            ...neighbourFilter,
          },
        },
        { $sample: { size: 2 } },
        { $project: { _id: 0, id: 1, numericId: 1 } },
      ]);

      return NextResponse.json({
        previous: toNeighbour(sampled[1] ?? null),
        next: toNeighbour(sampled[0] ?? null),
      });
    }

    const sortField = "id";

    const [nextPost, previousPost] = await Promise.all([
      Post.findOne({ [sortField]: { $gt: sortValue }, ...neighbourFilter })
        .sort({ [sortField]: 1 })
        .select("numericId id")
        .lean(),
      Post.findOne({ [sortField]: { $lt: sortValue }, ...neighbourFilter })
        .sort({ [sortField]: -1 })
        .select("numericId id")
        .lean(),
    ]);

    return NextResponse.json({
      previous: toNeighbour(previousPost as AdjacentSource | null),
      next: toNeighbour(nextPost as AdjacentSource | null),
    });
  } catch (error) {
    console.error("Error fetching post navigation:", error);
    // 500 on purpose: the client must not cache "no neighbours" after a
    // transient failure (it would end the gallery).
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

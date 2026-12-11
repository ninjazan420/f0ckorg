import { NextResponse } from "next/server";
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
} from "@/lib/content-access";

interface AdjacentSource {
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
 * GET /api/posts/[id]/navigation
 *
 * Returns `{ previous: { id } | null, next: { id } | null }` for the given
 * post — the neighbours the lightbox uses for its infinite prev/next flow.
 *
 * Same ordering and visibility rules as the post page's `getAdjacentPosts`:
 * numeric `id` order, only ratings the caller may read
 * (`readableRatings()` → `ratingsQueryFilter()`), ad posts excluded. The route
 * id is resolved through `resolveRouteId()` + `findPostByAnyId`, so numeric
 * ids, legacy numericId values and rotating ad tokens (with or without the
 * `ad-` prefix) all work.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttle = rateLimitLegacy(
      `fetch_post_navigation_${
        request.headers.get("x-forwarded-for") || "anonymous"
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
    // anonymous visitors, + unsafe for a session or API key).
    const readable = readableRatings(await resolveContentAccess(request));
    const sortField = "id";
    const neighbourFilter = {
      isAd: { $ne: true },
      contentRating: ratingsQueryFilter(readable),
    };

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

import { NextResponse } from "next/server";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  resolveContentAccess,
  restrictedContentResponse,
  RESTRICTED_VIEW_MESSAGE,
} from "@/lib/content-access";
import { loadRelatedPosts } from "@/app/posts/components/RelatedPosts";

const DEFAULT_LIMIT = 6;

/**
 * GET /api/posts/[id]/related?limit=6
 *
 * Returns posts that share tags with the given post (scored by the number of
 * shared tags, newest first on ties), excluding the post itself, ad posts and
 * anything the caller may not read. The read policy lives in
 * `src/lib/content-access.ts` via `loadRelatedPosts`.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Rate limit public reads (enumeration / tag-scoring pressure).
    const ip =
      request.headers.get("x-forwarded-for") ||
      request.headers.get("x-real-ip") ||
      "anonymous";
    const throttle = rateLimitLegacy(`fetch_related_posts_${ip}`, 60, 60);
    if (throttle) return throttle;

    const { id } = await params;
    const url = new URL(request.url);
    const rawLimit = Number.parseInt(
      url.searchParams.get("limit") ?? String(DEFAULT_LIMIT),
      10,
    );
    const limit = Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT;

    const access = await resolveContentAccess(request);
    const result = await loadRelatedPosts(id, access, limit);

    if (result.status === "not-found") {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    if (result.status === "forbidden") {
      return restrictedContentResponse(RESTRICTED_VIEW_MESSAGE, result.rating);
    }

    return NextResponse.json({ posts: result.posts });
  } catch (error) {
    console.error("Error fetching related posts:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

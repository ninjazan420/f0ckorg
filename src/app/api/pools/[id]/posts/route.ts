import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import Pool from "@/models/Pool";
import Post from "@/models/Post";
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import {
  canReadRating,
  guardRestrictedContentFor,
  resolveContentAccess,
} from "@/lib/content-access";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  collectMissingPostIds,
  statsForPool,
  withPostAddedAt,
  withoutPostAddedAt,
} from "@/lib/pool-stats";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const handler = withAuth(
    async (session: { user: { id: string; role?: string } }) => {
      try {
        await dbConnect();

        const resolvedParams = await params;
        const { id } = resolvedParams;
        const { postId, action } = await req.json();

        if (!mongoose.Types.ObjectId.isValid(id)) {
          return createErrorResponse("Invalid pool ID");
        }

        if (!postId || !mongoose.Types.ObjectId.isValid(postId)) {
          return createErrorResponse("Invalid post ID");
        }

        const pool = await Pool.findById(id);

        if (!pool) {
          return createErrorResponse("Pool not found", 404);
        }

        const isCreator = pool.creator?.toString() === session.user.id;
        const isContributor = pool.contributors.some(
          (c: mongoose.Types.ObjectId) => c.toString() === session.user.id,
        );
        const isModeratorOrAdmin = ["admin", "moderator"].includes(
          session.user.role || "",
        );

        if (!isCreator && !isContributor && !isModeratorOrAdmin) {
          return createErrorResponse(
            "You do not have permission to modify this pool",
            403,
          );
        }

        const post = await Post.findById(postId);

        if (!post) {
          return createErrorResponse("Post not found", 404);
        }

        if (action === "add") {
          const postObjectId = new mongoose.Types.ObjectId(postId);
          if (
            !pool.posts.some(
              (p: mongoose.Types.ObjectId) => p.toString() === postId,
            )
          ) {
            pool.posts.push(postObjectId);
            // Stamp the admission time for the new-item counters; re-adding
            // an existing member (handled above) keeps its original stamp.
            pool.postsWithMeta = withPostAddedAt(pool.postsWithMeta, {
              postId: postObjectId,
              addedAt: new Date(),
            }) as typeof pool.postsWithMeta;
            // Track as contributor if not creator and not already a contributor
            if (!isCreator && !isContributor) {
              pool.contributors.push(
                new mongoose.Types.ObjectId(session.user.id),
              );
            }
            await pool.save();
          }
          return { message: "Post added to pool", poolId: pool._id };
        } else if (action === "remove") {
          pool.posts = pool.posts.filter(
            (p: mongoose.Types.ObjectId) => p.toString() !== postId,
          );
          pool.postsWithMeta = withoutPostAddedAt(
            pool.postsWithMeta,
            postId,
          ) as typeof pool.postsWithMeta;
          await pool.save();
          return { message: "Post removed from pool", poolId: pool._id };
        } else {
          return createErrorResponse('Invalid action. Use "add" or "remove"');
        }
      } catch (error) {
        console.error("Error modifying pool posts:", error);
        return createErrorResponse("Internal server error", 500);
      }
    },
  );
  return handler(req);
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await dbConnect();

    const resolvedParams = await params;
    const { id } = resolvedParams;
    const url = new URL(req.url);
    const page = parseInt(url.searchParams.get("page") || "1");
    const limit = Math.max(1, parseInt(url.searchParams.get("limit") || "20"));
    const offset = (page - 1) * limit;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid pool ID" }, { status: 400 });
    }

    const pool = await Pool.findById(id).lean();

    if (!pool) {
      return NextResponse.json({ error: "Pool not found" }, { status: 404 });
    }

    // Identity first (session or X-API-Key): it drives both the private-pool
    // check and the rating gate below.
    const access = await resolveContentAccess(req);
    const userId = access.userId;

    // Privacy check - allow access if public OR if user is creator/contributor
    if (!pool.isPublic) {
      const isCreator = pool.creator?.toString() === userId;
      const isContributor = pool.contributors?.some(
        (c: mongoose.Types.ObjectId) => c.toString() === userId,
      );

      if (!isCreator && !isContributor) {
        return NextResponse.json({ error: "Pool is private" }, { status: 403 });
      }
    }

    // Rating gate for the pool itself.
    const denied = guardRestrictedContentFor(access, pool.contentRating);
    if (denied) return denied;

    const posts = await Post.find({ _id: { $in: pool.posts } })
      .select(
        "id title imageUrl thumbnailUrl author contentRating createdAt meta",
      )
      .populate("author", "username avatar")
      .sort({ createdAt: -1 })
      .skip(offset)
      .limit(limit)
      .lean();

    const processedPosts = posts.map((post) => ({
      id: post.id,
      title: post.title,
      thumbnail: post.thumbnailUrl || "/images/placeholder.jpg",
      imageUrl: post.imageUrl,
      contentRating: post.contentRating || "safe",
      author: post.author || { username: "anonymous" },
      createdAt: post.createdAt,
      mediaType: post.meta?.isVideo
        ? "video"
        : post.meta?.format === "gif"
          ? "gif"
          : "image",
    }));

    // Defense in depth: posts the caller may not read are dropped even when the
    // pool itself is readable (session/API key: nothing, anonymous: "unsafe"
    // only).
    const visiblePosts = processedPosts.filter((p) =>
      canReadRating(access, p.contentRating),
    );

    // Same counters (and definition) as the pool list/detail routes, over
    // the whole membership — not just this page of posts. Legacy entries
    // without an addedAt stamp fall back to Post.createdAt.
    const missingIds = collectMissingPostIds(pool);
    const createdAtById = new Map<string, Date>();
    if (missingIds.length > 0) {
      const legacyPosts = await Post.find({ _id: { $in: missingIds } })
        .select("createdAt")
        .lean();
      for (const post of legacyPosts) {
        if (post.createdAt) {
          createdAtById.set(post._id.toString(), post.createdAt);
        }
      }
    }
    const newItems = statsForPool(pool, createdAtById);

    return NextResponse.json({
      posts: visiblePosts,
      newItemsToday: newItems.newItemsToday,
      newItemsThisWeek: newItems.newItemsThisWeek,
      pagination: {
        total: pool.posts?.length || 0,
        page,
        perPage: limit,
        totalPages: Math.ceil((pool.posts?.length || 0) / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching pool posts:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

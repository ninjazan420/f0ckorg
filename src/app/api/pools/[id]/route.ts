import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import Pool from "@/models/Pool";
import Post from "@/models/Post";
import User from "@/models/User";
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { revalidatePath } from "next/cache";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { canCreatePrivatePool } from "@/lib/pool-limit";
import {
  collectMissingPostIds,
  statsForPool,
  withPostAddedAt,
  withoutPostAddedAt,
} from "@/lib/pool-stats";
import {
  canReadRating,
  guardRestrictedContentFor,
  resolveContentAccess,
} from "@/lib/content-access";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await dbConnect();

    const resolvedParams = await params;
    const { id } = resolvedParams;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid pool ID" }, { status: 400 });
    }

    const pool = await Pool.findById(id)
      .populate("creator", "username avatar isPremium")
      .populate("contributors", "username avatar isPremium")
      .lean();

    if (!pool) {
      return NextResponse.json({ error: "Pool not found" }, { status: 404 });
    }

    // Identity first (session or X-API-Key): it drives the private-pool check
    // and the rating gate below.
    const access = await resolveContentAccess(req);
    const userId = access.userId;
    const isCreator =
      pool.creator?._id?.toString() === userId ||
      pool.creator?.toString?.() === userId;
    const isContributor = pool.contributors?.some(
      (
        c: mongoose.Types.ObjectId | { _id?: mongoose.Types.ObjectId } | string,
      ) =>
        (typeof c === "string"
          ? c
          : (c as any)?._id?.toString?.() || (c as any)?.toString?.()) ===
        userId,
    );

    if (!pool.isPublic && !isCreator && !isContributor) {
      return NextResponse.json({ error: "Pool is private" }, { status: 403 });
    }

    // Rating gate: an "unsafe" pool (and the posts it lists) is only served to
    // callers with a session or a valid API key; "safe"/"sketchy" are public.
    const denied = guardRestrictedContentFor(access, pool.contentRating);
    if (denied) return denied;

    // Atomically increment view count
    await Pool.findByIdAndUpdate(id, {
      $inc: { "stats.views": 1 },
    });

    const posts = await Post.find({ _id: { $in: pool.posts } })
      .select(
        "id title imageUrl thumbnailUrl author contentRating createdAt meta",
      )
      .populate("author", "username avatar")
      .lean();

    // Map posts to a map for easy lookup by ID string
    const postsMap = new Map(posts.map((p) => [p._id.toString(), p]));

    // Sort posts according to the order in pool.posts
    const sortedPosts = pool.posts
      .map((id: mongoose.Types.ObjectId) => postsMap.get(id.toString()))
      .filter(Boolean);

    const processedPosts = sortedPosts.map(
      (post: {
        id: string;
        title: string;
        thumbnailUrl?: string;
        imageUrl?: string;
        contentRating?: string;
        author?: any;
        createdAt?: Date;
        meta?: { isVideo?: boolean };
      }) => ({
        id: post.id,
        title: post.title,
        thumbnail: post.thumbnailUrl || "/images/placeholder.jpg",
        imageUrl: post.imageUrl,
        contentRating: post.contentRating || "safe",
        author: post.author || { username: "anonymous" },
        createdAt: post.createdAt,
        isVideo: post.meta?.isVideo || false,
      }),
    );

    // Defense in depth: even a "safe" pool can contain posts the caller may not
    // read. `canReadRating` drops exactly those — nothing for a session or API
    // key, "unsafe" for an anonymous visitor.
    const visiblePosts = processedPosts.filter(
      (p: { contentRating?: string }) => canReadRating(access, p.contentRating),
    );

    let coverImage = pool.coverImage;
    if (!coverImage && visiblePosts.length > 0) {
      coverImage = visiblePosts[0].thumbnail;
    }

    // Same counters (and definition) as the pool list route: stamped entries
    // use addedAt, legacy entries fall back to the createdAt of the posts
    // fetched above. Counted over the whole membership, like itemCount.
    const createdAtById = new Map(
      posts.map((p) => [p._id.toString(), p.createdAt]),
    );
    const newItems = statsForPool(pool, createdAtById);

    return NextResponse.json({
      pool: {
        id: pool._id,
        name: pool.name,
        description: pool.description,
        cover: coverImage || "/images/placeholder.jpg",
        itemCount: pool.posts?.length || 0,
        newItemsToday: newItems.newItemsToday,
        newItemsThisWeek: newItems.newItemsThisWeek,
        viewCount: (pool.stats?.views || 0) + 1,
        contentRating: pool.contentRating || "safe",
        isPublic: pool.isPublic,
        creator: {
          name: pool.creator?.username || "anonymous",
          isPremium: pool.creator?.isPremium || false,
        },
        contributors: pool.contributors?.length || 1,
        createdAt: pool.createdAt,
        updatedAt: pool.updatedAt,
        posts: visiblePosts,
      },
    });
  } catch (error) {
    console.error("Error fetching pool:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const handler = withAuth(
    async (session: { user: { id: string; role?: string } }) => {
      try {
        // Rate limiting: 10 pool updates per minute per user
        const ip = req.headers.get("x-forwarded-for") || "anonymous";
        const rateLimitKey = `pool_update_${session.user.id}_${ip}`;
        const rateLimitResult = rateLimitLegacy(rateLimitKey, 10, 60);
        if (rateLimitResult) {
          return rateLimitResult;
        }

        await dbConnect();

        const resolvedParams = await params;
        const { id } = resolvedParams;
        const { name, description, contentRating, isPublic, coverImage } =
          await req.json();

        if (!mongoose.Types.ObjectId.isValid(id)) {
          return createErrorResponse("Invalid pool ID");
        }

        const pool = await Pool.findById(id);

        if (!pool) {
          return createErrorResponse("Pool not found", 404);
        }

        const isCreator = pool.creator.toString() === session.user.id;
        const isContributor = pool.contributors.some(
          (c: mongoose.Types.ObjectId) => c.toString() === session.user.id,
        );
        const isModeratorOrAdmin = ["admin", "moderator"].includes(
          session.user.role || "",
        );

        if (!isCreator && !isContributor && !isModeratorOrAdmin) {
          return createErrorResponse(
            "You do not have permission to edit this pool",
            403,
          );
        }

        if (name !== undefined) {
          if (name.trim().length === 0) {
            return createErrorResponse("Pool name cannot be empty");
          }
          if (name.length > 100) {
            return createErrorResponse(
              "Pool name must be 100 characters or less",
            );
          }
          pool.name = name.trim();
        }

        if (description !== undefined) {
          if (description.length > 500) {
            return createErrorResponse(
              "Description must be 500 characters or less",
            );
          }
          pool.description = description ? description.trim() : "";
        }

        if (contentRating !== undefined) {
          const allowedRatings = ["safe", "sketchy", "unsafe"];
          if (!allowedRatings.includes(contentRating)) {
            return createErrorResponse("Invalid content rating");
          }
          pool.contentRating = contentRating;
        }

        // Private pools are a Premium feature: block free users from
        // flipping a public pool to private (creation is gated in POST /api/pools).
        if (
          isPublic === false &&
          !(await canCreatePrivatePool(session.user.id))
        ) {
          return createErrorResponse(
            "Private pools require Premium. Upgrade to make pools private!",
            403,
          );
        }

        if (isPublic !== undefined) {
          pool.isPublic = isPublic;
        }

        if (coverImage !== undefined) {
          pool.coverImage = coverImage;
        }

        await pool.save();
        await pool.populate("creator", "username avatar isPremium");

        revalidatePath("/sitemap_pools.xml");

        // Keep the counters consistent with GET/list: legacy posts without
        // an addedAt stamp fall back to Post.createdAt.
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

        return {
          message: "Pool updated successfully",
          pool: {
            id: pool._id,
            name: pool.name,
            description: pool.description,
            contentRating: pool.contentRating,
            isPublic: pool.isPublic,
            coverImage: pool.coverImage,
            creator: pool.creator,
            itemCount: pool.posts?.length || 0,
            newItemsToday: newItems.newItemsToday,
            newItemsThisWeek: newItems.newItemsThisWeek,
            createdAt: pool.createdAt,
            updatedAt: pool.updatedAt,
          },
        };
      } catch (error) {
        console.error("Error updating pool:", error);
        return createErrorResponse("Internal server error", 500);
      }
    },
  );
  return handler(req);
}

/**
 * Add or remove posts from pool
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const handler = withAuth(
    async (session: { user: { id: string; role?: string } }) => {
      try {
        // Rate limiting: 20 pool post modifications per minute per user
        const ip = req.headers.get("x-forwarded-for") || "anonymous";
        const rateLimitKey = `pool_post_${session.user.id}_${ip}`;
        const rateLimitResult = rateLimitLegacy(rateLimitKey, 20, 60);
        if (rateLimitResult) {
          return rateLimitResult;
        }

        await dbConnect();
        const resolvedParams = await params;
        const { id } = resolvedParams;
        const { postId, action } = await req.json();

        if (!mongoose.Types.ObjectId.isValid(id)) {
          return createErrorResponse("Invalid ID");
        }

        let resolvedPostId = "";
        if (
          typeof postId === "string" &&
          mongoose.Types.ObjectId.isValid(postId)
        ) {
          resolvedPostId = postId;
        } else {
          const numericPostId = Number.parseInt(String(postId), 10);
          if (Number.isFinite(numericPostId)) {
            const postByNumericId = await Post.findOne({ id: numericPostId })
              .select("_id")
              .lean();
            if (postByNumericId?._id) {
              resolvedPostId = postByNumericId._id.toString();
            }
          }
        }
        if (!resolvedPostId) {
          return createErrorResponse("Invalid post ID");
        }

        const pool = await Pool.findById(id);
        if (!pool) return createErrorResponse("Pool not found", 404);

        const isCreator = pool.creator.toString() === session.user.id;
        const isContributor = pool.contributors.some(
          (c: mongoose.Types.ObjectId) => c.toString() === session.user.id,
        );
        const isModeratorOrAdmin = ["admin", "moderator"].includes(
          session.user.role || "",
        );

        if (!isCreator && !isContributor && !isModeratorOrAdmin) {
          return createErrorResponse("Unauthorized", 403);
        }

        if (action === "add") {
          if (
            !pool.posts.some(
              (p: mongoose.Types.ObjectId) => p.toString() === resolvedPostId,
            )
          ) {
            pool.posts.push(new mongoose.Types.ObjectId(resolvedPostId));
            // Stamp the admission time for the new-item counters; a post
            // already in the pool keeps its original stamp.
            pool.postsWithMeta = withPostAddedAt(pool.postsWithMeta, {
              postId: new mongoose.Types.ObjectId(resolvedPostId),
              addedAt: new Date(),
            }) as typeof pool.postsWithMeta;
          }
          // Track as contributor if not creator and not already a contributor
          if (
            session.user.id !== pool.creator.toString() &&
            !pool.contributors.some(
              (c: mongoose.Types.ObjectId) => c.toString() === session.user.id,
            )
          ) {
            pool.contributors.push(
              new mongoose.Types.ObjectId(session.user.id),
            );
          }
        } else if (action === "remove") {
          pool.posts = pool.posts.filter(
            (p: mongoose.Types.ObjectId) => p.toString() !== resolvedPostId,
          );
          pool.postsWithMeta = withoutPostAddedAt(
            pool.postsWithMeta,
            resolvedPostId,
          ) as typeof pool.postsWithMeta;
        } else {
          return createErrorResponse("Invalid action");
        }

        await pool.save();
        revalidatePath("/sitemap_pools.xml");
        revalidatePath("/sitemap_uploads.xml");
        return { success: true, itemCount: pool.posts.length };
      } catch (e) {
        return createErrorResponse("Internal error", 500);
      }
    },
  );
  return handler(req);
}

export async function DELETE(
   req: Request,
   { params }: { params: Promise<{ id: string }> },
 ) {
   const handler = withAuth(
     async (session: { user: { id: string; role?: string } }) => {
       try {
         // Rate limiting: 5 pool deletions per minute per user
         const ip = req.headers.get("x-forwarded-for") || "anonymous";
         const rateLimitKey = `pool_delete_${session.user.id}_${ip}`;
         const rateLimitResult = rateLimitLegacy(rateLimitKey, 5, 60);
         if (rateLimitResult) {
           return rateLimitResult;
         }

         await dbConnect();

         const resolvedParams = await params;
         const { id } = resolvedParams;

         if (!mongoose.Types.ObjectId.isValid(id)) {
           return createErrorResponse("Invalid pool ID");
         }

         const pool = await Pool.findById(id);

         if (!pool) {
           return createErrorResponse("Pool not found", 404);
         }

         const isCreator = pool.creator.toString() === session.user.id;
         const isModeratorOrAdmin = ["admin", "moderator"].includes(
           session.user.role || "",
         );

         if (!isCreator && !isModeratorOrAdmin) {
           return createErrorResponse(
             "Only creator, moderator or admin can delete this pool",
             403,
           );
         }

         // Remove pool from user's pools array before deletion
         if (pool.creator) {
           await User.findByIdAndUpdate(pool.creator, {
             $pull: { pools: pool._id },
           });
         }

         // Also remove pool from contributors' pools arrays
         if (pool.contributors && pool.contributors.length > 0) {
           await User.updateMany(
             { _id: { $in: pool.contributors } },
             { $pull: { pools: pool._id } },
           );
         }

         await Pool.findByIdAndDelete(id);

         // Revalidate sitemap after pool deletion
         revalidatePath("/sitemap_pools.xml");

         return { message: "Pool deleted successfully" };
       } catch (error) {
         console.error("Error deleting pool:", error);
         return createErrorResponse("Internal server error", 500);
       }
     },
   );
   return handler(req);
 }

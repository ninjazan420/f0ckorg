import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import Pool from "@/models/Pool";
import Post from "@/models/Post";
import {
  collectMissingPostIds,
  statsForPool,
  type PoolLikeForStats,
  type PoolNewItemsStats,
} from "@/lib/pool-stats";
import { NextResponse } from "next/server";
import User from "@/models/User";
import { revalidatePath } from "next/cache";
import { checkPoolLimit, canCreatePrivatePool } from "@/lib/pool-limit";
import {
  canReadRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  RESTRICTED_VIEW_MESSAGE,
  restrictedContentResponse,
  validRatingsIn,
} from "@/lib/content-access";

/**
 * Real newItemsToday/newItemsThisWeek for a page of pools (same definition as
 * the pool detail route, via src/lib/pool-stats.ts). One Post lookup for the
 * page covers legacy pools without an addedAt stamp: their posts fall back
 * to Post.createdAt. Pools whose posts are all stamped need no lookup.
 */
async function newItemsStatsForPools(
  pools: readonly PoolLikeForStats[],
  now: Date,
): Promise<PoolNewItemsStats[]> {
  const missingIds = collectMissingPostIds(pools);
  const createdAtById = new Map<string, Date>();
  if (missingIds.length > 0) {
    const legacyPosts = await Post.find({ _id: { $in: missingIds } })
      .select("createdAt")
      .lean();
    for (const post of legacyPosts) {
      if (post.createdAt) createdAtById.set(post._id.toString(), post.createdAt);
    }
  }
  return pools.map((pool) => statsForPool(pool, createdAtById, now));
}

export async function POST(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    const { name, description, contentRating, isPublic } = await req.json();

    if (!name || name.trim().length === 0) {
      return createErrorResponse("Pool name is required");
    }

    if (name.length > 100) {
      return createErrorResponse("Pool name must be 100 characters or less");
    }

    if (description && description.length > 500) {
      return createErrorResponse("Description must be 500 characters or less");
    }

    // Rating policy: an unknown rating is rejected loudly instead of being
    // silently downgraded, so a client that asks for "unsafe" can never
    // believe it stored what it asked for. withAuth guarantees identity, so
    // restricted ratings are allowed for authenticated callers.
    if (
      contentRating !== undefined &&
      contentRating !== null &&
      !["safe", "sketchy", "unsafe"].includes(contentRating)
    ) {
      return createErrorResponse(
        "contentRating must be one of: safe, sketchy, unsafe",
      );
    }
    const validContentRating =
      contentRating === "sketchy" || contentRating === "unsafe"
        ? contentRating
        : "safe";

    await dbConnect();

    // Tier enforcement: free users are capped, premium is unlimited.
    const poolLimit = await checkPoolLimit(session.user.id);
    if (!poolLimit.allowed) {
      return NextResponse.json(
        {
          error: poolLimit.reason,
          currentCount: poolLimit.currentCount,
          limit: poolLimit.limit,
        },
        { status: 403 },
      );
    }

    // Private pools are a Premium feature (staff included).
    if (isPublic === false && !(await canCreatePrivatePool(session.user.id))) {
      return NextResponse.json(
        {
          error:
            "Private pools require Premium. Upgrade to create private pools!",
          currentCount: poolLimit.currentCount,
          limit: poolLimit.limit,
        },
        { status: 403 },
      );
    }

    const pool = await Pool.create({
      name: name.trim(),
      description: description?.trim() || "",
      creator: session.user.id,
      contributors: [session.user.id],
      posts: [],
      contentRating: validContentRating,
      isPublic: isPublic !== false,
      stats: {
        views: 0,
      },
    });

    revalidatePath("/sitemap_pools.xml");

    // Add pool reference to user
    await User.findByIdAndUpdate(session.user.id, {
      $push: { pools: pool._id },
    });

    await pool.populate("creator", "username avatar isPremium");

    // A fresh pool has no posts, so both counters are 0 by construction —
    // still computed through the shared helper, not hardcoded.
    const emptyStats = statsForPool(pool);

    return {
      message: "Pool created successfully",
      pool: {
        id: pool._id,
        name: pool.name,
        description: pool.description,
        creator: pool.creator,
        contentRating: pool.contentRating,
        isPublic: pool.isPublic,
        stats: pool.stats,
        itemCount: pool.posts?.length || 0,
        newItemsToday: emptyStats.newItemsToday,
        newItemsThisWeek: emptyStats.newItemsThisWeek,
        createdAt: pool.createdAt,
        updatedAt: pool.updatedAt,
      },
    };
  });
  return handler(req);
}

export async function GET(req: Request) {
  try {
    // Identity (session or X-API-Key) drives the rating gate below.
    const access = await resolveContentAccess(req);
    const isAuthenticatedViewer = access.authenticated;

    await dbConnect();

    const url = new URL(req.url);
    const page = parseInt(url.searchParams.get("page") || "1");
    const limit = Math.max(1, parseInt(url.searchParams.get("limit") || "12"));
    const search = url.searchParams.get("search") || "";
    const creator = url.searchParams.get("creator") || "";
    const contributor = url.searchParams.get("contributor") || "";
    const contentRating = url.searchParams.getAll("contentRating");
    const sortBy = url.searchParams.get("sortBy") || "newest";
    const timeRange = url.searchParams.get("time") || url.searchParams.get("timeRange") || "all";
    const offset = (page - 1) * limit;

    // Rating gate: a request that asks for a pool rating it may not read is
    // rejected with 401 before any database work happens. The readable set is
    // `readableRatings()` (session/API key → all, anonymous → safe + sketchy,
    // only "unsafe" stays session-only).
    const requestedRatings = validRatingsIn(contentRating);
    const deniedRatings = requestedRatings.filter(
      (rating) => !canReadRating(access, rating),
    );
    if (deniedRatings.length > 0) {
      return restrictedContentResponse(
        RESTRICTED_VIEW_MESSAGE,
        deniedRatings[0],
      );
    }

    const matchStage: any = { isPublic: true };

    // Unasked listings are pinned to the caller's readable ratings, so no
    // combination of the remaining filters (search/creator/sort) can surface
    // unreadable pools.
    if (requestedRatings.length > 0) {
      matchStage.contentRating = { $in: requestedRatings };
    } else if (!isAuthenticatedViewer) {
      matchStage.contentRating = ratingsQueryFilter(readableRatings(access));
    }

    // Time-range filter (createdAt cutoff, server-side so pagination stays correct)
    if (timeRange !== "all") {
      const now = new Date();
      const cutoff = new Date(now);
      if (timeRange === "day") cutoff.setDate(now.getDate() - 1);
      else if (timeRange === "week") cutoff.setDate(now.getDate() - 7);
      else if (timeRange === "month") cutoff.setMonth(now.getMonth() - 1);
      else if (timeRange === "year") cutoff.setFullYear(now.getFullYear() - 1);
      if (timeRange === "day" || timeRange === "week" || timeRange === "month" || timeRange === "year") {
        matchStage.createdAt = { $gte: cutoff };
      }
    }

    if (search) {
      const safeSearchPattern = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      matchStage.$or = [
        { name: { $regex: safeSearchPattern, $options: "i" } },
        { description: { $regex: safeSearchPattern, $options: "i" } },
      ];
    }

    if (creator) {
      const creatorQuery = { username: { $regex: creator.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } };
      const creators = await User.find(creatorQuery).select("_id");
      matchStage.creator = { $in: creators.map((c) => c._id) };
    }

    if (contributor) {
      const contributorQuery = { username: { $regex: contributor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } };
      const contributors = await User.find(contributorQuery).select("_id");
      matchStage.contributors = { $in: contributors.map((c) => c._id) };
    }

    let sortStage: any = { createdAt: -1 };
    switch (sortBy) {
      case "oldest":
        sortStage = { createdAt: 1 };
        break;
      case "most_viewed":
        sortStage = { "stats.views": -1 };
        break;
      case "most_items": {
        // Use aggregation to sort by posts array length
        const poolsWithCount = await Pool.aggregate([
          { $match: matchStage },
          {
            $addFields: {
              postCount: { $size: { $ifNull: ["$posts", []] } },
            },
          },
          { $sort: { postCount: -1 } },
          { $skip: offset },
          { $limit: limit },
          {
            $lookup: {
              from: "users",
              localField: "creator",
              foreignField: "_id",
              as: "creator",
            },
          },
          { $unwind: { path: "$creator", preserveNullAndEmptyArrays: true } },
        ]);

        const statsByIndex = await newItemsStatsForPools(
          poolsWithCount,
          new Date(),
        );

        const processedPools = poolsWithCount.map((pool, index) => ({
          id: pool._id,
          name: pool.name,
          description: pool.description,
          thumbnail: pool.coverImage || "/images/placeholder.jpg",
          itemCount: pool.postCount,
          viewCount: pool.stats?.views || 0,
          contentRating: pool.contentRating || "safe",
          isPublic: pool.isPublic !== false,
          creator: {
            name: pool.creator?.username || "anonymous",
            isPremium: pool.creator?.isPremium || false,
          },
          createdAt: pool.createdAt,
          updatedAt: pool.updatedAt,
          lastItemAddedAt: pool.updatedAt,
          newItemsToday: statsByIndex[index].newItemsToday,
          newItemsThisWeek: statsByIndex[index].newItemsThisWeek,
          contributors: pool.contributors?.length || 1,
        }));

        const totalPools = await Pool.countDocuments(matchStage);

        return NextResponse.json({
          pools: processedPools,
          pagination: {
            total: totalPools,
            page,
            perPage: limit,
            totalPages: Math.ceil(totalPools / limit),
          },
        });
      }
      case "recently_updated":
        sortStage = { updatedAt: -1 };
        break;
    }

    const totalPools = await Pool.countDocuments(matchStage);

    const pools = await Pool.find(matchStage)
      .populate("creator", "username avatar isPremium")
      .sort(sortStage)
      .skip(offset)
      .limit(limit)
      .lean();

    const statsByIndex = await newItemsStatsForPools(pools, new Date());

    const processedPools = pools.map((pool, index) => ({
      id: pool._id,
      name: pool.name,
      description: pool.description,
      thumbnail: pool.coverImage,
      thumbnails:
        pool.posts?.slice(0, 4).map((p: any) => `/api/posts/${p}/thumbnail`) ||
        [],
      itemCount: pool.posts?.length || 0,
      viewCount: pool.stats?.views || 0,
      contentRating: pool.contentRating || "safe",
      isPublic: pool.isPublic !== false,
      creator: {
        name: pool.creator?.username || "anonymous",
        isPremium: pool.creator?.isPremium || false,
      },
      createdAt: pool.createdAt,
      updatedAt: pool.updatedAt,
      lastItemAddedAt: pool.updatedAt,
      newItemsToday: statsByIndex[index].newItemsToday,
      newItemsThisWeek: statsByIndex[index].newItemsThisWeek,
      contributors: pool.contributors?.length || 1,
    }));

    return NextResponse.json({
      pools: processedPools,
      pagination: {
        total: totalPools,
        page,
        perPage: limit,
        totalPages: Math.ceil(totalPools / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching pools:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import Pool from "@/models/Pool";
import { NextResponse } from "next/server";
import { checkPoolLimit } from "@/lib/pool-limit";

export async function GET(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    try {
      await dbConnect();

      const url = new URL(req.url);
      const includePrivate = url.searchParams.get("includePrivate") === "true";

      const query: any = {
        $or: [{ creator: session.user.id }, { contributors: session.user.id }],
      };

      if (!includePrivate) {
        query.isPublic = true;
      }

      const pools = await Pool.find(query)
        .populate("creator", "username avatar isPremium")
        .sort({ updatedAt: -1 })
        .lean();

      const processedPools = pools.map((pool) => ({
        id: pool._id,
        name: pool.name,
        description: pool.description,
        coverImage: pool.coverImage || "/images/placeholder.jpg",
        itemCount: pool.posts?.length || 0,
        viewCount: pool.stats?.views || 0,
        contentRating: pool.contentRating || "safe",
        isPublic: pool.isPublic,
        isCreator: pool.creator?._id?.toString() === session.user.id,
        creator: {
          name: pool.creator?.username || "anonymous",
          isPremium: pool.creator?.isPremium || false,
        },
        createdAt: pool.createdAt,
        updatedAt: pool.updatedAt,
      }));

      const poolLimit = await checkPoolLimit(session.user.id);

      return NextResponse.json({
        pools: processedPools,
        total: pools.length,
        limit: {
          currentCount: poolLimit.currentCount,
          limit: poolLimit.limit,
          isUnlimited: poolLimit.limit === -1,
        },
      });
    } catch (error) {
      console.error("Error fetching user pools:", error);
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 },
      );
    }
  });
  return handler(req);
}

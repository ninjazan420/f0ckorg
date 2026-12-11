import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import {
  followLeaderboardPipeline,
  followTotalsPipeline,
  summarizeFollowTotals,
  toPublicLeaderboard,
  type FollowLeaderboardRow,
} from "@/lib/follow";

/**
 * Public follow statistics (`GET /api/stats/follows`).
 *
 * -> {
 *      leaderboard: [{ username, avatar, followers, role, isPrivate }],
 *      totals: { users, follows, averageFollowers }
 *    }
 *
 * `leaderboard` is the top 20 most-followed users. Counts are live (derived
 * from the stored `followers` arrays, deduplicated, self-follows excluded).
 * Private profiles keep their rank but publish `followers: null`
 * (`isPrivate: true`) - the same masking spirit as `/api/users`.
 */

// Same cache window as the other public stats endpoint.
export const revalidate = 300;

const TOP_FOLLOWED_LIMIT = 20;

export async function GET() {
  try {
    await dbConnect();

    const [topRows, totalsRows] = await Promise.all([
      User.aggregate(followLeaderboardPipeline(TOP_FOLLOWED_LIMIT)),
      User.aggregate(followTotalsPipeline()),
    ]);

    const totals = summarizeFollowTotals({
      users: totalsRows[0]?.users ?? 0,
      follows: totalsRows[0]?.follows ?? 0,
    });

    return NextResponse.json({
      leaderboard: toPublicLeaderboard(
        topRows as FollowLeaderboardRow[],
      ),
      totals,
    });
  } catch (error) {
    console.error("Error fetching follow stats:", error);
    return NextResponse.json({ error: "An error occurred" }, { status: 500 });
  }
}

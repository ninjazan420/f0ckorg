import { getClientIp } from "@/lib/client-ip";
import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import { rateLimitLegacy } from "@/lib/rateLimit";

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Hard cap for the query string before it hits the regex. */
const MAX_QUERY_LENGTH = 100;
/** Maximum number of suggestions returned. */
const MAX_SUGGESTIONS = 10;

export async function GET(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const rateLimitKey = `tag_suggest_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 20, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").slice(0, MAX_QUERY_LENGTH);

    if (!q || q.length < 1) {
      return NextResponse.json({ tags: [] });
    }

    await dbConnect();

    const escaped = escapeRegex(q);
    const qLower = q.toLowerCase();

    // Ranking: exact match first, then prefix matches, then contains matches;
    // within each bucket the more popular tag wins. Tags without any posts are
    // never suggested. Done in the database so a rare prefix match cannot be
    // pushed out by a flood of popular contains matches before the limit.
    const tags = await Tag.aggregate([
      {
        $match: {
          name: { $regex: escaped, $options: "i" },
          postsCount: { $gt: 0 },
        },
      },
      {
        $addFields: {
          _matchRank: {
            $cond: [
              { $eq: [{ $toLower: "$name" }, qLower] },
              0,
              {
                $cond: [
                  {
                    $eq: [
                      { $indexOfCP: [{ $toLower: "$name" }, qLower] },
                      0,
                    ],
                  },
                  1,
                  2,
                ],
              },
            ],
          },
        },
      },
      { $sort: { _matchRank: 1, postsCount: -1, name: 1 } },
      { $limit: MAX_SUGGESTIONS },
      { $project: { _id: 0, name: 1, postsCount: 1, type: 1 } },
    ]);

    return NextResponse.json({
      tags: tags.map((t: any) => ({
        name: t.name,
        postsCount: t.postsCount,
        type: t.type,
      })),
    });
  } catch (error) {
    console.error("Error in tag suggestions:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

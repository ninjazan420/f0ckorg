import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import type { PipelineStage } from "mongoose";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import Post from "@/models/Post";
import User from "@/models/User";
import { HOUR_MS, reportAgeHours } from "@/lib/report-sla";

/**
 * Queue counters for the moderation dashboard.
 *
 * The four legacy numbers (`pendingComments`, `reportedPosts`, …) are kept
 * unchanged for existing callers. `posts` / `comments` add the report aging
 * numbers, computed from the embedded `reports[].createdAt` timestamps:
 * `{ open, oldestAgeHours, last24h, olderThan48h }` — `open` counts reports,
 * not posts.
 */

interface SlaAggregateRow {
  _id: null;
  open: number;
  oldest: Date | null;
  last24h: number;
  olderThan48h: number;
}

function buildSlaPipeline(
  now: number,
  extraMatch: Record<string, unknown> = {},
): PipelineStage[] {
  const since24h = new Date(now - 24 * HOUR_MS);
  const slaCutoff = new Date(now - 48 * HOUR_MS);

  return [
    { $match: { ...extraMatch, "reports.0": { $exists: true } } },
    { $unwind: "$reports" },
    {
      $group: {
        _id: null,
        open: { $sum: 1 },
        oldest: { $min: "$reports.createdAt" },
        last24h: {
          $sum: { $cond: [{ $gte: ["$reports.createdAt", since24h] }, 1, 0] },
        },
        olderThan48h: {
          $sum: { $cond: [{ $lt: ["$reports.createdAt", slaCutoff] }, 1, 0] },
        },
      },
    },
  ];
}

function toSlaSummary(rows: SlaAggregateRow[], now: number) {
  const row = rows[0];
  if (!row) {
    return { open: 0, oldestAgeHours: null, last24h: 0, olderThan48h: 0 };
  }
  return {
    open: row.open ?? 0,
    oldestAgeHours: reportAgeHours(row.oldest, now),
    last24h: row.last24h ?? 0,
    olderThan48h: row.olderThan48h ?? 0,
  };
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (
      !session?.user?.role ||
      !["moderator", "admin"].includes(session.user.role)
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await dbConnect();

    const now = Date.now();

    // Parallel queries for better performance
    const [
      pendingComments,
      reportedPosts,
      activeUsers,
      reportedComments,
      postSlaRows,
      commentSlaRows,
    ] = await Promise.all([
      Comment.countDocuments({ status: "pending" }),
      Post.countDocuments({ "reports.0": { $exists: true } }),
      User.countDocuments({
        lastSeen: {
          $gte: new Date(now - 24 * HOUR_MS), // Last 24 hours
        },
      }),
      Comment.countDocuments({
        "reports.0": { $exists: true },
        status: "approved",
      }),
      Post.aggregate<SlaAggregateRow>(buildSlaPipeline(now)),
      // Same filter as the reported-comments queue so the numbers match it.
      Comment.aggregate<SlaAggregateRow>(
        buildSlaPipeline(now, { status: "approved" }),
      ),
    ]);

    return NextResponse.json({
      pendingComments,
      reportedPosts,
      activeUsers,
      reportedComments,
      // Report aging / SLA (all ages in hours, `oldestAgeHours` is null when
      // the queue is empty).
      posts: toSlaSummary(postSlaRows, now),
      comments: toSlaSummary(commentSlaRows, now),
    });
  } catch (error) {
    console.error("Error fetching moderation stats:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

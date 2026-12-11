import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import User from "@/models/User";
import {
  applyPublicStatsVisibility,
  buildWeeklySeries,
  CONTENT_RATINGS,
  longestUploadStreak,
  rankBestPostings,
  resolveStatsScope,
  startOfWeekUTC,
  statsWindowStart,
  sumWeekly,
  WEEKDAY_NAMES,
  type AggregateStats,
  type RatingBreakdownPoint,
  type StatsVisibility,
  type TopPostPoint,
  type WeeklyUploadPoint,
} from "@/lib/user-stats";
import { Types } from "mongoose";
import { getCanonicalPostId } from "@/lib/post-id";
import { toObjectIdList, userPostScopeMatch } from "@/lib/user-uploads";

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showUploads: true,
  showComments: true,
  showLikes: true,
};

function toBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Comment contents are private — own scope only. */
interface RecentComment {
  id: string;
  content: string;
  createdAt: Date | string;
  postTitle: string;
  /** KANONISCHE Post-URL-ID (id → numericId, nie _id). */
  postId: string | number | null;
}

/** One best-postings candidate before the canonical ranking. */
interface BestPostingCandidate {
  id: string | null;
  title: string;
  thumbnail: string;
  likes: number;
  favorites: number;
  comments: number;
  /** Parent post rating, forwarded to the client-side content filter. */
  contentRating?: "safe" | "sketchy" | "unsafe";
  createdAt: Date | string | null;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    const sessionUser = session?.user ?? null;

    const requestedUsername = request.nextUrl.searchParams.get("username");
    // "own" without a session is the only 401 left: own stats remain behind
    // the login wall. Public profiles must work for anonymous visitors.
    const scope = resolveStatsScope(sessionUser?.username, requestedUsername);
    if (scope === "own" && !sessionUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    let userId: Types.ObjectId;
    let targetUsername: string | undefined;
    let visibility: StatsVisibility = {
      showUploads: true,
      showComments: true,
      showLikes: true,
    };

    if (scope === "own") {
      if (!sessionUser?.id) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      userId = new Types.ObjectId(sessionUser.id);
    } else {
      const target = await User.findOne({
        username: { $regex: new RegExp(`^${escapeRegex(requestedUsername!)}`, "i") },
      })
        .select("username createdAt privacySettings")
        .lean();

      if (!target) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      const isOwnProfile =
        !!sessionUser?.username &&
        sessionUser.username.toLowerCase() === target.username.toLowerCase();
      const canBypassPrivacy =
        isOwnProfile ||
        (!!sessionUser?.role && ["admin", "moderator"].includes(sessionUser.role));

      const privacy = {
        ...DEFAULT_PRIVACY_SETTINGS,
        ...(target.privacySettings || {}),
      };
      if (privacy.isProfilePrivate && !canBypassPrivacy) {
        return NextResponse.json(
          { error: "This user's statistics are private." },
          { status: 403 },
        );
      }

      visibility = {
        showUploads: toBool(privacy.showUploads, true),
        showComments: toBool(privacy.showComments, true),
        showLikes: toBool(privacy.showLikes, true),
      };
      targetUsername = target.username;
      userId = new Types.ObjectId(target._id);
    }

    // Uploads-Scope EINMAL bauen und in allen Zählungen verwenden: Posts mit
    // `author === userId` UND Posts, die nur im `user.uploads`-Array stehen.
    // Sonst zählt "Uploads" anders als der Feed-Filter / das Activity-Log
    // (LIVE-Befund: 180 author-Posts vs. 181 uploads-Refs) — siehe
    // src/lib/user-uploads.ts. Dedup übernimmt MongoDB ($or matcht Docs).
    const scopeUser = await User.findById(userId).select("uploads").lean();
    const uploadIds = toObjectIdList(scopeUser?.uploads);
    const postScope = userPostScopeMatch(userId, uploadIds);

    const now = new Date();
    const weekStart = startOfWeekUTC(now);
    const seriesStart = statsWindowStart(now);
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );

    const [user, postFacet, commentFacet] = await Promise.all([
      User.findById(userId).select("createdAt favorites uploads").lean(),
      Post.aggregate([
        { $match: postScope },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  uploads: { $sum: 1 },
                  likes: { $sum: { $ifNull: ["$stats.likes", 0] } },
                  favorites: { $sum: { $ifNull: ["$stats.favorites", 0] } },
                  postComments: { $sum: { $ifNull: ["$stats.comments", 0] } },
                  postsThisWeek: {
                    $sum: {
                      $cond: [{ $gte: ["$createdAt", weekStart] }, 1, 0],
                    },
                  },
                  postsThisMonth: {
                    $sum: {
                      $cond: [{ $gte: ["$createdAt", monthStart] }, 1, 0],
                    },
                  },
                  likesThisWeek: {
                    $sum: {
                      $cond: [
                        { $gte: ["$createdAt", weekStart] },
                        { $ifNull: ["$stats.likes", 0] },
                        0,
                      ],
                    },
                  },
                  firstUpload: { $min: "$createdAt" },
                  lastUpload: { $max: "$createdAt" },
                },
              },
            ],
            // 12-week buckets keyed by the real week start (Monday UTC).
            // `$dateTrunc` (MongoDB 5+) means the key is a Date that the API
            // can match exactly against its own generated week keys.
            weekly: [
              { $match: { createdAt: { $gte: seriesStart } } },
              {
                $group: {
                  _id: {
                    $dateTrunc: {
                      date: "$createdAt",
                      unit: "week",
                      startOfWeek: "monday",
                      timezone: "UTC",
                    },
                  },
                  count: { $sum: 1 },
                  likes: { $sum: { $ifNull: ["$stats.likes", 0] } },
                },
              },
            ],
            // Tags are strings in the schema, but migrated/legacy docs can
            // carry `{ name }` objects — normalise to a name before grouping.
            tags: [
              { $unwind: { path: "$tags", preserveNullAndEmptyArrays: false } },
              {
                $project: {
                  name: {
                    $cond: [
                      { $eq: [{ $type: "$tags" }, "string"] },
                      "$tags",
                      { $ifNull: ["$tags.name", null] },
                    ],
                  },
                },
              },
              { $match: { name: { $type: "string", $ne: "" } } },
              { $group: { _id: "$name", count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
              { $limit: 10 },
            ],
            bestDay: [
              {
                $group: {
                  _id: {
                    $dateTrunc: {
                      date: "$createdAt",
                      unit: "day",
                      timezone: "UTC",
                    },
                  },
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1, _id: 1 } },
              { $limit: 1 },
            ],
            mostActiveWeekday: [
              { $group: { _id: { $dayOfWeek: "$createdAt" }, count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
              { $limit: 1 },
            ],
            // Distinct upload days (UTC) for the longest-streak aggregate.
            uploadDays: [
              {
                $group: {
                  _id: {
                    $dateTrunc: {
                      date: "$createdAt",
                      unit: "day",
                      timezone: "UTC",
                    },
                  },
                },
              },
              { $sort: { _id: 1 } },
            ],
            // Content-rating mix of the user's own uploads.
            ratings: [
              {
                $group: {
                  _id: { $ifNull: ["$contentRating", "safe"] },
                  count: { $sum: 1 },
                },
              },
            ],
            // Best postings: normalised engagement score
            // (likes*3 + favorites*2 + comments*1), tie-break likes, newest.
            // 12 candidates so the canonical JS ranking has room; the API
            // returns the top 6.
            bestPostings: [
              {
                $addFields: {
                  engagementScore: {
                    $add: [
                      { $multiply: [{ $ifNull: ["$stats.likes", 0] }, 3] },
                      { $multiply: [{ $ifNull: ["$stats.favorites", 0] }, 2] },
                      { $ifNull: ["$stats.comments", 0] },
                    ],
                  },
                },
              },
              {
                $sort: {
                  engagementScore: -1,
                  "stats.likes": -1,
                  createdAt: -1,
                },
              },
              { $limit: 12 },
              {
                $project: {
                  id: 1,
                  numericId: 1,
                  title: 1,
                  thumbnailUrl: 1,
                  imageUrl: 1,
                  createdAt: 1,
                  // Needed by the client-side content filter (hide/blur).
                  contentRating: { $ifNull: ["$contentRating", "safe"] },
                  likes: { $ifNull: ["$stats.likes", 0] },
                  favorites: { $ifNull: ["$stats.favorites", 0] },
                  comments: { $ifNull: ["$stats.comments", 0] },
                },
              },
            ],
          },
        },
      ]),
      Comment.aggregate([
        { $match: { author: userId, status: "approved" } },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  total: { $sum: 1 },
                  thisWeek: {
                    $sum: {
                      $cond: [{ $gte: ["$createdAt", weekStart] }, 1, 0],
                    },
                  },
                },
              },
            ],
            weekly: [
              { $match: { createdAt: { $gte: seriesStart } } },
              {
                $group: {
                  _id: {
                    $dateTrunc: {
                      date: "$createdAt",
                      unit: "week",
                      startOfWeek: "monday",
                      timezone: "UTC",
                    },
                  },
                  count: { $sum: 1 },
                },
              },
            ],
          },
        },
      ]),
    ]);

    const postData: any = postFacet?.[0] ?? {};
    const postTotals: any = postData.totals?.[0] ?? {};
    const commentData: any = commentFacet?.[0] ?? {};
    const commentTotals: any = commentData.totals?.[0] ?? {};

    const weeklyUploads: WeeklyUploadPoint[] = buildWeeklySeries(
      (postData.weekly ?? []).map((w: any) => ({ week: w._id, count: w.count })),
      now,
    );
    const weeklyLikes: WeeklyUploadPoint[] = buildWeeklySeries(
      (postData.weekly ?? []).map((w: any) => ({ week: w._id, count: w.likes })),
      now,
    );
    const weeklyComments: WeeklyUploadPoint[] = buildWeeklySeries(
      (commentData.weekly ?? []).map((w: any) => ({
        week: w._id,
        count: w.count,
      })),
      now,
    );

    const bestDayRaw: any = postData.bestDay?.[0];
    const bestDay =
      bestDayRaw && bestDayRaw._id
        ? {
            date: new Date(bestDayRaw._id).toISOString().slice(0, 10),
            count: bestDayRaw.count || 0,
          }
        : null;

    // `$dayOfWeek` is 1 = Sunday … 7 = Saturday → JS index is day - 1.
    const weekdayRaw: any = postData.mostActiveWeekday?.[0];
    const weekdayIndex =
      weekdayRaw && weekdayRaw._id ? Number(weekdayRaw._id) - 1 : -1;
    const mostActiveWeekday =
      weekdayIndex >= 0 && weekdayIndex < WEEKDAY_NAMES.length
        ? {
            weekday: weekdayIndex,
            name: WEEKDAY_NAMES[weekdayIndex],
            count: weekdayRaw.count || 0,
          }
        : null;

    const mappedCandidates: BestPostingCandidate[] = (
      postData.bestPostings ?? []
    ).map((post: any) => ({
      id: getCanonicalPostId(post),
      title: post.title || "Untitled",
      thumbnail: post.thumbnailUrl || post.imageUrl || "",
      likes: Number(post.likes) || 0,
      favorites: Number(post.favorites) || 0,
      comments: Number(post.comments) || 0,
      contentRating:
        post.contentRating === "sketchy" || post.contentRating === "unsafe"
          ? post.contentRating
          : "safe",
      createdAt: post.createdAt ?? null,
    }));

    const topPosts: TopPostPoint[] = rankBestPostings(
      mappedCandidates.filter(
        // Without a canonical URL id the card cannot link anywhere.
        (post): post is BestPostingCandidate & { id: string } =>
          post.id !== null,
      ),
      6,
    ).map((post) => ({
      id: post.id,
      title: post.title,
      thumbnail: post.thumbnail,
      likes: post.likes,
      favorites: post.favorites,
      comments: post.comments,
      score: post.score,
      contentRating: post.contentRating ?? "safe",
    }));

    // Engagement = interactions on the user's uploads (likes + favorites +
    // comments received), averaged over all uploads. The percentage and the
    // raw ratio are the same basis, formatted differently by the UI.
    const interactions =
      (postTotals.likes || 0) +
      (postTotals.favorites || 0) +
      (postTotals.postComments || 0);
    const uploadCount = postTotals.uploads || 0;
    const interactionsPerUpload =
      uploadCount > 0 ? interactions / uploadCount : 0;

    const ratingCounts = new Map<string, number>(
      (postData.ratings ?? []).map((entry: any) => [
        String(entry._id),
        Number(entry.count) || 0,
      ]),
    );
    const ratingBreakdown: RatingBreakdownPoint[] = CONTENT_RATINGS.map(
      (rating) => ({ rating, count: ratingCounts.get(rating) ?? 0 }),
    );

    const longestStreak = longestUploadStreak(
      (postData.uploadDays ?? []).map((day: any) => day._id),
    );

    const aggregate: AggregateStats = {
      totalUploads: postTotals.uploads || 0,
      totalLikesReceived: postTotals.likes || 0,
      totalComments: commentTotals.total || 0,
      totalFavorites: user?.favorites?.length || 0,
      memberSince: user?.createdAt,
      weeklyUploads,
      topTags: (postData.tags ?? []).map((t: any) => ({
        name: t._id,
        count: t.count,
      })),
      postsThisWeek: postTotals.postsThisWeek || 0,
      postsThisMonth: postTotals.postsThisMonth || 0,
      likesThisWeek: postTotals.likesThisWeek || 0,
      commentsThisWeek: commentTotals.thisWeek || 0,
      // Average over the fixed 12-week window, one decimal is enough.
      avgPostsPerWeek:
        Math.round((sumWeekly(weeklyUploads) / weeklyUploads.length) * 10) / 10,
      bestDay,
      mostActiveWeekday,
      firstUpload: postTotals.firstUpload ?? null,
      lastUpload: postTotals.lastUpload ?? null,
      topPosts,
      weeklyLikes,
      weeklyComments,
      engagementRate: Math.round(interactionsPerUpload * 1000) / 10,
      avgInteractionsPerUpload: Math.round(interactionsPerUpload * 100) / 100,
      longestStreak,
      ratingBreakdown,
    };

    // Comment contents are private: own scope only.
    let recentComments: RecentComment[] = [];
    if (scope === "own") {
      const comments = await Comment.find({
        author: userId,
        status: "approved",
      })
        .sort({ createdAt: -1 })
        .limit(20)
        .select("content createdAt post")
        .populate("post", "title numericId id")
        .lean();
      recentComments = comments.map((c: any) => ({
        id: c._id.toString(),
        content: c.content,
        createdAt: c.createdAt,
        postTitle: c.post?.title || "Unknown",
        // id-first, numericId nur als Legacy-Fallback — nie _id in der URL.
        postId: getCanonicalPostId(c.post),
      }));
    }

    if (scope === "public") {
      return NextResponse.json({
        ...applyPublicStatsVisibility(aggregate, visibility),
        recentComments: [],
        // The UI needs to tell "no uploads" apart from "uploads hidden by
        // this user" — the zeroed aggregates alone cannot express that.
        visibility,
        scope: "public",
        username: targetUsername,
      });
    }

    return NextResponse.json({
      ...aggregate,
      recentComments,
      visibility: { showUploads: true, showComments: true, showLikes: true },
      scope: "own",
    });
  } catch (error) {
    console.error("Error fetching user stats:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

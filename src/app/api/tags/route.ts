import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import User from "@/models/User";
import { withAuth, createErrorResponse } from "@/lib/api-utils";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  type ContentRating,
} from "@/lib/content-access";
import { healTagFollowersCounts } from "@/lib/tag-counts";
import {
  normalizeTagDescription,
  tagDescriptionErrorMessage,
} from "@/lib/tag-description";
import {
  LEADERBOARD_LIMIT,
  SAFE_TAGGED_POSTS_MATCH,
  buildActivityDays,
  buildSizeBuckets,
  computeTagCoverage,
  mapLeaderboardRows,
  mergeActivityCounts,
  mongoTimezoneOffset,
  normalizeTagType,
  startOfLocalDay,
  startOfLocalDaysAgo,
  startOfLocalWeek,
  tagContributorStages,
  tagPostFacet,
  tagTotalsGroupStage,
  toCount,
  type RecentTagEntry,
  type TagsStats,
  type WeeklyTagEntry,
} from "@/lib/tags-stats";

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showUploads: true,
  showLikes: true,
  showFavorites: true,
};

interface PrivacySettingsShape {
  isProfilePrivate?: boolean;
  showUploads?: boolean;
  showLikes?: boolean;
  showFavorites?: boolean;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search") || "";
    const page = parseInt(searchParams.get("page") || "1");
    const limit = Math.max(1, parseInt(searchParams.get("limit") || "20"));
    const sortBy = searchParams.get("sortBy") || "most_used";
    const author = searchParams.get("author") || "";
    const usedBy = searchParams.get("usedBy") || "";
    const timeRange = searchParams.get("timeRange") || "all";
    const minPosts = parseInt(searchParams.get("minPosts") || "0");
    const creator = searchParams.get("creator") || "";
    const tagType = searchParams.get("tagType") || "";
    const wantsStats = searchParams.get("stats") === "true";

    await dbConnect();

    // Viewer identity: drives the privacy checks below AND the readable rating
    // scope of every post-derived number on the page. `author`/`usedBy` derive
    // tag names from someone else's uploads, likes and favorites, so the same
    // owner / moderator / privacy-settings rules as the post interaction
    // filters apply here (no anonymous interest profiling).
    const access = await resolveContentAccess(request);
    const viewerRatings = readableRatings(access);
    const viewerUsername = access.sessionUser?.username?.toLowerCase() ?? null;
    const viewerIsModerator =
      !!access.role && ["admin", "moderator"].includes(access.role);
    const isOwnProfile = (username?: string | null) =>
      !!viewerUsername && !!username && viewerUsername === username.toLowerCase();

    // Aggregated site-wide tag statistics for the tags overview page.
    // One request, six parallel aggregations, no per-tag queries (no N+1).
    if (wantsStats) {
      const stats = await getTagsStats(viewerRatings);
      return NextResponse.json({ stats });
    }

    const query: any = {};
    let tagNameCandidates: Set<string> | null = null;

    const mergeTagNameCandidates = (names: string[]) => {
      const cleaned = [
        ...new Set(
          names.map((name) => String(name || "").trim()).filter(Boolean),
        ),
      ];
      if (!tagNameCandidates) {
        tagNameCandidates = new Set(cleaned);
        return;
      }
      tagNameCandidates = new Set(
        cleaned.filter((name) => tagNameCandidates!.has(name)),
      );
    };

    if (search) {
      query.name = { $regex: escapeRegex(search), $options: "i" };
    }

    if (minPosts > 0) {
      query.postsCount = { $gte: minPosts };
    }

    if (author) {
      const authorUser = await User.findOne({
        username: { $regex: escapeRegex(author), $options: "i" },
      }).select("_id username privacySettings");
      if (authorUser) {
        const privacy: PrivacySettingsShape = {
          ...DEFAULT_PRIVACY_SETTINGS,
          ...(authorUser.privacySettings || {}),
        };
        const canSeeUploads =
          viewerIsModerator ||
          isOwnProfile(authorUser.username) ||
          (!privacy.isProfilePrivate && privacy.showUploads !== false);
        if (!canSeeUploads) {
          return NextResponse.json({
            tags: [],
            pagination: { total: 0, page, limit, totalPages: 0 },
          });
        }
        const authorPosts = await Post.find({ author: authorUser._id });
        const authorTagNames = authorPosts.flatMap((post) => post.tags);
        mergeTagNameCandidates(authorTagNames);
      } else {
        return NextResponse.json({
          tags: [],
          pagination: { total: 0, page, limit, totalPages: 0 },
        });
      }
    }

    if (usedBy) {
      const user = await User.findOne({
        username: { $regex: escapeRegex(usedBy), $options: "i" },
      }).select("_id username privacySettings favorites likes");
      if (user) {
        const privacy: PrivacySettingsShape = {
          ...DEFAULT_PRIVACY_SETTINGS,
          ...(user.privacySettings || {}),
        };
        // Owner and moderators always see their own interaction filters;
        // everyone else is bound by showFavorites / showLikes and the
        // private-profile switch (same rules as liked_by / favorited_by).
        const canSeeInteractions =
          viewerIsModerator || isOwnProfile(user.username);
        const visibleFavorites =
          canSeeInteractions ||
          (!privacy.isProfilePrivate && privacy.showFavorites !== false);
        const visibleLikes =
          canSeeInteractions ||
          (!privacy.isProfilePrivate && privacy.showLikes !== false);
        const sourceIds = [
          ...(visibleFavorites ? user.favorites || [] : []),
          ...(visibleLikes ? user.likes || [] : []),
        ];
        if (sourceIds.length === 0) {
          return NextResponse.json({
            tags: [],
            pagination: { total: 0, page, limit, totalPages: 0 },
          });
        }
        const userPosts = await Post.find({
          _id: { $in: sourceIds },
        });
        const userTagNames = userPosts.flatMap((post) => post.tags);
        mergeTagNameCandidates(userTagNames);
      } else {
        return NextResponse.json({
          tags: [],
          pagination: { total: 0, page, limit, totalPages: 0 },
        });
      }
    }

    if (creator) {
      const creatorUser = await User.findOne({
        username: { $regex: new RegExp(`^${escapeRegex(creator)}$`, "i") },
      }).select("_id");
      if (creatorUser) {
        query.creator = creatorUser._id;
      } else {
        return NextResponse.json({
          tags: [],
          pagination: { total: 0, page, perPage: limit, totalPages: 0 },
        });
      }
    }

    if (tagType && ["character", "copyright", "artist", "meta"].includes(tagType)) {
      query.type = tagType;
    }

    if (timeRange !== "all") {
      // Derived from the Post collection, not from the denormalised
      // Tag.newPostsToday / newPostsThisWeek counters — those only move when
      // the maintenance cron runs, so the filters used to miss today's posts.
      const now = new Date();
      switch (timeRange) {
        case "day":
          mergeTagNameCandidates(
            await getTagsWithPostsInTimeRange(startOfLocalDay(now), viewerRatings),
          );
          break;
        case "week":
          mergeTagNameCandidates(
            await getTagsWithPostsInTimeRange(startOfLocalWeek(now), viewerRatings),
          );
          break;
        case "month": {
          const startDate = new Date(now);
          startDate.setMonth(startDate.getMonth() - 1);
          mergeTagNameCandidates(await getTagsWithPostsInTimeRange(startDate, viewerRatings));
          break;
        }
        case "year": {
          const startDate = new Date(now);
          startDate.setFullYear(startDate.getFullYear() - 1);
          mergeTagNameCandidates(await getTagsWithPostsInTimeRange(startDate, viewerRatings));
          break;
        }
      }
    }

    if (tagNameCandidates) {
      const names = [...tagNameCandidates];
      if (names.length === 0) {
        return NextResponse.json({
          tags: [],
          pagination: { total: 0, page, perPage: limit, totalPages: 0 },
        });
      }
      query.name = { ...(query.name || {}), $in: names };
    }

    let sortOptions: any = {};
    switch (sortBy) {
      case "most_used":
        sortOptions = { postsCount: -1 };
        break;
      case "newest":
        sortOptions = { createdAt: -1 };
        break;
      case "alphabetical":
        sortOptions = { name: 1 };
        break;
      case "trending":
        sortOptions = { newPostsThisWeek: -1, postsCount: -1 };
        break;
      case "followers":
        sortOptions = { followersCount: -1, postsCount: -1 };
        break;
      default:
        sortOptions = { postsCount: -1 };
    }

    const skip = (page - 1) * limit;

    const [tags, totalCount] = await Promise.all([
      Tag.find(query)
        .sort(sortOptions)
        .skip(skip)
        .limit(limit)
        .populate({
          path: "creator",
          select: "username",
          strictPopulate: false,
        })
        .lean(),
      Tag.countDocuments(query),
    ]);

    const tagNames = tags.map((tag: any) => tag.name).filter(Boolean);
    const liveActivity = await getLiveTagActivity(tagNames, viewerRatings);
    // Self-heal legacy zero follower counters (one aggregation per page,
    // only while stale zeros exist) so counts are real, not stuck at 0.
    const healedCounts = await healTagFollowersCounts(
      tags.map((tag: any) => tag._id).filter(Boolean),
    );
    const tagsWithLiveStats = tags.map((tag: any) => {
      const live = liveActivity.get(tag.name) || { today: 0, week: 0 };
      const healed = healedCounts.get(tag._id?.toString());
      return {
        ...tag,
        newPostsToday: live.today,
        newPostsThisWeek: live.week,
        ...(healed !== undefined ? { followersCount: healed } : {}),
      };
    });

    return NextResponse.json({
      tags: tagsWithLiveStats,
      pagination: {
        total: totalCount,
        page: page,
        perPage: limit,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching tags:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

async function getTagsWithPostsInTimeRange(
  startDate: Date,
  ratings: readonly ContentRating[],
) {
  const posts = await Post.find({
    contentRating: ratingsQueryFilter(ratings),
    createdAt: { $gte: startDate },
  }).select("tags");

  return [...new Set(posts.flatMap((post) => post.tags))];
}

/**
 * Live per-tag counters for one page of tags: posts created today / in the last
 * 7 days that carry the tag. Counted from the Post collection (only the ratings
 * the viewer may read — `readableRatings()`, matching what /tag/… actually
 * lists for them) instead of the stored counters, so a tag that got posts today
 * never shows 0.
 */
async function getLiveTagActivity(
  tagNames: string[],
  ratings: readonly ContentRating[],
) {
  if (!tagNames.length)
    return new Map<string, { today: number; week: number }>();

  const now = new Date();
  const startOfToday = startOfLocalDay(now);
  const startOfWeek = startOfLocalWeek(now);
  const ratingFilter = ratingsQueryFilter(ratings);

  const [todayAgg, weekAgg] = await Promise.all([
    Post.aggregate([
      {
        $match: {
          contentRating: ratingFilter,
          createdAt: { $gte: startOfToday },
          tags: { $in: tagNames },
        },
      },
      { $unwind: "$tags" },
      { $match: { tags: { $in: tagNames } } },
      { $group: { _id: "$tags", count: { $sum: 1 } } },
    ]),
    Post.aggregate([
      {
        $match: {
          contentRating: ratingFilter,
          createdAt: { $gte: startOfWeek },
          tags: { $in: tagNames },
        },
      },
      { $unwind: "$tags" },
      { $match: { tags: { $in: tagNames } } },
      { $group: { _id: "$tags", count: { $sum: 1 } } },
    ]),
  ]);

  const stats = new Map<string, { today: number; week: number }>();
  for (const name of tagNames) {
    stats.set(name, { today: 0, week: 0 });
  }
  for (const row of todayAgg) {
    const existing = stats.get(row._id) || { today: 0, week: 0 };
    stats.set(row._id, { ...existing, today: row.count });
  }
  for (const row of weekAgg) {
    const existing = stats.get(row._id) || { today: 0, week: 0 };
    stats.set(row._id, { ...existing, week: row.count });
  }
  return stats;
}

/**
 * Exact site-wide tag statistics for the tags overview page.
 *
 * "Posts" always means tagged posts whose rating the viewer may read
 * (`readableRatings()`), so the numbers match what /tag/… actually lists for
 * them. The post side is ONE aggregation with a `$facet` (totals, leaderboard,
 * size buckets, today, week, activity) and the tag side is three queries — four
 * round trips in total, never one query per tag.
 */
async function getTagsStats(
  ratings: readonly ContentRating[],
): Promise<TagsStats> {
  const now = new Date();
  const startOfToday = startOfLocalDay(now);
  const startOfWeek = startOfLocalWeek(now);
  const startOfActivity = startOfLocalDaysAgo(now, 6);
  const timezone = mongoTimezoneOffset(now);

  const [postFacets, tagTotalsRows, contributorRows, recentRows] =
    await Promise.all([
      Post.aggregate([
        {
          $match: {
            ...SAFE_TAGGED_POSTS_MATCH,
            contentRating: ratingsQueryFilter(ratings),
          },
        },
        {
          $facet: {
            ...tagPostFacet(LEADERBOARD_LIMIT),
            totals: [
              {
                $group: {
                  _id: null,
                  posts: { $sum: 1 },
                  assignments: { $sum: { $size: "$tags" } },
                },
              },
            ],
            todayByTag: [
              { $match: { createdAt: { $gte: startOfToday } } },
              { $unwind: "$tags" },
              { $group: { _id: "$tags", count: { $sum: 1 } } },
            ],
            todayPosts: [
              { $match: { createdAt: { $gte: startOfToday } } },
              { $count: "count" },
            ],
            weekByTag: [
              { $match: { createdAt: { $gte: startOfWeek } } },
              { $unwind: "$tags" },
              { $group: { _id: "$tags", count: { $sum: 1 } } },
            ],
            weekPosts: [
              { $match: { createdAt: { $gte: startOfWeek } } },
              { $count: "count" },
            ],
            activity: [
              { $match: { createdAt: { $gte: startOfActivity } } },
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: "%Y-%m-%d",
                      date: "$createdAt",
                      timezone,
                    },
                  },
                  count: { $sum: 1 },
                },
              },
              { $sort: { _id: 1 } },
            ],
          },
        },
      ] as any[]),
      Tag.aggregate([tagTotalsGroupStage(startOfWeek)]),
      Tag.aggregate(tagContributorStages(10)),
      Tag.find(
        {},
        { name: 1, type: 1, postsCount: 1, createdAt: 1 },
      )
        .sort({ createdAt: -1 })
        .limit(12)
        .lean(),
    ]);

  const facet = (postFacets[0] ?? {}) as Record<
    string,
    Array<Record<string, unknown>>
  >;
  const totalsRow = (facet.totals?.[0] ?? {}) as Record<string, unknown>;
  const tagTotals = (tagTotalsRows[0] ?? {}) as Record<string, unknown>;

  const totalTags = toCount(tagTotals.totalTags);
  const taggedPosts = toCount(totalsRow.posts);
  const totalPostTagAssignments = toCount(totalsRow.assignments);

  const topTags = mapLeaderboardRows(facet.leaderboard ?? []);
  const tagSizeBuckets = buildSizeBuckets(facet.sizeBuckets ?? [], totalTags);
  const topTagCoverage = computeTagCoverage(
    topTags.map((tag) => tag.postsCount),
  );

  const byCountDesc = (
    a: Record<string, unknown>,
    b: Record<string, unknown>,
  ) =>
    toCount(b.count) - toCount(a.count) ||
    String(a._id).localeCompare(String(b._id));

  const todayRows = [...(facet.todayByTag ?? [])].sort(byCountDesc);
  const weekRows = [...(facet.weekByTag ?? [])].sort(byCountDesc);

  const mostActiveTagToday =
    todayRows.length > 0 &&
    typeof todayRows[0]._id === "string" &&
    toCount(todayRows[0].count) > 0
      ? {
          name: todayRows[0]._id as string,
          count: toCount(todayRows[0].count),
        }
      : null;

  const topTagsThisWeek: WeeklyTagEntry[] = weekRows
    .filter((row) => typeof row._id === "string")
    .slice(0, 10)
    .map((row) => ({ name: row._id as string, postsCount: toCount(row.count) }));

  // Only real, still-existing users. Tags from the migration have no creator,
  // so they are excluded in the pipeline; deleted users drop out here.
  const topContributors = (contributorRows as Array<Record<string, unknown>>)
    .map((row) => ({
      username: typeof row.username === "string" ? row.username.trim() : "",
      tagsCount: toCount(row.tagsCount),
    }))
    .filter((entry) => entry.username.length > 0 && entry.tagsCount > 0)
    .slice(0, 10);

  const recentlyAddedTags: RecentTagEntry[] = (
    recentRows as Array<Record<string, unknown>>
  )
    .map((row) => ({
      name: typeof row.name === "string" ? row.name : "",
      type: normalizeTagType(row.type),
      postsCount: toCount(row.postsCount),
      createdAt:
        row.createdAt instanceof Date ? row.createdAt.toISOString() : undefined,
    }))
    .filter((tag) => tag.name.length > 0);

  return {
    totalTags,
    taggedPosts,
    totalPostTagAssignments,
    totalFollowers: toCount(tagTotals.totalFollowers),
    avgAssignmentsPerTag:
      totalTags > 0
        ? Math.round((totalPostTagAssignments / totalTags) * 100) / 100
        : 0,
    tagsWithNewPostsToday: (facet.todayByTag ?? []).length,
    postsToday: toCount(facet.todayPosts?.[0]?.count),
    tagsWithNewPostsThisWeek: (facet.weekByTag ?? []).length,
    postsThisWeek: toCount(facet.weekPosts?.[0]?.count),
    newTagsThisWeek: toCount(tagTotals.newTagsThisWeek),
    mostActiveTagToday,
    tagSizeBuckets,
    topTagCoverage,
    topTags,
    topTagsThisWeek,
    topContributors,
    recentlyAddedTags,
    activity: mergeActivityCounts(buildActivityDays(now), facet.activity ?? []),
  };
}
interface SessionWithUser {
  user: {
    id: string;
    isAdmin: boolean;
  };
}

export function POST(req: NextRequest) {
  return withAuth(async (session: { user: { id: string } }) => {
    // withAuth already verified the session exists
    // Check if user is admin or moderator
    const { getServerSession } = await import("next-auth");
    const { authOptions } = await import("@/lib/auth");
    const serverSession = await getServerSession(authOptions).catch(() => null);

    const role = serverSession?.user?.role || "";
    if (!["admin", "moderator"].includes(role)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    try {
      const body = await req.json();
      const { name } = body;
      const rawType = body?.type;

      if (!name || typeof name !== "string") {
        return NextResponse.json(
          { error: "Invalid tag name" },
          { status: 400 },
        );
      }

      // Optional wiki text — same plain-text rules as the staff update route.
      let description = "";
      if (body?.description !== undefined && body.description !== null) {
        const normalized = normalizeTagDescription(body.description);
        if (!normalized.ok) {
          return NextResponse.json(
            {
              error: tagDescriptionErrorMessage(normalized.error),
              code: normalized.error,
            },
            { status: 400 },
          );
        }
        description = normalized.value;
      }

      const ALLOWED_TYPES = ["character", "copyright", "artist", "meta"] as const;
      let type: (typeof ALLOWED_TYPES)[number] | null = null;
      if (rawType !== undefined && rawType !== null) {
        if (typeof rawType !== "string" || !ALLOWED_TYPES.includes(rawType as any)) {
          return NextResponse.json(
            { error: `Invalid tag type. Allowed: ${ALLOWED_TYPES.join(", ")}` },
            { status: 400 },
          );
        }
        type = rawType as (typeof ALLOWED_TYPES)[number];
      } else {
        // Auto-detect tag type from Danbooru-style prefixes when not explicitly given.
        const lower = String(name).toLowerCase();
        if (lower.startsWith("char:") || lower.startsWith("character:")) type = "character";
        else if (lower.startsWith("artist:")) type = "artist";
        else if (lower.startsWith("copyright:") || lower.startsWith("series:")) type = "copyright";
        else if (lower.startsWith("meta:") || lower.startsWith("general:")) type = "meta";
      }

      await dbConnect();

      const existingTag = await Tag.findOne({ name });
      if (existingTag) {
        return NextResponse.json(
          { error: "Tag already exists" },
          { status: 400 },
        );
      }

      const { revalidatePath } = await import("next/cache");
      
      const newTag = await Tag.create({
        name,
        type,
        description,
        creator: session.user.id,
        postsCount: 0,
        newPostsToday: 0,
        newPostsThisWeek: 0,
      });

      // Revalidate sitemap after creating tag
      revalidatePath("/sitemap_tags.xml");

      return NextResponse.json(newTag);
    } catch (error) {
      console.error("Error creating tag:", error);
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 },
      );
    }
  });
}

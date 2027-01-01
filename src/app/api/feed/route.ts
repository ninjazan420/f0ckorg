import { getClientIp } from "@/lib/client-ip";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import { NextRequest, NextResponse } from "next/server";
import User from "@/models/User";
import Tag from "@/models/Tag";
import Comment from "@/models/Comment";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { generateAdToken } from "@/lib/ad-token";
import { viewerHidesAds } from "@/lib/premium-limits";
import { isEffectivePremium } from "@/lib/premium-entitlement";
import { toPublicPremiumBadge } from "@/lib/public-post";
import { parseShuffleSeed } from "@/lib/shuffle";
import { reorderByShuffleOrder, shuffleIdSlice } from "@/lib/shuffle-page";
import {
  canReadRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  validRatingsIn,
} from "@/lib/content-access";
import {
  HIDDEN_UPLOADS_AUTHOR_FILTER,
  isUploaderBlockedForViewer,
} from "@/lib/post-visibility";

/**
 * INTERNAL feed endpoint — GET only, same query logic as GET /api/posts
 * (search, tag, uploader, liked_by/favorited_by/disliked_by, contentRating
 * array, sort, limit/offset).
 *
 * Content-rating policy matches /api/posts: the readable set comes from
 * `readableRatings()` — a session or API key may read every rating, an
 * anonymous visitor "safe" + "sketchy" (public, the 18+ dialog is client-side),
 * only "unsafe" stays session-only. Because the website UI (posts grid, tag
 * existence checks) calls this route, unreadable ratings are applied as a
 * filter instead of a 401 — the payload shape stays identical and the grid
 * keeps working.
 *
 * It is NOT part of the documented public API (/f0ck/api): external consumers
 * must use /api/posts.
 */

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showUploads: true,
  showLikes: true,
  showFavorites: true,
  showDislikes: true,
};

function escapeRegex(input: string) {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildUsernameRegex(input: string) {
  return new RegExp(`^${escapeRegex(input)}$`, "i");
}

function mergeIdConstraint(query: any, ids: any[]) {
  const cleanIds = ids.filter(Boolean);
  if (!query._id) {
    query._id = { $in: cleanIds };
    return;
  }
  query._id.$in = query._id.$in
    ? query._id.$in.filter((id: any) =>
        cleanIds.some((next: any) => String(next) === String(id)),
      )
    : cleanIds;
}

/**
 * One page of the deterministic shuffle order.
 *
 * `skip`/`limit` cannot be applied to an order that only exists in memory, so
 * every matching post id (plus its pin flag) is loaded first, the page slice
 * is computed by `shuffleIdSlice()` and then only those documents are fetched
 * back - in exactly the slice order - with the same projection and author
 * populate as the sorted query. Same seed + same id set => same order, so page
 * N never overlaps page N+1.
 */
async function loadShuffledPage(
  filter: any,
  offset: number,
  limit: number,
  seed: number,
): Promise<any[]> {
  const candidates = await Post.find({ ...filter, isAd: { $ne: true } })
    .select({ id: 1, isPinned: 1, _id: 0 })
    .lean()
    .exec();

  const pageIds = shuffleIdSlice(candidates as any, seed, offset, limit);
  if (pageIds.length === 0) return [];

  const docs = await Post.find({
    ...filter,
    isAd: { $ne: true },
    id: { $in: pageIds },
  })
    .select({
      id: 1,
      title: 1,
      imageUrl: 1,
      thumbnailUrl: 1,
      stats: 1,
      contentRating: 1,
      meta: 1,
      author: 1,
      mediaType: 1,
      hasAudio: 1,
      isPinned: 1,
      isAd: 1,
      createdAt: 1,
      tags: 1,
      _id: 0,
    })
    .populate("author", "username avatar role premium member admin moderator")
    .exec();

  return reorderByShuffleOrder(docs as any, pageIds);
}

export async function GET(req: Request) {
  try {
    // Identity is resolved (privacy + hide-ads checks need the viewer) and
    // decides the rating scope of this request.
    const access = await resolveContentAccess(req);
    const isAuthenticatedViewer = access.authenticated;
    const session = access.sessionUser
      ? {
          user: {
            id: access.sessionUser.id,
            username: access.sessionUser.username,
            role: access.sessionUser.role || "user",
          },
        }
      : null;
    const isModeratorOrAdmin =
      !!session?.user?.role && ["admin", "moderator"].includes(session.user.role);
    const ownUserId = session?.user?.id || null;
    const ip = getClientIp(req);
    const rateLimitResult = rateLimitLegacy(`fetch_feed_${ip}`, 300, 60); // 300 requests per minute
    if (rateLimitResult) {
      return rateLimitResult;
    }

    await dbConnect();

    // Premium "Hide Advertisements" enforcement (identical to /api/posts).
    let hideAdsForViewer = false;
    if (session?.user?.id) {
      try {
        const viewer = await User.findById(session.user.id)
          .select("role isPremium premium")
          .lean();
        hideAdsForViewer = viewerHidesAds(
          isEffectivePremium(viewer as any),
          (viewer?.premium as { hideAds?: boolean } | undefined)?.hideAds,
        );
      } catch {
        // Fail open (show ads) — never break the feed on a flag lookup error.
        hideAdsForViewer = false;
      }
    }

    // Parse query parameters
    const url = new URL(req.url);
    const offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0"));
    const limit = Math.min(
      100,
      Math.max(1, parseInt(url.searchParams.get("limit") || "28")),
    );
    const search = url.searchParams.get("search") || "";
    const uploader =
      url.searchParams.get("uploader") || url.searchParams.get("author") || "";
    const commenter = url.searchParams.get("commenter") || "";
    const minLikes = parseInt(url.searchParams.get("minLikes") || "0");
    const dateFrom = url.searchParams.get("dateFrom") || "";
    const dateTo = url.searchParams.get("dateTo") || "";
    const sortBy = url.searchParams.get("sortBy") || "newest";
    const followingFeed = url.searchParams.get("following") === "1";
    const sinceRaw = url.searchParams.get("since") || "";
    const sinceDate = sinceRaw && !Number.isNaN(Date.parse(sinceRaw))
      ? new Date(sinceRaw)
      : null;
    const contentRating = url.searchParams.getAll("contentRating");
    const tags = url.searchParams.getAll("tag");
    // `/posts` shuffle mode. Missing or invalid seed => normal sorted view, so
    // an old client (or a hand-edited URL) can never get a half-shuffled list.
    const shuffleSeed = parseShuffleSeed(url.searchParams.get("shuffleSeed"));

    // Build query object
    const query: any = {};

    // Global privacy enforcement for feed and all filter combinations.
    // A private profile only hides the profile page; uploads stay public
    // unless the user explicitly turned off "Show uploads".
    if (!isModeratorOrAdmin) {
      const globallyHiddenUsers = await User.find(
        HIDDEN_UPLOADS_AUTHOR_FILTER,
      ).select("_id");
      const hiddenAuthorIds = globallyHiddenUsers
        .map((u) => u._id.toString())
        .filter((id) => id !== ownUserId);

      if (hiddenAuthorIds.length > 0) {
        query.author = {
          ...(query.author || {}),
          $nin: hiddenAuthorIds,
        };
      }
    }

    // Text search (if provided)
    if (search) {
      const safeSearchPattern = escapeRegex(search);
      query.$or = [
        { title: { $regex: safeSearchPattern, $options: "i" } },
        { tags: { $regex: safeSearchPattern, $options: "i" } },
      ];
    }

    // Tag filter
    if (tags && tags.length > 0) {
      // All specified tags must be contained in the post (AND connection)
      query.tags = { $all: tags };
    }

    // Uploader filter
    if (uploader) {
      // Exakte Username-Auflösung (case-insensitive, verankert) — NIE ein
      // Substring-Regex: "ninja" darf nicht "ninja_fan"-Posts mitbringen
      // (keine stillen Teilmengen).
      const authorQuery = {
        username: { $regex: new RegExp(`^${escapeRegex(uploader)}$`, "i") },
      };
      const authors = await User.find(authorQuery).select("_id uploads");
      const visibleAuthorIds: any[] = [];
      const uploadPostIds: any[] = [];
      for (const author of authors) {
        const fullAuthor = await User.findById(author._id).select(
          "username role privacySettings",
        );
        if (!fullAuthor) continue;
        const privacy = {
          ...DEFAULT_PRIVACY_SETTINGS,
          ...(fullAuthor.privacySettings || {}),
        };
        const isOwn =
          !!session?.user &&
          session.user.username?.toLowerCase() ===
            fullAuthor.username.toLowerCase();
        const isMod =
          !!session?.user?.role &&
          ["admin", "moderator"].includes(session.user.role);
        // Private/hidden profiles bleiben außen vor (wie bisher): nur der
        // Owner selbst und Mods sehen ihre Uploads.
        const isBlocked = isUploaderBlockedForViewer(privacy, {
          isOwn,
          isMod,
        });
        if (isBlocked) continue;

        visibleAuthorIds.push(author._id);

        // Posts, die nur im uploads-Array des Users stehen (ihr `author`
        // zeigt woandershin) — sonst fehlen Uploads im Feed-Filter still.
        for (const postId of (author as any).uploads || []) {
          if (!postId) continue;
          uploadPostIds.push(postId);
        }
      }
      // Keine stillen Teilmengen: nur exakte ObjectId-Referenzen
      // (`$in` über echte _ids), keine Username- oder String-Partialmatches.
      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { author: { $in: visibleAuthorIds } },
            { _id: { $in: uploadPostIds } },
          ],
        },
      ];
      if (visibleAuthorIds.length === 0 && uploadPostIds.length === 0) {
        // Kein sichtbarer Uploader → der Filter matcht nichts (wie bisher).
        query.author = { ...(query.author || {}), $in: [] };
      }
    }

    // Commenter filter
    if (commenter) {
      const commenterQuery = {
        username: { $regex: commenter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" },
      };
      const commenters = await User.find(commenterQuery).select("_id");
      const commenterIds = commenters.map((c) => c._id);

      const postsWithComments = await Comment.find({
        author: { $in: commenterIds },
      }).distinct("post");

      mergeIdConstraint(query, postsWithComments as any[]);
    }

    // Following feed: posts by followed users OR carrying a followed tag.
    // Requires a signed-in viewer; anonymous callers get an empty page (the
    // grid explains that a sign-in is needed instead of a hard error).
    if (followingFeed) {
      if (!isAuthenticatedViewer || !ownUserId) {
        return NextResponse.json({
          posts: [],
          pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
          followingFeed: { requiresAuth: true },
        });
      }

      const viewer = await User.findById(ownUserId)
        .select("following tags")
        .lean();
      const followingIds = (viewer?.following || []).filter(Boolean);
      // `User.tags` holds Tag ObjectIds, while Post.tags holds tag NAMES -
      // resolve the names first or the tag condition can never match.
      const followedTagIds = (viewer?.tags || []).filter(Boolean);
      let followedTags: string[] = [];
      if (followedTagIds.length > 0) {
        const tagDocs = await Tag.find({ _id: { $in: followedTagIds } })
          .select("name")
          .lean();
        followedTags = tagDocs
          .map((tag) =>
            String(tag.name || "")
              .trim()
              .toLowerCase()
              .replace(/\s+/g, "_"),
          )
          .filter(Boolean);
      }

      const conditions: Record<string, unknown>[] = [];
      if (followingIds.length > 0) {
        conditions.push({ author: { $in: followingIds } });
      }
      if (followedTags.length > 0) {
        conditions.push({ tags: { $in: followedTags } });
        conditions.push({ "tags.name": { $in: followedTags } });
      }

      if (conditions.length === 0) {
        return NextResponse.json({
          posts: [],
          pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
          followingFeed: { empty: true },
        });
      }

      query.$and = [...(query.$and || []), { $or: conditions }];
    }

    // Content rating filter
    // The readable set is decided once by `readableRatings()`: session/API key
    // → every rating, anonymous → safe + sketchy (sketchy is public, only
    // unsafe stays session-only). Selections the caller may not read are
    // dropped here (this route answers with an empty page instead of a 401, so
    // the website grid never breaks), which also means a restricted-only
    // request can never leak unsafe metadata.
    const requestedRatings = validRatingsIn(contentRating);
    const allowedRatings = requestedRatings.filter((rating) =>
      canReadRating(access, rating),
    );
    if (requestedRatings.length > 0) {
      if (allowedRatings.length === 0) {
        return NextResponse.json({
          posts: [],
          totalPosts: 0,
          currentPage: Math.floor(offset / limit) + 1,
          totalPages: 0,
        });
      }
      query.contentRating = { $in: allowedRatings };
    } else if (!isAuthenticatedViewer) {
      query.contentRating = ratingsQueryFilter(readableRatings(access));
    }

    // Min likes filter
    if (minLikes > 0) {
      query["stats.likes"] = { $gte: minLikes };
    }

    // Date range filter (+ optional "since" lower bound for the follow feed)
    if (dateFrom || dateTo || sinceDate) {
      query.createdAt = {};
      const lowerBound = [dateFrom, sinceDate?.toISOString()]
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1);
      if (lowerBound) {
        query.createdAt.$gte = new Date(lowerBound);
      }
      if (dateTo) {
        query.createdAt.$lte = new Date(dateTo);
      }
    }

    // "Liked by" filter
    if (url.searchParams.has("liked_by") || url.searchParams.has("liked")) {
      const username =
        url.searchParams.get("liked_by") || url.searchParams.get("liked");
      const user = await User.findOne({
        username: buildUsernameRegex(String(username || "")),
      });
      if (user && user.likes && user.likes.length > 0) {
        const privacy = {
          ...DEFAULT_PRIVACY_SETTINGS,
          ...(user.privacySettings || {}),
        };
        const isOwn =
          !!session?.user &&
          session.user.username?.toLowerCase() === user.username?.toLowerCase();
        const isMod =
          !!session?.user?.role &&
          ["admin", "moderator"].includes(session.user.role);
        if (
          (privacy.isProfilePrivate || !privacy.showLikes) &&
          !isOwn &&
          !isMod
        ) {
          return NextResponse.json({
            posts: [],
            pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
          });
        }
        mergeIdConstraint(query, user.likes as any[]);
      } else {
        return NextResponse.json({
          posts: [],
          pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
        });
      }
    }

    // "Favorited by" filter
    if (
      url.searchParams.has("favorited_by") ||
      url.searchParams.has("favorited")
    ) {
      const username =
        url.searchParams.get("favorited_by") ||
        url.searchParams.get("favorited");
      const user = await User.findOne({
        username: buildUsernameRegex(String(username || "")),
      });
      if (user && user.favorites && user.favorites.length > 0) {
        const privacy = {
          ...DEFAULT_PRIVACY_SETTINGS,
          ...(user.privacySettings || {}),
        };
        const isOwn =
          !!session?.user &&
          session.user.username?.toLowerCase() === user.username?.toLowerCase();
        const isMod =
          !!session?.user?.role &&
          ["admin", "moderator"].includes(session.user.role);
        if (
          (privacy.isProfilePrivate || !privacy.showFavorites) &&
          !isOwn &&
          !isMod
        ) {
          return NextResponse.json({
            posts: [],
            pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
          });
        }
        mergeIdConstraint(query, user.favorites as any[]);
      } else {
        return NextResponse.json({
          posts: [],
          pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
        });
      }
    }

    // "Disliked by" filter
    if (
      url.searchParams.has("disliked_by") ||
      url.searchParams.has("disliked")
    ) {
      const username =
        url.searchParams.get("disliked_by") || url.searchParams.get("disliked");
      const user = await User.findOne({
        username: buildUsernameRegex(String(username || "")),
      });
      if (user && user.dislikes && user.dislikes.length > 0) {
        const privacy = {
          ...DEFAULT_PRIVACY_SETTINGS,
          ...(user.privacySettings || {}),
        };
        const isOwn =
          !!session?.user &&
          session.user.username?.toLowerCase() === user.username?.toLowerCase();
        const isMod =
          !!session?.user?.role &&
          ["admin", "moderator"].includes(session.user.role);
        if (
          (privacy.isProfilePrivate || !privacy.showDislikes) &&
          !isOwn &&
          !isMod
        ) {
          return NextResponse.json({
            posts: [],
            pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
          });
        }
        mergeIdConstraint(query, user.dislikes as any[]);
      } else {
        return NextResponse.json({
          posts: [],
          pagination: { total: 0, page: 1, perPage: limit, totalPages: 0 },
        });
      }
    }

    // Determine sort order
    let sortOptions: any = { id: -1 }; // Default to newest
    switch (sortBy) {
      case "oldest":
        sortOptions = { id: 1 };
        break;
      case "most_liked":
        sortOptions = { "stats.likes": -1 };
        break;
      case "most_commented":
        sortOptions = { "stats.comments": -1 };
        break;
    }

    // Get total count for pagination
    // Hide-ads viewers never see ad posts: exclude them from the total so
    // pagination stays consistent for premium feeds.
    if (hideAdsForViewer) {
      query.isAd = { $ne: true };
    }
    const totalPosts = await Post.countDocuments(query);

    // Get all ads first (they need to be mixed randomly).
    // Skipped entirely for hide-ads viewers (no ad query, full limit for
    // normal posts).
    const allAds = hideAdsForViewer
      ? []
      : await Post.find({ ...query, isAd: true })
      .select({
        id: 1,
        title: 1,
        imageUrl: 1,
        thumbnailUrl: 1,
        stats: 1,
        contentRating: 1,
        meta: 1,
        author: 1,
        mediaType: 1,
        hasAudio: 1,
        isPinned: 1,
        isAd: 1,
        createdAt: 1,
        tags: 1,
        _id: 0,
      })
      .populate("author", "username avatar role premium member admin moderator");

    // Calculate how many ads to include on this page (roughly 1 ad per 10 posts)
    const adsPerPage =
      allAds.length > 0 ? Math.min(Math.ceil(limit / 10), allAds.length) : 0;

    // Adjust limit for normal posts to make room for ads
    const normalPostsLimit = limit - adsPerPage;

    // Get normal posts (excluding ads) with adjusted limit.
    // With a shuffle seed the page comes from the deterministic in-memory
    // order (pinned first, then the seeded key) instead of the database sort;
    // offset/limit keep their meaning, so page N = page N of the shuffled
    // order and rows stay stable while infinite scroll appends.
    const normalPosts =
      shuffleSeed !== null
        ? await loadShuffledPage(query, offset, normalPostsLimit, shuffleSeed)
        : await Post.find({ ...query, isAd: { $ne: true } })
            .select({
              id: 1,
              title: 1,
              imageUrl: 1,
              thumbnailUrl: 1,
              stats: 1,
              contentRating: 1,
              meta: 1,
              author: 1,
              mediaType: 1,
              hasAudio: 1,
              isPinned: 1,
              isAd: 1,
              createdAt: 1,
              tags: 1,
              _id: 0,
            })
            .populate(
              "author",
              "username avatar role premium member admin moderator",
            )
            .sort({ isPinned: -1, ...sortOptions }) // Pinned posts first
            .skip(offset)
            .limit(normalPostsLimit);

    // Start with normal posts
    const mixedPosts = [...normalPosts];

    if (allAds.length > 0 && adsPerPage > 0) {
      const pageNumber = Math.floor(offset / limit);
      const shuffledAds = [...allAds].sort(() => Math.random() - 0.5);
      const pageAds = shuffledAds.slice(0, adsPerPage);
      const pinnedCount = mixedPosts.filter((post) => post.isPinned).length;

      pageAds.forEach((ad) => {
        let minPosition: number;
        let maxPosition: number;

        if (pageNumber === 0) {
          minPosition = Math.max(pinnedCount, 2);
          maxPosition = mixedPosts.length;
        } else {
          minPosition = 0;
          maxPosition = mixedPosts.length;
        }

        if (maxPosition <= minPosition) {
          mixedPosts.push(ad);
          return;
        }

        const randomPosition =
          Math.floor(Math.random() * (maxPosition - minPosition + 1)) +
          minPosition;
        const safePosition = Math.min(randomPosition, mixedPosts.length);
        mixedPosts.splice(safePosition, 0, ad);
      });
    }

    const posts = mixedPosts;

    // Process posts including ad status and video flags
    const processedPosts = posts.map((post) => {
      const postId = post._id || post.id;
      const numericId = typeof postId === "number" ? postId : undefined;
      const rawAuthor: any = post.author || { username: "anonymous" };
      const safeAuthor =
        typeof rawAuthor?.toObject === "function"
          ? rawAuthor.toObject()
          : { ...rawAuthor };
      safeAuthor.premium = toPublicPremiumBadge(
        safeAuthor.role,
        safeAuthor.premium,
      );
      delete safeAuthor._id;
      return {
        id: postId,
        title: post.title || "",
        thumbnail: post.thumbnailUrl || "/images/placeholder.jpg",
        imageUrl: post.imageUrl || "",
        likes: post.stats?.likes || 0,
        comments: post.stats?.comments || 0,
        favorites: post.stats?.favorites || 0,
        stats: {
          likes: post.stats?.likes || 0,
          comments: post.stats?.comments || 0,
          favorites: post.stats?.favorites || 0,
        },
        contentRating: post.contentRating || "safe",
        isPinned: post.isPinned || false,
        isAd: post.isAd || false,
        // Ad links look exactly like normal post links: no `ad-` marker, so
        // ad blockers cannot match the URL. The token itself never contains
        // the substring "ad" either.
        adUrl:
          post.isAd && numericId !== undefined
            ? `/post/${generateAdToken(numericId)}`
            : undefined,
        author: safeAuthor,
        mediaType: post.meta?.isVideo
          ? "video"
          : post.meta?.format === "gif"
            ? "gif"
            : "image",
        // Animations-Flag fürs Frontend (mit Legacy-Fallback: alte GIF-Posts
        // haben kein Flag, aber format verrät sie).
        isAnimated:
          post.isAnimated ??
          post.meta?.isAnimated ??
          post.meta?.format === "gif",
        hasAudio: post.meta?.isVideo ? true : false,
        tags: post.tags || [],
      };
    });

    return NextResponse.json({
      posts: processedPosts,
      totalPosts,
      currentPage: Math.floor(offset / limit) + 1,
      totalPages: Math.ceil(totalPosts / limit),
    });
  } catch (error) {
    console.error("Error fetching feed posts:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

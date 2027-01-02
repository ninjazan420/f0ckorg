import { getClientIp } from "@/lib/client-ip";
import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import { NextRequest, NextResponse } from "next/server";
import User from "@/models/User";
import Comment from "@/models/Comment";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { revalidatePath } from "next/cache";
import { generateAdToken } from "@/lib/ad-token";
import { viewerHidesAds } from "@/lib/premium-limits";
import { isEffectivePremium } from "@/lib/premium-entitlement";
import { toPublicAuthor } from "@/lib/public-post";
import { parseShuffleSeed } from "@/lib/shuffle";
import { reorderByShuffleOrder, shuffleIdSlice } from "@/lib/shuffle-page";
import {
  CONTENT_RATINGS,
  canReadRating,
  isContentRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  RESTRICTED_VIEW_MESSAGE,
  restrictedContentResponse,
  validRatingsIn,
} from "@/lib/content-access";
import {
  HIDDEN_UPLOADS_AUTHOR_FILTER,
  isUploaderBlockedForViewer,
} from "@/lib/post-visibility";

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
 * Mongo cannot `skip`/`limit` a computed order, so the matching post ids (plus
 * the pin flag) are loaded first, `shuffleIdSlice()` picks the page window and
 * only that slice is fetched back - in slice order - with the same projection
 * and author populate as the sorted query. Same seed + same id set => same
 * order, so pages never overlap and infinite scroll stays append-only.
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
    .populate(
      "author",
      "username avatar role premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
    )
    .exec();

  return reorderByShuffleOrder(docs as any, pageIds);
}

/**
 * POST /api/posts — create a post.
 *
 * `withAuth` returns the route handler, so the handler must be *invoked* here
 * (same pattern as /api/pools). Returning it unwrapped would hand Next.js a
 * function instead of a Response.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    // Rate limiting: 5 posts per minute per user
    const ip = getClientIp(req);
    const rateLimitKey = `post_user_${session.user.id}_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 5, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    const { title, content, mediaUrl, mediaType, tags, isNSFW, contentRating } =
      await req.json();

    if (!title || !content || !mediaUrl || !mediaType) {
      return createErrorResponse(
        "Title, content, mediaUrl and mediaType are required",
      );
    }

    // Rating policy: safe is anonymous-writable, sketchy/unsafe need a session
    // (withAuth guarantees one here — an invalid rating is rejected loudly).
    let requestedRating: (typeof CONTENT_RATINGS)[number] = "safe";
    if (contentRating !== undefined && contentRating !== null) {
      if (!isContentRating(contentRating)) {
        return createErrorResponse(
          `contentRating must be one of: ${CONTENT_RATINGS.join(", ")}`,
        );
      }
      // withAuth already rejected anonymous callers with 401.
      requestedRating = contentRating;
    }

    // Input validation and sanitization
    if (typeof title !== "string" || title.length > 200) {
      return createErrorResponse(
        "Title must be a string with max 200 characters",
      );
    }

    if (typeof content !== "string" || content.length > 5000) {
      return createErrorResponse(
        "Content must be a string with max 5000 characters",
      );
    }

    if (typeof mediaUrl !== "string" || !mediaUrl.startsWith("http")) {
      return createErrorResponse("mediaUrl must be a valid URL");
    }

    const allowedMediaTypes = ["image", "video", "gif"];
    if (!allowedMediaTypes.includes(mediaType)) {
      return createErrorResponse("mediaType must be image, video, or gif");
    }

    // Sanitize tags if provided
    let sanitizedTags = [];
    if (Array.isArray(tags)) {
      sanitizedTags = tags
        .filter(
          (tag) =>
            typeof tag === "string" && tag.length > 0 && tag.length <= 50,
        )
        .map((tag) => tag.trim().toLowerCase())
        .slice(0, 30); // Max 30 tags
    }

    await dbConnect();
    const post = await Post.create({
      title: title.trim(),
      content: content.trim(),
      mediaUrl,
      mediaType,
      tags: sanitizedTags,
      isNSFW: isNSFW || false,
      contentRating: requestedRating,
      author: session.user.id,
    });

    revalidatePath("/");
    revalidatePath("/posts");
    revalidatePath("/sitemap_uploads.xml");

    // Tag-update notifications for users who favorited these tags.
    // Non-blocking: post creation must never fail or slow down because
    // of fan-out notifications.
    if (sanitizedTags.length > 0) {
      const { NotificationService } = await import(
        "@/lib/services/notificationService"
      );
      NotificationService.notifyTagUpdate(
        sanitizedTags,
        post._id.toString(),
        session.user.id,
        post.title,
        (post as any).thumbnailUrl || (post as any).imageUrl || null,
      ).catch((notifyError) => {
        console.error("Error sending tag-update notifications:", notifyError);
      });
    }

    return NextResponse.json({ message: "Post created successfully", post });
  });
  return handler(req);
}

export async function GET(req: Request) {
  try {
    // Identity first: session cookie or X-API-Key. The readable set comes from
    // `readableRatings()`: session/API key → every rating, anonymous → safe +
    // sketchy (the 18+ dialog is client-side, not an access gate; only
    // "unsafe" stays session-only). A request that asks for a rating it may not
    // read is rejected with 401 (never a silently emptied list).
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
    const rateLimitResult = rateLimitLegacy(`fetch_posts_${ip}`, 50, 60); // 50 requests per minute
    if (rateLimitResult) {
      return rateLimitResult;
    }

    await dbConnect();

    // Premium "Hide Advertisements" enforcement: viewers with the perk
    // (premium-like role, unless explicitly opted out via the hideAds
    // flag) get a feed with zero injected ads and an ad-free total.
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
    const contentRating = url.searchParams.getAll("contentRating");
    const tags = url.searchParams.getAll("tag");
    // `/posts` shuffle mode. Missing or invalid seed => normal sorted view, so
    // an old client (or a hand-edited URL) can never get a half-shuffled list.
    const shuffleSeed = parseShuffleSeed(url.searchParams.get("shuffleSeed"));

    console.log("API received tag parameters:", tags);

    // Rating gate — runs before any database work so a request for content the
    // caller may not read costs nothing and fails with a clear 401.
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
      console.log("Filtering posts by tags:", tags);
    }

    // Uploader filter
    if (uploader) {
      const authorQuery = {
        username: { $regex: escapeRegex(uploader), $options: "i" },
      };
      const authors = await User.find(authorQuery).select("_id");
      const blockedAuthorIds = new Set<string>();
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
        if (
          isUploaderBlockedForViewer(privacy, {
            isOwn,
            isMod,
          })
        )
          blockedAuthorIds.add(fullAuthor._id.toString());
      }
      query.author = {
        ...(query.author || {}),
        $in: authors.map((a) => a._id),
      };
      if (blockedAuthorIds.size > 0) {
        query.author = {
          ...(query.author || {}),
          $nin: [
            ...new Set([...(query.author?.$nin || []), ...blockedAuthorIds]),
          ],
        };
      }
    }

    // Commenter filter
    if (commenter) {
      // Find user IDs matching the commenter name
      const commenterQuery = {
        username: { $regex: commenter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" },
      };
      const commenters = await User.find(commenterQuery).select("_id");
      const commenterIds = commenters.map((c) => c._id);

      // Find posts that have comments from these users
      const postsWithComments = await Comment.find({
        author: { $in: commenterIds },
      }).distinct("post");

      // Add to query (AND with other conditions)
      mergeIdConstraint(query, postsWithComments as any[]);
    }

    // Content rating filter
    // The readable set is decided once by `readableRatings()`: session/API key
    // → every rating, anonymous → safe + sketchy (public, so Google can index
    // it). Whatever other filters are combined (tag/search/uploader/liked_by),
    // unreadable posts never leak into the response.
    if (requestedRatings.length > 0) {
      query.contentRating = { $in: requestedRatings };
    } else if (!isAuthenticatedViewer) {
      query.contentRating = ratingsQueryFilter(readableRatings(access));
    }

    // Min likes filter
    if (minLikes > 0) {
      query["stats.likes"] = { $gte: minLikes };
    }

    // Date range filter
    if (dateFrom || dateTo) {
      query.createdAt = {};
      if (dateFrom) {
        query.createdAt.$gte = new Date(dateFrom);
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
        // Find posts liked by the user
        mergeIdConstraint(query, user.likes as any[]);
      } else {
        // No likes or user not found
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
        // Find posts favorited by the user
        mergeIdConstraint(query, user.favorites as any[]);
      } else {
        // No favorites or user not found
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
    let sortOptions: any = { id: -1 }; // Default to newest (by ID)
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
      .populate(
        "author",
        "username avatar role premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
      );

    // Calculate how many ads to include on this page (roughly 1 ad per 10 posts)
    const adsPerPage =
      allAds.length > 0 ? Math.min(Math.ceil(limit / 10), allAds.length) : 0;

    // Adjust limit for normal posts to make room for ads
    const normalPostsLimit = limit - adsPerPage;

    // Get normal posts (excluding ads) with adjusted limit.
    // With a shuffle seed the page comes from the deterministic in-memory
    // order (pinned first, then the seeded key) instead of the database sort;
    // offset/limit keep their meaning, so page N = page N of the shuffled
    // order and rows stay stable while the visitor pages through.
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
              "username avatar role premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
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
        author: toPublicAuthor(post.author),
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
    console.error("Error fetching posts:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

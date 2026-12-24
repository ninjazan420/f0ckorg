import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import Tag from "@/models/Tag";
import mongoose from "mongoose";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  guardRestrictedContentFor,
  resolveContentAccess,
} from "@/lib/content-access";
import { toPublicPremiumBadge } from "@/lib/public-post";

/**
 * Normalize the optional `source` field: trimmed, empty → null (cleared),
 * otherwise it must be a parseable http(s) URL with at most 500 characters.
 */
function normalizeSource(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") {
    return { ok: false, error: "Source must be a string." };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > 500) {
    return { ok: false, error: "Source must be at most 500 characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Source must be a valid http(s) URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Source must be a valid http(s) URL." };
  }
  return { ok: true, value: trimmed };
}

/**
 * INTERNAL post-detail endpoint — same payload as GET /api/posts/[id], with
 * the same content-rating gate: safe and sketchy posts are readable by anyone
 * (sketchy is public so search engines can index it), unsafe posts only for a
 * session or a valid API key (everyone else gets the standard 401). The
 * website post page (PostDetails) uses this route and already falls back
 * gracefully when the response is not ok. NOT part of the documented public
 * API: external consumers must use /api/posts/[id].
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Rate limit unauthenticated detail reads (IDOR/enumeration pressure).
    const ip = getClientIp(request);
    const throttle = rateLimitLegacy(`fetch_feed_post_detail_${ip}`, 60, 60);
    if (throttle) return throttle;

    await dbConnect();

    const rawId = (await params).id;
    const numericId = Number(rawId);
    const isObjectId = mongoose.Types.ObjectId.isValid(rawId);

    if (isNaN(numericId) && !isObjectId) {
      return NextResponse.json({ error: "Invalid ID format" }, { status: 400 });
    }

    // Find post by id (URL convention), then numericId as fallback
    let post = null;
    if (isObjectId) {
      post = await Post.findOne({ _id: rawId })
        .populate({
          path: "author",
          select:
            "username avatar bio role premium lastSeen createdAt uploads comments likes favorites tags",
        })
        .select("+hasCommentsDisabled +isPinned +isAd");
    } else if (!isNaN(numericId)) {
      post = await Post.findOne({ id: numericId })
        .populate({
          path: "author",
          select:
            "username avatar bio role premium lastSeen createdAt uploads comments likes favorites tags",
        })
        .select("+hasCommentsDisabled +isPinned +isAd");
      if (!post) {
        post = await Post.findOne({ numericId })
          .populate({
            path: "author",
            select:
              "username avatar bio role premium lastSeen createdAt uploads comments likes favorites tags",
          })
          .select("+hasCommentsDisabled +isPinned +isAd");
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Rating gate: the readable set is decided by `canReadRating()` — safe and
    // sketchy for everyone, unsafe only for a session or valid API key.
    // Callers without access get the standard 401 — never a scrubbed payload
    // and never a leak of the post's metadata.
    const access = await resolveContentAccess(request);
    const denied = guardRestrictedContentFor(access, post.contentRating);
    if (denied) return denied;

    // Enrich tag information
    const tagData = [];
    if (post.tags && post.tags.length > 0) {
      // Batch query all tags at once instead of N+1
      const tags = await Tag.find({ name: { $in: post.tags } });
      const tagMap = new Map(tags.map((t) => [t.name.toLowerCase(), t]));

      // Also check by id for backward compatibility
      const missingByName = post.tags.filter(
        (t: string) => !tagMap.has(t.toLowerCase()),
      );
      if (missingByName.length > 0) {
        const idTags = await Tag.find({ id: { $in: missingByName } });
        for (const t of idTags) {
          if (!tagMap.has(t.name.toLowerCase()))
            tagMap.set(t.name.toLowerCase(), t);
        }
      }

      for (const tagName of post.tags) {
        const tag = tagMap.get(tagName.toLowerCase());
        if (tag) {
          tagData.push({
            id: tag.id || tag._id?.toString() || tagName,
            name: tag.name,
            type: tag.type ?? null,
            count: tag.postsCount || 0,
          });
        } else {
          tagData.push({
            id: tagName,
            name: tagName,
            type: null,
            count: 0,
          });
        }
      }

      post.tags = tagData;
    }

    // Create a serializable JSON object for the response
    const serializedPost = post.toObject
      ? post.toObject()
      : JSON.parse(JSON.stringify(post));

    // Ensure tags are transferred correctly
    if (tagData && tagData.length > 0) {
      serializedPost.tags = tagData;
    }

    // Add upload date and status fields
    serializedPost.uploadDate = post.createdAt;
    serializedPost.hasCommentsDisabled = post.hasCommentsDisabled || false;
    serializedPost.isPinned = post.isPinned || false;
    serializedPost.isAd = post.isAd || false;
    // Where the image came from (null when unknown/cleared).
    serializedPost.source =
      typeof post.source === "string" && post.source.trim()
        ? post.source.trim()
        : null;
    // Animations-Flag: alte GIF-Posts (vor dem Flag) über format/URL erkennen,
    // damit sie im Frontend den animierten Pfad nehmen.
    if (typeof serializedPost.isAnimated !== "boolean") {
      const fmt = serializedPost.meta?.format;
      serializedPost.isAnimated =
        serializedPost.meta?.isAnimated === true ||
        (typeof fmt === "string" &&
          ["gif", "apng"].includes(fmt.toLowerCase())) ||
        (typeof serializedPost.imageUrl === "string" &&
          /\.gif$/i.test(serializedPost.imageUrl));
    }

    // If an author exists, populate author data with uniform aggregation
    if (post.author) {
      // Same aggregation as the public detail route for consistent stats
      const userStats = await User.aggregate([
        {
          $match: { _id: post.author._id },
        },
        {
          $lookup: {
            from: "posts",
            localField: "_id",
            foreignField: "author",
            as: "userPosts",
          },
        },
        {
          $lookup: {
            from: "comments",
            let: { userId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: { $eq: ["$author", "$$userId"] },
                  status: "approved",
                },
              },
            ],
            as: "userComments",
          },
        },
        {
          $lookup: {
            from: "tags",
            localField: "_id",
            foreignField: "creator",
            as: "userTags",
          },
        },
        {
          $project: {
            stats: {
              uploads: { $size: { $ifNull: ["$userPosts", []] } },
              comments: { $size: { $ifNull: ["$userComments", []] } },
              favorites: { $size: { $ifNull: ["$favorites", []] } },
              likes: { $size: { $ifNull: ["$likes", []] } },
              dislikes: { $size: { $ifNull: ["$dislikes", []] } },
              tags: { $size: { $ifNull: ["$userTags", []] } },
            },
          },
        },
      ]);

      const stats = userStats[0]?.stats || {
        uploads: 0,
        comments: 0,
        favorites: 0,
        likes: 0,
        dislikes: 0,
        tags: 0,
      };

      const safeAuthor =
        typeof (post.author as { toObject?: () => Record<string, unknown> })
          .toObject === "function"
          ? (post.author as { toObject: () => Record<string, unknown> }).toObject()
          : { ...(post.author as Record<string, unknown>) };
      safeAuthor.premium = toPublicPremiumBadge(
        post.author.role,
        post.author.premium,
      );
      serializedPost.author = safeAuthor;
      serializedPost.uploader = {
        name: post.author.username,
        avatar: post.author.avatar,
        bio: post.author.bio,
        premium: toPublicPremiumBadge(
          post.author.role,
          post.author.premium,
        ),
        nicknameStyle: typeof post.author.premium === "object" && post.author.premium ? post.author.premium.nicknameStyle : null,
        avatarFrame: typeof post.author.premium === "object" && post.author.premium ? post.author.premium.avatarFrame : null,
        font: typeof post.author.premium === "object" && post.author.premium ? post.author.premium.font : null,
        admin: post.author.role === "admin",
        moderator: post.author.role === "moderator",
        joinDate: post.author.createdAt,
        stats: {
          uploads: stats.uploads,
          comments: stats.comments,
          likes: stats.likes,
          favorites: stats.favorites,
          tags: stats.tags,
          // Additional fields for compatibility
          totalPosts: stats.uploads,
          totalLikes: stats.likes,
          totalViews: 0,
          level: 1,
          xp: 0,
          xpNeeded: 100,
        },
      };
    } else {
      // Dummy author data for anonymous posts
      serializedPost.author = {
        _id: "anonymous",
        username: "Anonymous",
        avatar: null,
        bio: "",
        premium: false,
        role: "member",
        createdAt: new Date(),
        stats: {
          totalPosts: 0,
          totalLikes: 0,
          totalViews: 0,
          level: 0,
          xp: 0,
          xpNeeded: 100,
        },
      };
      serializedPost.uploader = {
        name: "Anonymous",
        stats: {},
      };
    }

    // Anonymous callers get only the blurred preview for restricted media
    // (never the raw sketchy/unsafe file URL).
    if (
      !access.authenticated &&
      serializedPost.contentRating &&
      serializedPost.contentRating !== "safe"
    ) {
      const previewUrl = `/api/preview/${encodeURIComponent(
        String(serializedPost.id ?? post.id ?? rawId),
      )}`;
      serializedPost.imageUrl = previewUrl;
      serializedPost.thumbnailUrl = previewUrl;
    }

    return NextResponse.json(serializedPost);
  } catch (error) {
    console.error("Error fetching feed post:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

/**
 * Edit a post's `source` (where the image came from) from the internal feed.
 * Mirrors PATCH /api/posts/[id]: only the author or staff may change it.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 },
      );
    }

    await dbConnect();

    const rawId = (await params).id;
    const numericId = Number(rawId);
    const isObjectId = mongoose.Types.ObjectId.isValid(rawId);

    if (isNaN(numericId) && !isObjectId) {
      return NextResponse.json({ error: "Invalid ID format" }, { status: 400 });
    }

    let post = null;
    if (isObjectId) {
      post = await Post.findById(rawId);
    } else if (!isNaN(numericId)) {
      post =
        (await Post.findOne({ id: numericId })) ||
        (await Post.findOne({ numericId }));
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Author or staff (moderator/admin) only.
    const postAuthor = post.author as
      | { _id?: { toString(): string }; toString(): string }
      | null;
    const isAuthor =
      !!postAuthor &&
      (postAuthor._id
        ? postAuthor._id.toString() === session.user.id
        : postAuthor.toString() === session.user.id);
    const isStaff = ["admin", "moderator"].includes(session.user.role || "");
    if (!isAuthor && !isStaff) {
      return NextResponse.json(
        { error: "You can only edit your own uploads" },
        { status: 403 },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || !("source" in body)) {
      return NextResponse.json(
        { error: "No editable fields provided" },
        { status: 400 },
      );
    }

    const normalized = normalizeSource((body as { source: unknown }).source);
    if (!normalized.ok) {
      return NextResponse.json({ error: normalized.error }, { status: 400 });
    }

    const updated = await Post.findByIdAndUpdate(
      post._id,
      { $set: { source: normalized.value } },
      { new: true, runValidators: true },
    ).select("source");

    return NextResponse.json({
      success: true,
      source: updated?.source ?? null,
    });
  } catch (error) {
    console.error("Error updating feed post source:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

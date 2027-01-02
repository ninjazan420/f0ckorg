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
import { guardRestrictedContentFor, resolveContentAccess } from "@/lib/content-access";
import { anonymousPublicAuthor, toPublicAuthor } from "@/lib/public-post";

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

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Rate limit unauthenticated detail reads (IDOR/enumeration pressure).
    const ip = getClientIp(request);
    const throttle = rateLimitLegacy(`fetch_post_detail_${ip}`, 60, 60);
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
            "username avatar bio role createdAt premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
        })
        .select("+hasCommentsDisabled +isPinned +isAd");
    } else if (!isNaN(numericId)) {
      post = await Post.findOne({ id: numericId })
        .populate({
          path: "author",
          select:
            "username avatar bio role createdAt premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
        })
        .select("+hasCommentsDisabled +isPinned +isAd");
      if (!post) {
        post = await Post.findOne({ numericId })
          .populate({
            path: "author",
            select:
              "username avatar bio role createdAt premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
          })
          .select("+hasCommentsDisabled +isPinned +isAd");
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Rating gate: the readable set is decided by `canReadRating()` — safe and
    // sketchy for everyone, unsafe only for a session or valid API key.
    // Callers without access get a clear 401 — never an empty payload and never
    // a partially scrubbed post.
    const access = await resolveContentAccess(request);
    const denied = guardRestrictedContentFor(access, post.contentRating);
    if (denied) return denied;

    // Enrich tag information
    const tagData = [];
    if (post.tags && post.tags.length > 0) {
      console.log("Post tags before processing:", post.tags);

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
          console.log(
            "Found tag:",
            tag.name,
            "with ID:",
            tag.id,
            "and count:",
            tag.postsCount,
          );
          tagData.push({
            id: tag.id || tag._id?.toString() || tagName,
            name: tag.name,
            type: tag.type ?? null,
            count: tag.postsCount || 0,
          });
        } else {
          console.log("Tag not found in database:", tagName);
          tagData.push({
            id: tagName,
            name: tagName,
            type: null,
            count: 0,
          });
        }
      }

      console.log("Processed tag data:", tagData);
      post.tags = tagData;
    } else {
      console.log("No tags found for post:", rawId);
    }

    // Create a serializable JSON object for the response
    const serializedPost = post.toObject
      ? post.toObject()
      : JSON.parse(JSON.stringify(post));

    // Ensure tags are transferred correctly
    if (tagData && tagData.length > 0) {
      serializedPost.tags = tagData;
      console.log("Final serialized tags:", serializedPost.tags);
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
      // Use the same aggregation as other APIs for consistent stats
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

      const publicAuthor = toPublicAuthor(post.author);
      serializedPost.author = publicAuthor;
      serializedPost.uploader = {
        name: publicAuthor.username,
        avatar: publicAuthor.avatar,
        bio: post.author.bio || "",
        role: publicAuthor.role,
        isPremium: publicAuthor.isPremium,
        premium: publicAuthor.isPremium,
        nicknameStyle: publicAuthor.nicknameStyle,
        avatarFrame: publicAuthor.avatarFrame,
        font: publicAuthor.font,
        header: publicAuthor.header,
        admin: publicAuthor.role === "admin",
        moderator: publicAuthor.role === "moderator",
        member: publicAuthor.role === "member",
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
      // Add dummy author data for anonymous posts
      const anonymous = anonymousPublicAuthor();
      serializedPost.author = {
        ...anonymous,
        username: "Anonymous",
        role: "member",
      };
      serializedPost.uploader = {
        name: "Anonymous",
        avatar: null,
        bio: "",
        role: "member",
        isPremium: false,
        premium: false,
        nicknameStyle: null,
        avatarFrame: null,
        font: null,
        admin: false,
        moderator: false,
        member: true,
        joinDate: new Date(),
        stats: {},
      };
    }

    // Anonymous callers never receive the raw URL of restricted media; they
    // get the server-generated pixel-blurred preview instead (raw sketchy/
    // unsafe URLs stay out of anonymous JSON/HTML for crawlers).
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
    console.error("Error fetching post:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

/**
 * Edit a post's `source` (where the image came from).
 * Only the author or staff (moderator/admin) may change it.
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

    // Same ownership rule as the other post-mutation routes: the author may
    // edit their own upload, staff (moderator/admin) may edit any upload.
    // The author is either the raw ObjectId or a populated user document.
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

    const normalized = normalizeSource(
      (body as { source: unknown }).source,
    );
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
    console.error("Error updating post source:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

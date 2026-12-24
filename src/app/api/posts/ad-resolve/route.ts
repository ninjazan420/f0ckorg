import { getClientIp } from "@/lib/client-ip";
import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import Tag from "@/models/Tag";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { resolveAdToken } from "@/lib/ad-token";
import { guardRestrictedContentFor, resolveContentAccess } from "@/lib/content-access";
import { toPublicPremiumBadge } from "@/lib/public-post";

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimitResult = rateLimitLegacy(`ad_resolve_${ip}`, 30, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    const url = new URL(req.url);
    const token = url.searchParams.get("token");

    if (!token) {
      return NextResponse.json(
        { error: "Missing token parameter" },
        { status: 400 },
      );
    }

    const numericId = resolveAdToken(token);
    if (numericId === null) {
      return NextResponse.json(
        { error: "Invalid or expired token" },
        { status: 400 },
      );
    }

    await dbConnect();

    const post = await Post.findOne({ id: numericId, isAd: true })
      .populate({
        path: "author",
        select:
          "username avatar bio role premium lastSeen createdAt uploads comments likes favorites tags",
      })
      .select("+hasCommentsDisabled +isPinned +isAd");

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Rotating ad URLs resolve to a full post payload — same rating gate as
    // /api/posts/[id], otherwise ads would bypass the guard.
    const access = await resolveContentAccess(req);
    const denied = guardRestrictedContentFor(access, post.contentRating);
    if (denied) return denied;

    const tagData: { id: string; name: string; type: string; count: number }[] =
      [];
    if (post.tags && post.tags.length > 0) {
      const tags = await Tag.find({ name: { $in: post.tags } });
      const tagMap = new Map(tags.map((t) => [t.name.toLowerCase(), t]));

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
            type: null as any,
            count: 0,
          });
        }
      }
    }

    const serializedPost = post.toObject
      ? post.toObject()
      : JSON.parse(JSON.stringify(post));

    serializedPost.tags = tagData;
    serializedPost.uploadDate = post.createdAt;
    serializedPost.hasCommentsDisabled = post.hasCommentsDisabled || false;
    serializedPost.isPinned = post.isPinned || false;
    serializedPost.isAd = post.isAd || false;

    if (post.author) {
      const userStats = await User.aggregate([
        { $match: { _id: post.author._id } },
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

      const safeAdAuthor =
        typeof (post.author as { toObject?: () => Record<string, unknown> })
          .toObject === "function"
          ? (post.author as { toObject: () => Record<string, unknown> }).toObject()
          : { ...(post.author as Record<string, unknown>) };
      safeAdAuthor.premium = toPublicPremiumBadge(
        post.author.role,
        post.author.premium,
      );
      serializedPost.author = safeAdAuthor;
      serializedPost.uploader = {
        name: post.author.username,
        avatar: post.author.avatar,
        bio: post.author.bio,
        premium: toPublicPremiumBadge(
          post.author.role,
          post.author.premium,
        ),
        admin: post.author.role === "admin",
        moderator: post.author.role === "moderator",
        joinDate: post.author.createdAt,
        stats: {
          uploads: stats.uploads,
          comments: stats.comments,
          likes: stats.likes,
          favorites: stats.favorites,
          tags: stats.tags,
          totalPosts: stats.uploads,
          totalLikes: stats.likes,
          totalViews: 0,
          level: 1,
          xp: 0,
          xpNeeded: 100,
        },
      };
    } else {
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
          level: 1,
          xp: 0,
          xpNeeded: 100,
        },
      };
      serializedPost.uploader = {
        name: "Anonymous",
        stats: {},
      };
    }

    return NextResponse.json(serializedPost);
  } catch (error) {
    console.error("Error resolving ad:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

import { withAuth, createErrorResponse } from "@/lib/api-utils";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Tag from "@/models/Tag";
import TagCategory from "@/models/TagCategory";
import { checkTagFavoriteLimit } from "@/lib/tag-limit";
import { isPremiumUser } from "@/lib/premium-access";
import { clampTagFollowersCount } from "@/lib/tag-follow";
import { NextResponse } from "next/server";
import mongoose from "mongoose";

async function resolveTag(input: string) {
  if (mongoose.Types.ObjectId.isValid(input)) {
    const byId = await Tag.findById(input);
    if (byId) return byId;
  }
  const normalized = input.toLowerCase().trim().replace(/\s+/g, "_");
  return Tag.findOne({ name: normalized });
}

function limitInfo(allowed: boolean, currentCount: number, limit: number) {
  return {
    currentCount,
    limit,
    isUnlimited: limit === -1,
    allowed,
  };
}

/**
 * GET /api/user/tags — list own tag favorites + categories + limit state.
 */
export async function GET(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    await dbConnect();
    const user = await User.findById(session.user.id)
      .select("tags")
      .populate("tags", "name type postsCount followersCount")
      .lean();
    const categories = await TagCategory.find({ owner: session.user.id })
      .populate("tagIds", "name type")
      .sort({ createdAt: 1 })
      .lean();
    const premium = await isPremiumUser(session.user.id);
    const favorites = (user?.tags ?? []).map((t: any) => ({
      id: t._id?.toString?.() ?? String(t),
      name: t.name ?? String(t),
      type: t.type ?? null,
      postsCount: t.postsCount ?? 0,
      followersCount: clampTagFollowersCount(t.followersCount ?? 0),
    }));
    return NextResponse.json({
      favorites,
      total: favorites.length,
      categories: categories.map((c: any) => ({
        id: c._id?.toString(),
        name: c.name,
        color: c.color ?? null,
        tags: (c.tagIds ?? []).map((t: any) => ({
          id: t._id?.toString?.() ?? String(t),
          name: t.name ?? String(t),
        })),
        tagCount: c.tagIds?.length ?? 0,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      })),
      limit: {
        currentCount: favorites.length,
        limit: premium ? -1 : (await checkTagFavoriteLimit(session.user.id)).limit,
        isUnlimited: premium,
      },
    });
  });
  return handler(req);
}

/**
 * POST /api/user/tags { tag: "<name|id>" } — add a tag favorite.
 * Free tier capped (checkTagFavoriteLimit), premium unlimited.
 */
export async function POST(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    const body = await req.json().catch(() => null);
    const input = typeof body?.tag === "string" ? body.tag.trim() : "";
    if (!input) {
      return createErrorResponse("Tag is required");
    }

    await dbConnect();
    const tag = await resolveTag(input);
    if (!tag) {
      return createErrorResponse("Tag not found", 404);
    }

    const user = await User.findById(session.user.id).select("tags");
    if (!user) {
      return createErrorResponse("User not found", 404);
    }
    const already = (user.tags ?? []).some(
      (t: mongoose.Types.ObjectId) => t.toString() === tag._id.toString(),
    );
    if (already) {
      const info = await checkTagFavoriteLimit(session.user.id);
      return NextResponse.json({
        message: "Tag already in favorites",
        favorite: {
          id: tag._id.toString(),
          name: tag.name,
          followersCount: clampTagFollowersCount(tag.followersCount ?? 0),
        },
        limit: limitInfo(true, info.currentCount, info.limit),
      });
    }

    const check = await checkTagFavoriteLimit(session.user.id);
    if (!check.allowed) {
      return NextResponse.json(
        {
          error: check.reason,
          currentCount: check.currentCount,
          limit: check.limit,
        },
        { status: 403 },
      );
    }

    user.tags.push(tag._id);
    await user.save();
    // Denormalized counter: exactly one increment per newly added favorite.
    const updated = await Tag.findByIdAndUpdate(
      tag._id,
      { $inc: { followersCount: 1 } },
      { new: true },
    )
      .select("followersCount")
      .lean();

    return NextResponse.json({
      message: "Tag added to favorites",
      favorite: {
        id: tag._id.toString(),
        name: tag.name,
        followersCount: clampTagFollowersCount(updated?.followersCount ?? 0),
      },
      limit: limitInfo(true, check.currentCount + 1, check.limit),
    });
  });
  return handler(req);
}

/**
 * DELETE /api/user/tags { tag: "<name|id>" } — remove a tag favorite.
 */
export async function DELETE(req: Request) {
  const handler = withAuth(async (session: { user: { id: string } }) => {
    const body = await req.json().catch(() => null);
    const input = typeof body?.tag === "string" ? body.tag.trim() : "";
    if (!input) {
      return createErrorResponse("Tag is required");
    }

    await dbConnect();
    const tag = await resolveTag(input);
    if (!tag) {
      return createErrorResponse("Tag not found", 404);
    }

    const pullResult = await User.updateOne(
      { _id: session.user.id },
      { $pull: { tags: tag._id } },
    );
    // Keep categories consistent: drop the tag from all own categories.
    await TagCategory.updateMany(
      { owner: session.user.id },
      { $pull: { tagIds: tag._id } },
    );
    // Decrement only when the pull actually removed the favorite, and never
    // below zero (legacy docs may predate the counter).
    let followersCount = clampTagFollowersCount(tag.followersCount ?? 0);
    if (pullResult.modifiedCount > 0) {
      const updated = await Tag.findOneAndUpdate(
        { _id: tag._id, followersCount: { $gt: 0 } },
        { $inc: { followersCount: -1 } },
        { new: true },
      )
        .select("followersCount")
        .lean();
      followersCount = clampTagFollowersCount(
        updated?.followersCount ?? Math.max(0, followersCount - 1),
      );
    }

    const info = await checkTagFavoriteLimit(session.user.id);
    return NextResponse.json({
      message: "Tag removed from favorites",
      favorite: { id: tag._id.toString(), name: tag.name, followersCount },
      limit: limitInfo(true, info.currentCount, info.limit),
    });
  });
  return handler(req);
}

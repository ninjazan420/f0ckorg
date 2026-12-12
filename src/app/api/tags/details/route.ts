import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import { healTagFollowersCount } from "@/lib/tag-counts";
import { startOfLocalDay, startOfLocalWeek } from "@/lib/tags-stats";
import { normalizeTagName } from "@/lib/tag-relations";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
} from "@/lib/content-access";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const name = searchParams.get("name");

    if (!name) {
      return NextResponse.json(
        { error: "Tag name is required" },
        { status: 400 },
      );
    }

    await dbConnect();

    const normalizedName = normalizeTagName(name);
    if (!normalizedName) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }

    // Canonical first (name / slug), then alias resolution. Aliases always
    // answer with the canonical tag, never with a second tag document.
    let tag = await Tag.findOne({
      $or: [{ name: normalizedName }, { id: normalizedName }],
    });
    if (!tag) {
      tag = await Tag.findOne({ aliases: normalizedName });
    }

    if (!tag) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }

    // Post filter: only ratings the caller may read (`readableRatings()` —
    // session/API key → all, anonymous → safe + sketchy), so the counters below
    // use the same filter as /tag/[name] and /api/posts and can never count
    // content the viewer cannot open.
    const access = await resolveContentAccess(request);
    const tagNames = [
      ...new Set([tag.name, tag.id, ...(tag.aliases ?? [])].filter(Boolean)),
    ];
    const publicFilter = {
      contentRating: ratingsQueryFilter(readableRatings(access)),
      tags: { $in: tagNames },
    };
    const now = new Date();

    const [followersCount, newPostsToday, newPostsThisWeek, postsCount] =
      await Promise.all([
        // Self-heal legacy zero counters so "Following" never sits next to a
        // wrong "0 followers".
        healTagFollowersCount(tag._id),
        // Counted live from the Post collection. The stored
        // Tag.newPostsToday / newPostsThisWeek only move when the maintenance
        // cron runs, which made a tag that got posts today still show 0.
        Post.countDocuments({
          ...publicFilter,
          createdAt: { $gte: startOfLocalDay(now) },
        }),
        Post.countDocuments({
          ...publicFilter,
          createdAt: { $gte: startOfLocalWeek(now) },
        }),
        // Same count /tag/[name] renders server-side, so the number does not
        // jump when the client-side refresh lands.
        Post.countDocuments(publicFilter),
      ]);

    // `description` is the curated tag wiki text; always a string, never null.
    return NextResponse.json({
      tag: {
        id: tag._id.toString(),
        name: tag.name,
        type: tag.type ?? null,
        description: typeof tag.description === "string" ? tag.description : "",
        postsCount,
        followersCount,
        newPostsToday,
        newPostsThisWeek,
        createdAt: tag.createdAt,
      },
    });
  } catch (error) {
    console.error("Error fetching tag details:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

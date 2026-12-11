import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import SiteSettings from "@/models/SiteSettings";
import Post from "@/models/Post";
import { guardRestrictedContentFor, resolveContentAccess } from "@/lib/content-access";

export async function GET(request: Request) {
  try {
    await dbConnect();

    const settings = await (SiteSettings as any).getInstance();

    if (!settings.featuredPostId) {
      return NextResponse.json({ featured: null });
    }

    const post = await Post.findOne({ id: settings.featuredPostId }).populate(
      "author",
      "username avatar",
    );

    if (!post) {
      // Falls der Featured Post nicht mehr existiert
      settings.featuredPostId = null;
      await settings.save();
      return NextResponse.json({ featured: null });
    }

    // The featured slot is public on the homepage — an "unsafe" post must not
    // be surfaced there to anonymous visitors ("safe"/"sketchy" are public).
    const access = await resolveContentAccess(request);
    const denied = guardRestrictedContentFor(access, post.contentRating);
    if (denied) {
      // Anonymous visitors simply get no featured post instead of a 401:
      // the homepage keeps rendering, it just shows no hero.
      return NextResponse.json({ featured: null });
    }

    return NextResponse.json({
      featured: {
        id: post.id,
        _id: post._id,
        title: post.title,
        description: post.description,
        imageUrl: post.imageUrl,
        thumbnailUrl: post.thumbnailUrl,
        author: post.author,
        createdAt: post.createdAt,
        meta: post.meta,
        stats: post.stats,
        tags: post.tags,
      },
    });
  } catch (error) {
    console.error("Error fetching featured post:", error);
    return NextResponse.json(
      { error: "Error fetching featured post" },
      { status: 500 },
    );
  }
}

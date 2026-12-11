import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Blog from "@/models/Blog";
import { NotificationService } from "@/lib/services/notificationService";

export async function GET(request: Request) {
  try {
    await dbConnect();
    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get("page") || "1", 10);
    const limit = parseInt(searchParams.get("limit") || "20", 10);
    const tag = searchParams.get("tag");
    const all = searchParams.get("all") === "true";
    // Drafts are staff-only: ?all=true from a non-staff caller must not
    // expose unpublished posts.
    let includeDrafts = false;
    if (all) {
      const session = await getServerSession(authOptions);
      includeDrafts = ["admin", "moderator"].includes(session?.user?.role || "");
    }

    const query: Record<string, unknown> = {};
    if (!includeDrafts) {
      query.published = true;
    }
    if (tag) {
      query.tags = { $in: [tag.toLowerCase()] };
    }

    const skip = (page - 1) * limit;
    const [posts, total] = await Promise.all([
      Blog.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("author", "username avatar")
        .lean(),
      Blog.countDocuments(query),
    ]);

    return NextResponse.json({
      posts,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("Blog list error:", error);
    return NextResponse.json(
      { error: "Failed to fetch blog posts" },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!["admin", "moderator"].includes(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await dbConnect();
    const body = await request.json();
    const { title, content, tags, published, featuredImage } = body;

    if (!title || !content) {
      return NextResponse.json(
        { error: "Title and content are required" },
        { status: 400 },
      );
    }

    if (title.length > 300) {
      return NextResponse.json(
        { error: "Title too long (max 300 characters)" },
        { status: 400 },
      );
    }

    if (content.length > 50000) {
      return NextResponse.json(
        { error: "Content too long (max 50000 characters)" },
        { status: 400 },
      );
    }

    const processedTags = Array.isArray(tags)
      ? tags
          .map((t: string) => String(t).toLowerCase().trim())
          .filter((t: string) => t.length > 0 && t.length <= 50)
          .slice(0, 10)
      : [];

    const post = await Blog.create({
      title: title.trim(),
      content,
      author: session.user.id,
      tags: processedTags,
      published: Boolean(published),
      featuredImage: featuredImage || null,
    });

    const populated = await post.populate("author", "username avatar");

    // Fire-and-forget: subscribers must never delay or fail the publish.
    if (post.published) {
      void NotificationService.notifyBlogSubscribers(populated);
    }

    return NextResponse.json({ post: populated }, { status: 201 });
  } catch (error) {
    console.error("Blog create error:", error);
    return NextResponse.json(
      { error: "Failed to create blog post" },
      { status: 500 },
    );
  }
}

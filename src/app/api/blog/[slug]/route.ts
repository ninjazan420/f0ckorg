import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions, requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Blog from "@/models/Blog";
import { NotificationService } from "@/lib/services/notificationService";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    await dbConnect();
    const { slug } = await params;
    const session = await getServerSession(authOptions);
    const isAdmin =
      session?.user && ["admin", "moderator"].includes(session.user.role);

    const query: Record<string, unknown> = { slug };
    if (!isAdmin) {
      query.published = true;
    }

    const post = await Blog.findOne(query)
      .populate("author", "username avatar")
      .lean();

    if (!post) {
      return NextResponse.json(
        { error: "Blog post not found" },
        { status: 404 },
      );
    }

    return NextResponse.json({ post });
  } catch (error) {
    console.error("Blog get error:", error);
    return NextResponse.json(
      { error: "Failed to fetch blog post" },
      { status: 500 },
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const session = { user: { id: auth.user.id, role: auth.user.role } };

    await dbConnect();
    const { slug } = await params;
    const body = await request.json();
    const { title, content, tags, published, featuredImage } = body;

    const post = await Blog.findOne({ slug });
    if (!post) {
      return NextResponse.json(
        { error: "Blog post not found" },
        { status: 404 },
      );
    }

    if (title !== undefined) {
      if (!title || title.length > 300) {
        return NextResponse.json(
          { error: "Invalid title (1-300 characters)" },
          { status: 400 },
        );
      }
      post.title = title.trim();
    }

    if (content !== undefined) {
      if (!content || content.length > 50000) {
        return NextResponse.json(
          { error: "Invalid content (1-50000 characters)" },
          { status: 400 },
        );
      }
      post.content = content;
    }

    if (tags !== undefined) {
      post.tags = Array.isArray(tags)
        ? tags
            .map((t: string) => String(t).toLowerCase().trim())
            .filter((t: string) => t.length > 0 && t.length <= 50)
            .slice(0, 10)
        : [];
    }

    // Captured before the update so the notification only fires on the
    // unpublished -> published transition.
    const wasPublished = Boolean(post.published);

    if (published !== undefined) {
      post.published = Boolean(published);
    }

    if (featuredImage !== undefined) {
      post.featuredImage = featuredImage || null;
    }

    await post.save();
    const populated = await post.populate("author", "username avatar");

    if (!wasPublished && populated.published) {
      void NotificationService.notifyBlogSubscribers(populated);
    }

    return NextResponse.json({ post: populated });
  } catch (error) {
    console.error("Blog update error:", error);
    return NextResponse.json(
      { error: "Failed to update blog post" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const session = { user: { id: auth.user.id, role: auth.user.role } };

    await dbConnect();
    const { slug } = await params;
    const post = await Blog.findOneAndDelete({ slug });

    if (!post) {
      return NextResponse.json(
        { error: "Blog post not found" },
        { status: 404 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Blog delete error:", error);
    return NextResponse.json(
      { error: "Failed to delete blog post" },
      { status: 500 },
    );
  }
}

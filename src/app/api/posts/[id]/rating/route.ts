import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import ModLog from "@/models/ModLog";
import mongoose from "mongoose";
import { revalidatePath } from "next/cache";

const VALID_RATINGS = ["safe", "sketchy", "unsafe"] as const;

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);

    // Only moderators and admins may change the content rating.
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!["moderator", "admin"].includes(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const postId = (await params).id;
    const { contentRating, reason } = await request.json();

    if (!VALID_RATINGS.includes(contentRating)) {
      return NextResponse.json(
        { error: "Invalid content rating. Use safe, sketchy, or unsafe." },
        { status: 400 },
      );
    }

    await dbConnect();

    let post = null;
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post =
          (await Post.findOne({ id: numericId })) ||
          (await Post.findOne({ numericId }));
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const previousRating = post.contentRating || "safe";
    post.contentRating = contentRating;
    await post.save();

    // Audit trail in the ModLog.
    await ModLog.create({
      moderator: session.user.id,
      action: "rating_change",
      targetType: "post",
      targetId: post._id,
      reason:
        typeof reason === "string" && reason.trim()
          ? reason.trim().slice(0, 500)
          : `Rating changed from ${previousRating} to ${contentRating}`,
      metadata: {
        previousState: { contentRating: previousRating },
        newState: { contentRating },
        autoTriggered: false,
      },
    });

    // Unsafe posts are excluded from sitemaps/listings — revalidate them.
    revalidatePath("/sitemap_uploads.xml");
    revalidatePath(`/post/${post.id ?? post._id.toString()}`);
    revalidatePath("/posts");

    return NextResponse.json({
      success: true,
      contentRating: post.contentRating,
    });
  } catch (error) {
    console.error("Error updating content rating:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

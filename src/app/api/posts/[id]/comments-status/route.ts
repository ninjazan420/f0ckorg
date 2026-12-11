import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import ModLog from "@/models/ModLog";
import mongoose from "mongoose";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);

    // Only moderators and admins are allowed to disable comments
    if (!session?.user || !["moderator", "admin"].includes(session.user.role)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const postId = (await params).id;
    const { disabled, reason } = await request.json();

    await dbConnect();

    // Try to find the post with different ID types
    let post;

    // Try as MongoDB ObjectId first
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }

    // If not found, try as numeric ID
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId });
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Update comment status
    post.hasCommentsDisabled = disabled;
    await post.save();

    // Create a ModLog entry
    await ModLog.create({
      moderator: session.user.id,
      action: disabled ? "disableComments" : "enableComments",
      targetType: "post",
      targetId: post._id,
      reason:
        reason ||
        `Moderator ${disabled ? "disabled" : "enabled"} comments on post`,
    });

    return NextResponse.json({
      success: true,
      commentsDisabled: post.hasCommentsDisabled,
    });
  } catch (error) {
    console.error("Error updating comment status:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

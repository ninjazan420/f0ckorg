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

    // Nur Moderatoren und Admins dürfen Posts anpinnen
    if (!session?.user || !["moderator", "admin"].includes(session.user.role)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const postId = (await params).id;
    const { pinned, reason } = await request.json();

    await dbConnect();

    // Resolve the target FIRST. Unpinning every post before we know the target
    // exists meant a bad id silently cleared the current pinned post.
    let post = null;

    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }

    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId });
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Only now drop any other pin, then apply the requested state.
    if (pinned) {
      await Post.updateMany(
        { isPinned: true, _id: { $ne: post._id } },
        { $set: { isPinned: false } },
      );
    }

    post = await Post.findByIdAndUpdate(
      post._id,
      { $set: { isPinned: pinned } },
      { new: true },
    );

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Erstelle einen ModLog-Eintrag
    await ModLog.create({
      moderator: session.user.id,
      action: pinned ? "pin" : "unpin",
      targetType: "post",
      targetId: post._id,
      reason: reason || `Moderator ${pinned ? "pinned" : "unpinned"} post`,
    });

    return NextResponse.json({
      success: true,
      isPinned: post.isPinned,
    });
  } catch (error) {
    console.error("Error updating pin status:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import SiteSettings from "@/models/SiteSettings";
import Post from "@/models/Post";
import ModLog from "@/models/ModLog";
import mongoose from "mongoose";

export async function POST(req: Request) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    await dbConnect();

    const { postId } = await req.json();

    if (!postId) {
      return NextResponse.json(
        { error: "Post ID is required" },
        { status: 400 },
      );
    }

    let post;
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }

    if (!post) {
      post = await Post.findOne({ id: parseInt(postId, 10) });
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const settings = await (SiteSettings as any).getInstance();
    settings.featuredPostId =
      typeof post.id === "number" ? post.id : parseInt(post.id as string, 10);
    await settings.save();

    await ModLog.create({
      moderator: auth.user.id,
      action: "feature",
      targetType: "post",
      targetId: post._id,
      reason: "Post featured on homepage",
    });

    return NextResponse.json({ success: true, featured: { id: post.id } });
  } catch (error) {
    console.error("Error featuring post:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    await dbConnect();

    const settings = await (SiteSettings as any).getInstance();
    const featuredPostId = settings.featuredPostId;

    if (!featuredPostId) {
      return NextResponse.json(
        { error: "No featured post to unfeature" },
        { status: 400 },
      );
    }

    const post = await Post.findOne({ id: featuredPostId });

    settings.featuredPostId = null;
    await settings.save();

    if (post) {
      await ModLog.create({
        moderator: auth.user.id,
        action: "unfeature",
        targetType: "post",
        targetId: post._id,
        reason: "Post removed from homepage",
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error unfeaturing post:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

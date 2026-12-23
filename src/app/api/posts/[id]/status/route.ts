import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import mongoose from "mongoose";
import { resolvePostRouteId } from "@/lib/ad-token";
import { rateLimitLegacy } from "@/lib/rateLimit";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttle = rateLimitLegacy(
      `fetch_post_status_${
        getClientIp(request)
      }`,
      120,
      60,
    );
    if (throttle) return throttle;

    await dbConnect();
    const resolvedParams = await params;
    // Rotierende AD-URLs (ad-<token>) auf die kanonische Post-ID auflösen,
    // damit Kommentar-Status, Banner und Mod-Tools auf AD-Seiten stimmen.
    const postId = resolvePostRouteId(resolvedParams.id);

    if (postId === null) {
      return NextResponse.json(
        { error: "Invalid or expired ad link" },
        { status: 400 },
      );
    }

    let post;

    // Try to find by MongoDB ObjectId first
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId).select(
        "hasCommentsDisabled isPinned isAd contentRating",
      );
    }

    // If not found, try as numeric ID
    if (!post) {
      post = await Post.findOne({ id: parseInt(postId, 10) }).select(
        "hasCommentsDisabled isPinned isAd contentRating",
      );
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Add debugging log to see what we're returning
    console.log("Post status API returning:", {
      id: post._id,
      commentsDisabled: post.hasCommentsDisabled || false,
      isPinned: post.isPinned || false,
      isAd: post.isAd || false,
      contentRating: post.contentRating || "safe",
    });

    return NextResponse.json({
      id: post._id,
      commentsDisabled: post.hasCommentsDisabled || false,
      isPinned: post.isPinned || false,
      isAd: post.isAd || false,
      contentRating: post.contentRating || "safe",
    });
  } catch (error) {
    console.error("Error fetching post status:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import mongoose from "mongoose";
import { guardRestrictedContentFor, resolveContentAccess } from "@/lib/content-access";
import { rateLimitLegacy } from "@/lib/rateLimit";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttle = rateLimitLegacy(
      `fetch_thumbnail_${
        request.headers.get("x-forwarded-for") || "anonymous"
      }`,
      120,
      60,
    );
    if (throttle) return throttle;

    await dbConnect();
    const { id } = await params;

    let post;
    if (mongoose.Types.ObjectId.isValid(id)) {
      post = await Post.findById(id).select("thumbnailUrl contentRating");
    } else {
      const numericId = Number(id);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId }).select(
          "thumbnailUrl contentRating",
        );
      }
    }

    // Thumbnails are content: restricted posts stay behind the auth gate so a
    // thumbnail redirect cannot be used to probe restricted media.
    const access = await resolveContentAccess(request);
    const denied = guardRestrictedContentFor(
      access,
      (post as { contentRating?: string } | null)?.contentRating,
    );
    if (denied) return denied;

    if (!post || !post.thumbnailUrl) {
      return NextResponse.redirect(
        new URL("/images/placeholder.jpg", request.url),
      );
    }

    return NextResponse.redirect(new URL(post.thumbnailUrl, request.url));
  } catch (error) {
    console.error("Error redirecting to thumbnail:", error);
    return NextResponse.redirect(
      new URL("/images/placeholder.jpg", request.url),
    );
  }
}

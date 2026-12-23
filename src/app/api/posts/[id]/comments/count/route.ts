import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import mongoose from "mongoose";
import { rateLimitLegacy } from "@/lib/rateLimit";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttle = rateLimitLegacy(
      `fetch_comment_count_${
        getClientIp(request)
      }`,
      120,
      60,
    );
    if (throttle) return throttle;

    await dbConnect();

    const { id } = await params;
    const numericId = parseInt(id, 10);

    // Finde den Post über ID oder numerische ID
    const postIds: string[] = [];
    const results = await mongoose.connection
      .collection("posts")
      .find({
        $or: [
          { id: id },
          { numericId: numericId },
          ...(mongoose.Types.ObjectId.isValid(id)
            ? [{ _id: new mongoose.Types.ObjectId(id) }]
            : []),
        ],
      })
      .toArray();

    for (const post of results) {
      postIds.push(String(post._id));
    }

    if (!postIds || postIds.length === 0) {
      return NextResponse.json({ count: 0 });
    }

    // Zähle die Kommentare für diesen Post (nur genehmigte)
    const count = await Comment.countDocuments({
      post: { $in: postIds },
      status: "approved",
    });

    return NextResponse.json({ count });
  } catch (error) {
    console.error("Error counting comments:", error);
    return NextResponse.json({ count: 0 });
  }
}


import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import { rateLimitLegacy } from "@/lib/rateLimit";
import mongoose from "mongoose";

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { targetId, targetType, reason } = await req.json();

    if (!targetId || !targetType || !reason) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }

    // Validate targetId format
    if (!mongoose.Types.ObjectId.isValid(targetId)) {
      return NextResponse.json(
        { error: "Invalid target ID format" },
        { status: 400 },
      );
    }

    if (!["post", "comment"].includes(targetType)) {
      return NextResponse.json(
        { error: "Invalid target type" },
        { status: 400 },
      );
    }

    const forwardedFor = req.headers.get("x-forwarded-for");
    const ip = forwardedFor ? forwardedFor.split(",")[0].trim() : "anonymous";
    const rateLimitResult = rateLimitLegacy(
      `report_${session.user.id}_${ip}`,
      10,
      60 * 60,
    ); // 10 reports per hour
    if (rateLimitResult) return rateLimitResult;

    await dbConnect();

    const reportData = {
      user: session.user.id,
      reason,
      createdAt: new Date(),
    };

    if (targetType === "post") {
      const updateResult = await Post.updateOne(
        { _id: targetId, "reports.user": { $ne: session.user.id } },
        { $push: { reports: reportData } },
      );
      if (updateResult.matchedCount === 0) {
        const postExists = await Post.exists({ _id: targetId });
        if (!postExists)
          return NextResponse.json(
            { error: "Post not found" },
            { status: 404 },
          );
        return NextResponse.json(
          { error: "You have already reported this post" },
          { status: 400 },
        );
      }
    } else {
      const updateResult = await Comment.updateOne(
        { _id: targetId, "reports.user": { $ne: session.user.id } },
        { $push: { reports: reportData } },
      );
      if (updateResult.matchedCount === 0) {
        const commentExists = await Comment.exists({ _id: targetId });
        if (!commentExists)
          return NextResponse.json(
            { error: "Comment not found" },
            { status: 404 },
          );
        return NextResponse.json(
          { error: "You have already reported this comment" },
          { status: 400 },
        );
      }
    }

    return NextResponse.json({ message: "Report submitted successfully" });
  } catch (error) {
    console.error("Report error:", error);
    return NextResponse.json(
      { error: "Failed to submit report" },
      { status: 500 },
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (
      !session?.user?.role ||
      !["moderator", "admin"].includes(session.user.role)
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("limit") || "20", 10)),
    );
    const skip = (page - 1) * limit;

    await dbConnect();

    const [reportedPosts, total] = await Promise.all([
      Post.find({
        "reports.0": { $exists: true },
      })
        .sort({ "reports.0.createdAt": -1 })
        .skip(skip)
        .limit(limit)
        .populate("author", "username avatar role")
        .populate("reports.user", "username name avatar")
        .lean(),
      Post.countDocuments({ "reports.0": { $exists: true } }),
    ]);

    return NextResponse.json({
      posts: reportedPosts.map((post) => ({
        id: post.id || post._id.toString(),
        mongoId: post._id.toString(),
        title: post.title,
        thumbnailUrl: post.thumbnailUrl,
        imageUrl: post.imageUrl,
        author: post.author,
        contentRating: post.contentRating,
        reports: post.reports,
        createdAt: post.createdAt,
        meta: post.meta,
      })),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        hasMore: skip + reportedPosts.length < total,
      },
    });
  } catch (error) {
    console.error("Error fetching reported posts:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

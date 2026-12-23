import { getClientIp } from "@/lib/client-ip";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { Types } from "mongoose";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(request);
    const rateLimitKey = `export_${session.user.id}_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 1, 3600);
    if (rateLimitResult) {
      return NextResponse.json(
        { error: "Rate limited. You can export once per hour." },
        { status: 429 },
      );
    }

    await dbConnect();

    const userId = new Types.ObjectId(session.user.id);

    const [user, uploads, comments] = await Promise.all([
      User.findById(session.user.id)
        .select("-password -resetPasswordToken -resetPasswordExpires")
        .lean(),
      Post.find({ author: userId })
        .select("title description tags contentRating stats createdAt")
        .sort({ createdAt: -1 })
        .lean(),
      Comment.find({ author: userId, status: "approved" })
        .select("content createdAt post")
        .populate("post", "title numericId")
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const exportData = {
      exportedAt: new Date().toISOString(),
      profile: {
        username: user.username,
        email: user.email,
        name: user.name,
        bio: user.bio,
        createdAt: user.createdAt,
        role: user.role,
      },
      uploads: uploads.map((p: any) => ({
        title: p.title,
        description: p.description,
        tags: p.tags,
        contentRating: p.contentRating,
        views: p.stats?.views || 0,
        likes: p.stats?.likes || 0,
        comments: p.stats?.comments || 0,
        favorites: p.stats?.favorites || 0,
        createdAt: p.createdAt,
      })),
      comments: comments.map((c: any) => ({
        content: c.content,
        postTitle: c.post?.title || "Unknown",
        postId: c.post?.numericId || null,
        createdAt: c.createdAt,
      })),
      favorites: (user.favorites || []).length,
      likes: (user.likes || []).length,
      dislikes: (user.dislikes || []).length,
    };

    return new NextResponse(JSON.stringify(exportData, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="f0ck_data_export_${user.username}_${Date.now()}.json"`,
      },
    });
  } catch (error) {
    console.error("Error exporting user data:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Tag from "@/models/Tag";

// Cache statistics for 5 minutes
export const revalidate = 300;

export async function GET() {
  try {
    await dbConnect();

    const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Parallelize all count operations
    const [activeUsers, newPosts, newComments, newTags, totalTags, totalPosts, totalUsers] =
      await Promise.all([
        User.countDocuments({ lastSeen: { $gte: last24h } }),
        Post.countDocuments({ createdAt: { $gte: last24h } }),
        Comment.countDocuments({ createdAt: { $gte: last24h } }),
        Tag.countDocuments({ newPostsToday: { $gt: 0 } }),
        Tag.countDocuments(),
        Post.countDocuments(),
        User.countDocuments(),
      ]);

    return NextResponse.json({
      activeUsers,
      newPosts,
      newComments,
      newTags,
      totalTags,
      totalPosts,
      totalUsers,
    });
  } catch (error) {
    console.error("Error fetching stats:", error);
    return NextResponse.json({ error: "An error occurred" }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Tag from "@/models/Tag";

export const revalidate = 60;

export async function GET() {
  try {
    await dbConnect();

    const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      activeUsers,
      newPosts,
      newComments,
      totalPosts,
      totalComments,
      totalUsers,
      totalTags,
    ] = await Promise.all([
      User.countDocuments({ lastSeen: { $gte: last24h } }),
      Post.countDocuments({ createdAt: { $gte: last24h } }),
      Comment.countDocuments({ createdAt: { $gte: last24h } }),
      Post.countDocuments(),
      Comment.countDocuments(),
      User.countDocuments(),
      Tag.countDocuments(),
    ]);

    // Public listing: recent posts are a title/tag sample, so restricted
    // ratings (sketchy/unsafe) must never appear here — this endpoint is
    // cached and served to anonymous visitors.
    const recentPosts = await Post.find({ contentRating: "safe" })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean()
      .select("title slug createdAt tags")
      .exec();

    const recentTags = await Tag.find({})
      .sort({ count: -1 })
      .limit(10)
      .lean()
      .select("name count")
      .exec();

    return NextResponse.json({
      activeUsers,
      newPosts,
      newComments,
      totalPosts,
      totalComments,
      totalUsers,
      totalTags,
      recentPosts: recentPosts.map((post) => ({
        ...post,
        _id: post._id.toString(),
      })),
      recentTags,
    });
  } catch (error) {
    console.error("Error fetching API status:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 }
    );
  }
}
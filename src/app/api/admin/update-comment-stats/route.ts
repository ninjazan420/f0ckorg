import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { CommentStatsService } from "@/lib/services/commentStatsService";

/**
 * API route to update all comment statistics
 * This route can only be called by administrators
 */
export async function POST() {
  try {
    const session = await getServerSession(authOptions);

    // Only administrators are allowed to call this route
    if (!session?.user?.role || session.user.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await dbConnect();

    // Start updating all comment statistics
    await CommentStatsService.updateAllCommentStats();

    return NextResponse.json({
      success: true,
      message: "Comment statistics update started",
    });
  } catch (error) {
    console.error("Error updating comment statistics:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

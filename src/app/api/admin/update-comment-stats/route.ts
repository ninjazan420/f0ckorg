import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { CommentStatsService } from "@/lib/services/commentStatsService";

/**
 * API route to update all comment statistics
 * This route can only be called by administrators
 */
export async function POST() {
  try {
    const auth = await requireStaff(["admin"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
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

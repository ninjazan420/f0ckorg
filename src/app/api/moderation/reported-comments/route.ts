import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import { summarizeReportSla } from "@/lib/report-sla";

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (
      !session?.user?.role ||
      !["moderator", "admin"].includes(session.user.role)
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await dbConnect();

    // Find comments with at least one report
    const reportedComments = await Comment.find({
      "reports.0": { $exists: true }, // At least one report present
      status: "approved", // Only approved comments
    })
      .sort({ "reports.0.createdAt": -1 }) // Newest reports first
      .populate("author", "username name avatar")
      // The parent post carries the upload spam score computed at upload time.
      .populate("post", "title id numericId meta.spamScore meta.spamReasons")
      .populate("reports.user", "username name");

    const now = Date.now();

    return NextResponse.json({
      comments: reportedComments.map((comment) => {
        const reports = comment.reports ?? [];
        const postMeta = (comment.post as any)?.meta;
        return {
          ...comment.toObject(),
          id: comment._id.toString(),
          // Report aging (oldest report on this comment) and the spam score of
          // the post it belongs to (may be missing for old posts).
          ageHours: summarizeReportSla(
            reports.map((report: { createdAt?: Date }) => report.createdAt),
            now,
          ).oldestAgeHours,
          spamScore: typeof postMeta?.spamScore === "number" ? postMeta.spamScore : 0,
          spamReasons: Array.isArray(postMeta?.spamReasons)
            ? postMeta.spamReasons
            : [],
        };
      }),
    });
  } catch (error) {
    console.error("Error fetching reported comments:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

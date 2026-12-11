import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import ModLog from "@/models/ModLog";

// Public endpoint for read-only moderation activity wall
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get("limit") || "20")));
    const action = searchParams.get("action");
    const targetType = searchParams.get("type");

    await dbConnect();

    // Only these actions are public. A `?action=` filter may narrow the list,
    // never widen it: previously it replaced the allowlist outright and leaked
    // internal actions such as role_change / rating_change.
    const PUBLIC_ACTIONS = [
      "delete",
      "approve",
      "reject",
      "feature",
      "pin",
      "unpin",
      "ban",
      "unban",
    ] as const;
    const PUBLIC_TARGET_TYPES = ["post", "comment", "user", "tag"] as const;

    const query: any = {
      action: { $in: [...PUBLIC_ACTIONS] },
    };

    if (action) {
      if (!(PUBLIC_ACTIONS as readonly string[]).includes(action)) {
        return NextResponse.json(
          { error: "Unknown action filter" },
          { status: 400 },
        );
      }
      query.action = action;
    }

    if (targetType) {
      if (!(PUBLIC_TARGET_TYPES as readonly string[]).includes(targetType)) {
        return NextResponse.json(
          { error: "Unknown target type filter" },
          { status: 400 },
        );
      }
      query.targetType = targetType;
    }

    const activities = await ModLog.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("moderator", "username")
      .lean();

    const total = await ModLog.countDocuments(query);

    // Format public activities - remove sensitive info
    const formattedActivities = activities.map((activity) => ({
      id: activity._id?.toString() || activity.id,
      action: activity.action,
      targetType: activity.targetType,
      reason: activity.reason,
      moderator: activity.moderator?.username || "Moderator",
      createdAt: activity.createdAt,
      targetInfo: 
        activity.targetType === "post" 
          ? (activity.metadata?.previousState?.title || "Post")
          : activity.targetType === "comment"
            ? "Comment"
            : activity.targetType === "user"
              ? (activity.metadata?.previousState?.username || "User")
              : activity.targetType === "tag"
                ? (activity.metadata?.previousState?.name || "Tag")
                : "",
    }));

    return NextResponse.json({
      activities: formattedActivities,
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        current: page,
        limit,
      },
    });
  } catch (error) {
    console.error("Public moderation activity error:", error);
    return NextResponse.json(
      { error: "Failed to fetch activity" },
      { status: 500 },
    );
  }
}
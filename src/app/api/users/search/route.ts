import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const query = (searchParams.get("q") || "").trim().slice(0, 64);
    const requestedLimit = parseInt(searchParams.get("limit") || "5", 10);
    const limit = Number.isInteger(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 20)
      : 5;
    const ip =
      request.headers.get("x-forwarded-for") ||
      request.headers.get("x-real-ip") ||
      "anonymous";
    const throttle = rateLimitLegacy(`user_search_${ip}`, 60, 60);
    if (throttle) return throttle;

    // Establish database connection
    await dbConnect();

    let users;

    if (!query || query.length < 1) {
      // Return active users for empty query
      users = await User.find({
        role: { $ne: "banned" },
      })
        .sort({ lastSeen: -1 }) // Recently active users first
        .select("username name avatar")
        .limit(limit);
    } else {
      // Search by username or display name for query
      const safeQuery = escapeRegex(query);
      users = await User.find({
        $or: [
          { username: { $regex: new RegExp(safeQuery, "i") } },
          { name: { $regex: new RegExp(safeQuery, "i") } },
        ],
        role: { $ne: "banned" },
      })
        .select("username name avatar")
        .limit(limit);
    }

    // Prepare data for response
    const formattedUsers = users.map((user) => ({
      id: user._id.toString(),
      username: user.username,
      name: user.name || user.username,
      avatar: user.avatar,
    }));

    return NextResponse.json(formattedUsers);
  } catch (error) {
    console.error("Error searching users:", error);
    return NextResponse.json(
      { error: "Failed to search users" },
      { status: 500 },
    );
  }
}

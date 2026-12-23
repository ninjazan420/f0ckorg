import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Tag from "@/models/Tag";
import ModLog from "@/models/ModLog";
import { revalidatePath } from "next/cache";

const bulkDeleteTimestamps: number[] = [];
const BULK_DELETE_LIMIT = 5;
const BULK_DELETE_WINDOW = 60_000;

export async function GET(req: Request) {
  try {
    const auth = await requireStaff(["admin"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get("page") || "1");
    const limit = Math.min(parseInt(searchParams.get("limit") || "20"), 100);
    const role = searchParams.get("role");
    const search = searchParams.get("search");

    await dbConnect();

    const query: Record<string, unknown> = {};
    if (role) query.role = role;
    if (search) {
      const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.$or = [
        { username: { $regex: safeSearch, $options: "i" } },
        { email: { $regex: safeSearch, $options: "i" } },
      ];
    }

    const [users, total] = await Promise.all([
      User.find(query)
        .select("username email role premium avatar createdAt lastSeen")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(query),
    ]);

    return NextResponse.json({
      users: users.map((u) => ({
        id: u._id.toString(),
        username: u.username,
        email: u.email,
        role: u.role,
        premium: ["premium", "admin", "moderator"].includes(u.role || ""),
        avatar: u.avatar,
        createdAt: u.createdAt,
        lastSeen: u.lastSeen,
      })),
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        current: page,
        limit,
      },
    });
  } catch (error) {
    console.error("Error fetching users:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const auth = await requireStaff(["admin"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const { userId, role, premium, reason } = body;

    if (!userId) {
      return NextResponse.json({ error: "User ID required" }, { status: 400 });
    }

    await dbConnect();

    const user = await User.findById(userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (user._id.toString() === auth.user.id) {
      return NextResponse.json(
        { error: "Cannot modify your own role" },
        { status: 400 },
      );
    }

    const previousRole = user.role;
    const update: Record<string, unknown> = {};

    if (role && ["user", "premium", "moderator", "admin", "banned"].includes(role)) {
      // Never demote the last remaining admin.
      if (previousRole === "admin" && role !== "admin") {
        const adminCount = await User.countDocuments({ role: "admin" });
        if (adminCount <= 1) {
          return NextResponse.json(
            { error: "Cannot demote the last admin" },
            { status: 400 },
          );
        }
      }
      update.role = role;
    } else if (premium !== undefined && !role) {
      // Legacy premium toggle: only maps between plain user <-> premium.
      // It must never touch staff or banned accounts.
      if (["moderator", "admin", "banned"].includes(previousRole)) {
        return NextResponse.json(
          { error: "Use role management for staff or banned accounts" },
          { status: 400 },
        );
      }
      update.role = premium ? "premium" : "user";
    }

    if (Object.keys(update).length === 0) {
      return NextResponse.json(
        { error: "No valid fields to update" },
        { status: 400 },
      );
    }

    // Any role change (promotion, demotion, premium toggle) invalidates the
    // target's existing sessions immediately via moderation.sessionVersion.
    const roleChanged =
      typeof update.role === "string" && update.role !== previousRole;
    const updatedUser = await User.findByIdAndUpdate(
      userId,
      roleChanged
        ? { $set: update, $inc: { "moderation.sessionVersion": 1 } }
        : update,
      { new: true },
    ).select("username email role avatar createdAt");

    // Audit trail: every admin role change lands in the ModLog.
    try {
      await ModLog.create({
        moderator: auth.user.id,
        action: "role_change",
        targetType: "user",
        targetId: updatedUser._id,
        reason:
          typeof reason === "string" && reason.trim()
            ? reason.trim().slice(0, 500)
            : `Admin changed role from ${previousRole} to ${updatedUser.role}`,
        metadata: {
          previousState: { role: previousRole },
          newState: { role: updatedUser.role },
          autoTriggered: false,
        },
      });
    } catch (logError) {
      console.error("Failed to write ModLog for admin role change:", logError);
    }

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json({
      id: updatedUser._id.toString(),
      username: updatedUser.username,
      email: updatedUser.email,
      role: updatedUser.role,
      premium: ["premium", "admin", "moderator"].includes(updatedUser.role || ""),
      avatar: updatedUser.avatar,
      createdAt: updatedUser.createdAt,
    });
  } catch (error) {
    console.error("Error updating user:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const auth = await requireStaff(["admin"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const now = Date.now();
    while (bulkDeleteTimestamps.length > 0 && bulkDeleteTimestamps[0] <= now - BULK_DELETE_WINDOW) {
      bulkDeleteTimestamps.shift();
    }
    if (bulkDeleteTimestamps.length >= BULK_DELETE_LIMIT) {
      return NextResponse.json(
        { error: "Rate limit: max 5 bulk deletes per minute" },
        { status: 429 },
      );
    }

    const body = await req.json();
    const { userIds } = body as { userIds?: string[] };

    if (!Array.isArray(userIds) || userIds.length === 0) {
      return NextResponse.json(
        { error: "userIds array is required" },
        { status: 400 },
      );
    }

    if (userIds.length > 50) {
      return NextResponse.json(
        { error: "Max 50 users per bulk delete" },
        { status: 400 },
      );
    }

    const selfId = auth.user.id;
    const filteredIds = userIds.filter((id) => id !== selfId);

    if (filteredIds.length === 0) {
      return NextResponse.json(
        { error: "Cannot delete your own account via bulk delete" },
        { status: 400 },
      );
    }

    await dbConnect();

    const users = await User.find({ _id: { $in: filteredIds } })
      .select("_id username role")
      .lean();

    if (users.length === 0) {
      return NextResponse.json({ error: "No users found" }, { status: 404 });
    }

    // Never delete the last remaining admin account.
    const adminVictims = users.filter((u) => u.role === "admin");
    if (adminVictims.length > 0) {
      const adminCount = await User.countDocuments({ role: "admin" });
      if (adminCount - adminVictims.length < 1) {
        return NextResponse.json(
          { error: "Cannot delete the last admin account" },
          { status: 400 },
        );
      }
    }

    const foundIds = users.map((u) => u._id.toString());

    await Post.deleteMany({ author: { $in: foundIds } });
    await Comment.deleteMany({ author: { $in: foundIds } });
    await Tag.deleteMany({ creator: { $in: foundIds } });
    await User.deleteMany({ _id: { $in: foundIds } });

    bulkDeleteTimestamps.push(now);

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json({
      deleted: foundIds.length,
      usernames: users.map((u) => u.username),
    });
  } catch (error) {
    console.error("Error bulk deleting users:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
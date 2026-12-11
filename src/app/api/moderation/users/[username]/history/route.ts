import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import mongoose from "mongoose";
import { getModLogsForUserTarget } from "@/lib/services/moderationService";

export const dynamic = "force-dynamic";

/** Hard cap so the endpoint can never be used to dump the whole log. */
const HISTORY_LIMIT = 50;

function asString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/**
 * Moderation history of one user account.
 *
 * Moderator/admin only. Returns the ModLog entries that targeted the user,
 * newest first, limited to 50. Only an explicit allow-list of metadata is
 * exposed — `previousState`/`newState` (which can contain a full user
 * snapshot) are dropped, and nothing secret is ever read from the user
 * document, so password hashes / reset tokens can never leak.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!["admin", "moderator"].includes(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { username } = await params;
    const lookup = typeof username === "string" ? username.trim() : "";

    if (!lookup || lookup.length > 100) {
      return NextResponse.json({ error: "Invalid username" }, { status: 400 });
    }

    await dbConnect();

    const escaped = lookup.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const target = await User.findOne(
      mongoose.Types.ObjectId.isValid(lookup)
        ? { _id: lookup }
        : { username: lookup },
    )
      .select("_id username role")
      .lean();

    if (!target) {
      // Fall back to a case-insensitive username match, like other user
      // lookups (mentionService etc.).
      const loose = await User.findOne({
        username: { $regex: `^${escaped}$`, $options: "i" },
      })
        .select("_id username role")
        .lean();

      if (!loose) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      return await respondWithHistory(loose as any);
    }

    return await respondWithHistory(target as any);
  } catch (error) {
    console.error("Error fetching moderation history:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

async function respondWithHistory(target: {
  _id: mongoose.Types.ObjectId;
  username: string;
  role: string;
}) {
  const entries = await getModLogsForUserTarget(target._id, HISTORY_LIMIT);

  const shaped = entries.map((entry: any) => {
    const metadata = entry?.metadata ?? {};
    const moderator =
      entry?.moderator && typeof entry.moderator === "object"
        ? entry.moderator
        : null;

    return {
      id: String(entry._id),
      action: entry.action,
      reason: entry.reason ?? "",
      createdAt: entry.createdAt
        ? new Date(entry.createdAt).toISOString()
        : null,
      moderator: {
        username: moderator?.username || "Unknown",
      },
      metadata: {
        duration: asString(metadata.duration),
        bannedUntil: asString(metadata.bannedUntil),
        newUsername: asString(metadata.newUsername),
      },
    };
  });

  return NextResponse.json({
    username: target.username,
    role: target.role,
    total: shaped.length,
    entries: shaped,
  });
}

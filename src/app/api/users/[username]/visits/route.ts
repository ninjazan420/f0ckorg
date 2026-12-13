import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { getClientIp } from "@/lib/client-ip";
import { rateLimitLegacy } from "@/lib/rateLimit";
import User from "@/models/User";
import {
  listPublicVisitors,
  recordProfileVisit,
} from "@/lib/profile-visits-server";

/**
 * Profile-visits API contract (`/api/users/[username]/visits`)
 *
 * POST (auth only, 30 req/min per user+IP)
 *   Records the session user's visit internally (permanent storage).
 *   Repeat visits within one hour refresh the existing row instead of
 *   creating a new one (see `recordProfileVisit`).
 *   -> 200 { recorded, hiddenFromPublic, updatedExisting, reason? }
 *   A self-visit is a successful no-op (`recorded: false`,
 *   `reason: "self-visit"`). Anonymous callers get 401 — anonymous visits
 *   are never stored (no IP/user-agent is kept, so they cannot be
 *   attributed or aggregated).
 *
 * GET (public read, 60 req/min per IP)
 *   -> 200 { visitors: PublicVisitor[], totalPublic: number, hidden: boolean }
 *   `visitors` holds at most the newest 8 distinct public visitors
 *   (username, avatar, role, isPremium, nicknameStyle, avatarFrame,
 *   visitedAt). When the list is hidden for the viewer (profile private
 *   or `privacySettings.showVisitors === false`; the owner is exempt),
 *   the response is `{ visitors: [], totalPublic: 0, hidden: true }`.
 *   Unknown user -> 404.
 */

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findTarget(username: string) {
  return User.findOne({
    username: { $regex: new RegExp(`^${escapeRegex(username)}$`, "i") },
  })
    .select("_id username")
    .lean();
}

function postRateLimit(req: Request, userId: string) {
  return rateLimitLegacy(`profile_visit_record_${userId}_${getClientIp(req)}`, 30, 60);
}

function getRateLimit(req: Request) {
  return rateLimitLegacy(`profile_visits_list_${getClientIp(req)}`, 60, 60);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const throttled = postRateLimit(request, session.user.id);
    if (throttled) return throttled;

    const { username } = await params;
    await dbConnect();

    const target = await findTarget(username);
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const result = await recordProfileVisit(
      target._id.toString(),
      session.user.id,
    );

    if (result.reason === "profile-not-found") {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    if (result.reason === "visitor-not-found") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    return NextResponse.json({
      recorded: result.recorded,
      hiddenFromPublic: result.hiddenFromPublic,
      updatedExisting: result.updatedExisting ?? false,
      ...(result.reason ? { reason: result.reason } : {}),
    });
  } catch (error) {
    console.error("Profile visit record error:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  const throttled = getRateLimit(request);
  if (throttled) return throttled;

  try {
    const { username } = await params;
    await dbConnect();

    const target = await findTarget(username);
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const session = await getServerSession(authOptions);
    const result = await listPublicVisitors(
      target._id.toString(),
      session?.user?.id ?? null,
    );

    // Viewer-dependent (owner exemption) — never shared-cacheable.
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Profile visit list error:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

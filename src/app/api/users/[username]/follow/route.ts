import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { NotificationService } from "@/lib/services/notificationService";
import {
  followCountExpression,
  normalizeFollowIds,
  parseFollowListQuery,
  resolveFollowPairState,
  resolveFollowToggle,
} from "@/lib/follow";

/**
 * Follow API contract (`/api/users/[username]/follow`)
 *
 * GET    (public, 60 req/min per IP)
 *   No query  -> { username, followersCount, followingCount, isFollowing }
 *   ?type=followers|following&page=&limit= ->
 *     { username, followersCount, followingCount, isFollowing,
 *       items: [{ username, avatar }], page, limit, total, totalPages, hasMore }
 * POST   (auth, 30 req/min per user) -> follow target
 *   -> { username, following: true, followersCount, followingCount }
 *   Self-follow -> 400. Unknown user -> 404. Already following -> 200
 *   (idempotent, no duplicate notification).
 * DELETE (auth, 30 req/min per user) -> unfollow target
 *   -> { username, following: false, followersCount, followingCount }
 */

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findTarget(username: string) {
  return User.findOne({
    username: { $regex: new RegExp(`^${escapeRegex(username)}$`, "i") },
  }).select("_id username");
}

async function getCounts(targetId: unknown) {
  const rows = await User.aggregate([
    { $match: { _id: targetId } },
    {
      $project: {
        _id: 0,
        // Live counts, deduplicated and without self-follows.
        followersCount: followCountExpression("followers"),
        followingCount: followCountExpression("following"),
      },
    },
  ]);
  return {
    followersCount: rows[0]?.followersCount ?? 0,
    followingCount: rows[0]?.followingCount ?? 0,
  };
}

/**
 * Reads both halves of the relationship. Legacy one-sided writes are reported
 * as following + needsRepair so the toggle handlers can heal them.
 */
async function getPairState(
  targetId: unknown,
  actorId: string,
): Promise<{ following: boolean; needsRepair: boolean }> {
  const [targetHasActor, actorHasTarget] = await Promise.all([
    User.exists({ _id: targetId, followers: actorId }),
    User.exists({ _id: actorId, following: targetId }),
  ]);
  return resolveFollowPairState({
    targetHasActor: !!targetHasActor,
    actorHasTarget: !!actorHasTarget,
  });
}

function followRateLimit(req: Request, scope: string) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "anonymous";
  return rateLimitLegacy(`follow_${scope}_${ip}`, 60, 60);
}

function toggleRateLimit(req: Request, userId: string) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "anonymous";
  return rateLimitLegacy(`follow_toggle_${userId}_${ip}`, 30, 60);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  const throttled = followRateLimit(request, "list");
  if (throttled) return throttled;

  try {
    const { username } = await params;
    await dbConnect();

    const target = await findTarget(username);
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const session = await getServerSession(authOptions);
    const following =
      session?.user?.id != null
        ? (await getPairState(target._id, session.user.id)).following
        : false;

    const counts = await getCounts(target._id);
    const base = {
      username: target.username,
      ...counts,
      isFollowing: following,
    };

    const query = parseFollowListQuery(
      new URL(request.url).searchParams,
    );
    if (!query.type) {
      return NextResponse.json(base);
    }

    const skip = (query.page - 1) * query.limit;
    const rows = await User.aggregate([
      { $match: { _id: target._id } },
      {
        $project: {
          _id: 0,
          slice: {
            $slice: [
              { $ifNull: [`$${query.type}`, []] },
              skip,
              query.limit,
            ],
          },
        },
      },
    ]);
    const rawIds: unknown[] = rows[0]?.slice ?? [];
    // Same normalisation as the counter: no duplicates, never the profile's
    // own entry, even if legacy documents still contain them.
    const ids = normalizeFollowIds(
      rawIds.map((id) => String(id)),
      String(target._id),
    );
    const users = ids.length
      ? await User.find({ _id: { $in: ids } }).select("username avatar")
      : [];
    const byId = new Map(users.map((u) => [u._id.toString(), u]));
    const items = ids.map((id) => byId.get(String(id))).filter(Boolean).map((u: any) => ({
      username: u.username,
      avatar: u.avatar || null,
    }));

    const total =
      query.type === "followers" ? counts.followersCount : counts.followingCount;

    return NextResponse.json({
      ...base,
      items,
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      hasMore: skip + items.length < total,
    });
  } catch (error) {
    console.error("Follow list error:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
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

    const throttled = toggleRateLimit(request, session.user.id);
    if (throttled) return throttled;

    const { username } = await params;
    await dbConnect();

    const target = await findTarget(username);
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const actorId = session.user.id;
    const targetId = target._id.toString();
    const pair = await getPairState(target._id, actorId);
    const decision = resolveFollowToggle({
      actorId,
      targetId,
      alreadyFollowing: pair.following,
    });

    if (!decision.ok) {
      return NextResponse.json(
        { error: "You cannot follow yourself" },
        { status: 400 },
      );
    }

    // $addToSet is idempotent, so this also heals a legacy one-sided entry.
    // Only the write that actually added the follower notifies: a double
    // click or a re-POST can never send a duplicate notification.
    const added = await User.updateOne(
      { _id: target._id },
      { $addToSet: { followers: actorId } },
    );
    await User.updateOne(
      { _id: actorId },
      { $addToSet: { following: target._id } },
    );
    if (!pair.following && added.modifiedCount > 0) {
      await NotificationService.notifyNewFollower(targetId, actorId);
    }

    const counts = await getCounts(target._id);
    return NextResponse.json({
      username: target.username,
      following: true,
      alreadyFollowing: pair.following,
      ...counts,
    });
  } catch (error) {
    console.error("Follow error:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const throttled = toggleRateLimit(request, session.user.id);
    if (throttled) return throttled;

    const { username } = await params;
    await dbConnect();

    const target = await findTarget(username);
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const actorId = session.user.id;
    const targetId = target._id.toString();
    const pair = await getPairState(target._id, actorId);
    const decision = resolveFollowToggle({
      actorId,
      targetId,
      alreadyFollowing: pair.following,
    });

    if (!decision.ok) {
      return NextResponse.json(
        { error: "You cannot follow yourself" },
        { status: 400 },
      );
    }

    // Always pull both halves: $pull is idempotent and heals one-sided
    // legacy entries even when only one side still lists the follow.
    await User.updateOne(
      { _id: target._id },
      { $pull: { followers: actorId } },
    );
    await User.updateOne(
      { _id: actorId },
      { $pull: { following: target._id } },
    );

    const counts = await getCounts(target._id);
    return NextResponse.json({
      username: target.username,
      following: false,
      wasFollowing: pair.following,
      ...counts,
    });
  } catch (error) {
    console.error("Unfollow error:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

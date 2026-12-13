/**
 * DB-backed profile-visit helpers (7.1). The visibility decisions live in
 * the pure module `src/lib/profile-visits.ts`; this file only turns them
 * into queries.
 *
 * Recording rules:
 *  - Only logged-in visitors are written. Anonymous visits are skipped:
 *    we store no IP/user-agent (privacy rules), so an anonymous visit has
 *    no identity to aggregate under, and writing one content-free row per
 *    page load would grow the permanent collection unboundedly. The POST
 *    route additionally rejects anonymous calls with 401.
 *  - Self-visits are never recorded.
 *  - Premium invisible browsing is frozen onto the row as
 *    `hiddenFromPublic` — the visit stays in the permanent internal
 *    history, it just never shows publicly (see `isVisitPublic`).
 *  - Idempotency: a repeat visit by the same visitor to the same profile
 *    within `PROFILE_VISIT_DEDUPE_WINDOW_MS` (1h) refreshes that row's
 *    timestamp/visibility instead of spamming new rows. Concurrent
 *    double-writes can still create two rows inside the window; readers
 *    dedupe per visitor, so the public list is unaffected.
 */

import mongoose from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import ProfileVisit from "@/models/ProfileVisit";
import {
  canSeeVisitorList,
  dedupePublicVisits,
  isInvisibleBrowsingEffective,
  isSelfVisit,
  sanitizeVisitorForPublic,
  toIdString,
  PROFILE_VISIT_DEDUPE_WINDOW_MS,
  PUBLIC_VISITOR_LIMIT,
  type InvisibleBrowsingUser,
  type ProfileVisitLike,
  type ProfileVisitViewer,
  type PublicVisitor,
} from "@/lib/profile-visits";

/**
 * How many newest public-candidate rows to load before dedupe/sanitize.
 * Larger than the public cap so slots freed by deleted/banned visitors
 * can be backfilled from older visits. The response is always sliced to
 * `PUBLIC_VISITOR_LIMIT` after sanitizing.
 */
export const PROFILE_VISIT_CANDIDATE_FETCH_LIMIT = 200;

export type RecordProfileVisitReason =
  | "anonymous"
  | "self-visit"
  | "invalid-id"
  | "visitor-not-found"
  | "profile-not-found"
  | "banned-visitor";

export interface RecordProfileVisitResult {
  recorded: boolean;
  reason?: RecordProfileVisitReason;
  /** Visibility frozen onto the (new or refreshed) row; false when skipped. */
  hiddenFromPublic: boolean;
  /** True when an existing row inside the dedupe window was refreshed. */
  updatedExisting?: boolean;
  visitedAt?: Date | null;
}

export interface PublicVisitorListResult {
  visitors: PublicVisitor[];
  /** Distinct visitors that have at least one public visit (existing, non-banned users). */
  totalPublic: number;
  /** True when the list is hidden for this viewer (private profile or showVisitors off). */
  hidden: boolean;
}

/**
 * Record one profile visit. `now` is injectable for tests/callers with
 * their own clock. Throws on DB errors — SSR callers that must never break
 * page rendering should wrap this in try/catch (fire-and-forget).
 */
export async function recordProfileVisit(
  profileUserId: string,
  visitorUserId: string | null,
  now: Date = new Date(),
): Promise<RecordProfileVisitResult> {
  const visitorId = toIdString(visitorUserId);
  if (!visitorId) {
    // Anonymous: skipped, not aggregated (see module doc).
    return { recorded: false, reason: "anonymous", hiddenFromPublic: false };
  }

  const profileId = toIdString(profileUserId);
  if (
    !profileId ||
    !mongoose.isValidObjectId(profileId) ||
    !mongoose.isValidObjectId(visitorId)
  ) {
    return { recorded: false, reason: "invalid-id", hiddenFromPublic: false };
  }

  if (isSelfVisit(visitorId, profileId)) {
    return { recorded: false, reason: "self-visit", hiddenFromPublic: false };
  }

  await dbConnect();

  const [visitor, profile] = await Promise.all([
    User.findById(visitorId)
      .select(
        "role isPremium premium.isActive premium.endDate privacySettings.invisibleBrowsing",
      )
      .lean(),
    User.findById(profileId).select("_id").lean(),
  ]);

  if (!visitor) {
    return { recorded: false, reason: "visitor-not-found", hiddenFromPublic: false };
  }
  if (visitor.role === "banned") {
    return { recorded: false, reason: "banned-visitor", hiddenFromPublic: false };
  }
  if (!profile) {
    return { recorded: false, reason: "profile-not-found", hiddenFromPublic: false };
  }

  const hiddenFromPublic = isInvisibleBrowsingEffective(
    visitor as unknown as InvisibleBrowsingUser,
    now.getTime(),
  );

  const visitorOid = new mongoose.Types.ObjectId(visitorId);
  const profileOid = new mongoose.Types.ObjectId(profileId);
  const windowStart = new Date(now.getTime() - PROFILE_VISIT_DEDUPE_WINDOW_MS);

  const existing = await ProfileVisit.findOne({
    visitorId: visitorOid,
    profileId: profileOid,
    visitedAt: { $gte: windowStart },
  })
    .sort({ visitedAt: -1 })
    .select("_id")
    .lean();

  if (existing) {
    await ProfileVisit.updateOne(
      { _id: existing._id },
      {
        $set: {
          visitedAt: now,
          hiddenFromPublic,
          anonymous: false,
        },
      },
    );
    return {
      recorded: true,
      hiddenFromPublic,
      updatedExisting: true,
      visitedAt: now,
    };
  }

  await ProfileVisit.create({
    visitorId: visitorOid,
    profileId: profileOid,
    anonymous: false,
    hiddenFromPublic,
    visitedAt: now,
  });

  return {
    recorded: true,
    hiddenFromPublic,
    updatedExisting: false,
    visitedAt: now,
  };
}

/**
 * The last {@link PUBLIC_VISITOR_LIMIT} public visitors of a profile, as
 * sanitized display data. Returns a hidden, empty result when the viewer
 * may not see the list (`canSeeVisitorList`) or the profile is unknown.
 */
export async function listPublicVisitors(
  profileId: string,
  viewer?: ProfileVisitViewer,
): Promise<PublicVisitorListResult> {
  const hiddenResult: PublicVisitorListResult = {
    visitors: [],
    totalPublic: 0,
    hidden: true,
  };

  const profileIdStr = toIdString(profileId);
  if (!profileIdStr || !mongoose.isValidObjectId(profileIdStr)) {
    return hiddenResult;
  }

  await dbConnect();

  const profile = await User.findById(profileIdStr)
    .select("_id privacySettings")
    .lean();
  if (!profile) return hiddenResult;

  if (!canSeeVisitorList(profile, viewer)) {
    return hiddenResult;
  }

  const profileOid = new mongoose.Types.ObjectId(profileIdStr);
  const publicMatch: Record<string, unknown> = {
    profileId: profileOid,
    anonymous: { $ne: true },
    hiddenFromPublic: { $ne: true },
    visitorId: { $ne: null },
    $expr: { $ne: ["$visitorId", "$profileId"] },
  };

  const [rows, countRows] = await Promise.all([
    ProfileVisit.find(publicMatch)
      .select("_id visitorId profileId visitedAt anonymous hiddenFromPublic")
      .sort({ visitedAt: -1 })
      .limit(PROFILE_VISIT_CANDIDATE_FETCH_LIMIT)
      .lean(),
    ProfileVisit.aggregate<{ total: number }>([
      { $match: publicMatch },
      {
        $lookup: {
          from: "users",
          localField: "visitorId",
          foreignField: "_id",
          as: "visitorDoc",
        },
      },
      { $unwind: "$visitorDoc" },
      {
        $match: {
          "visitorDoc.role": { $ne: "banned" },
          "visitorDoc.username": { $type: "string" },
        },
      },
      { $group: { _id: "$visitorId" } },
      { $count: "total" },
    ]),
  ]);

  const candidates = dedupePublicVisits(
    rows as unknown as ProfileVisitLike[],
    profileIdStr,
  );
  const candidateIds = candidates
    .map((visit) => toIdString(visit.visitorId))
    .filter((id): id is string => id !== null);

  const users = candidateIds.length
    ? await User.find({ _id: { $in: candidateIds } })
        .select(
          "username avatar role isPremium premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame",
        )
        .lean()
    : [];

  const byId = new Map(users.map((user) => [user._id.toString(), user]));

  const visitors = candidates
    .map((visit) => {
      const visitorId = toIdString(visit.visitorId);
      const user = visitorId ? byId.get(visitorId) : undefined;
      return sanitizeVisitorForPublic(
        user as unknown as Parameters<typeof sanitizeVisitorForPublic>[0],
        visit.visitedAt as Date | string | number | null | undefined,
      );
    })
    .filter((visitor): visitor is PublicVisitor => visitor !== null)
    .slice(0, PUBLIC_VISITOR_LIMIT);

  return {
    visitors,
    totalPublic: countRows[0]?.total ?? 0,
    hidden: false,
  };
}

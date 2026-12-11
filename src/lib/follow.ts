/**
 * Pure follow-system helpers (no DB access — unit-testable).
 *
 * The state-changing work lives in
 * `src/app/api/users/[username]/follow/route.ts`, which persists with
 * atomic `$addToSet` / `$pull` updates on both user documents.
 */

import type { PipelineStage } from "mongoose";

export type FollowListType = "followers" | "following";

export interface FollowListQuery {
  type: FollowListType | null;
  page: number;
  limit: number;
}

const MAX_FOLLOW_LIST_LIMIT = 50;

/** Returns true when both ids address the same user (case-insensitive). */
export function isSelfFollow(actorId: string, targetId: string): boolean {
  return actorId.toLowerCase() === targetId.toLowerCase();
}

export interface FollowToggleInput {
  /** Currently authenticated user id. */
  actorId: string;
  /** Follow target user id. */
  targetId: string;
  /** Whether the actor already follows the target. */
  alreadyFollowing: boolean;
}

export type FollowToggleResult =
  | { ok: true; following: boolean; notify: boolean }
  | { ok: false; error: "self-follow" };

/**
 * Resolves a follow toggle without touching the database.
 * - Self-follows are rejected (spam/abuse hardening).
 * - Toggling is idempotent at the route layer; `notify` is only true for a
 *   *new* follow so re-follows never re-spam the recipient.
 */
export function resolveFollowToggle(
  input: FollowToggleInput,
): FollowToggleResult {
  if (isSelfFollow(input.actorId, input.targetId)) {
    return { ok: false, error: "self-follow" };
  }
  return {
    ok: true,
    following: !input.alreadyFollowing,
    notify: !input.alreadyFollowing,
  };
}

/** Parses + clamps `?type=&page=&limit=` for the follow-list endpoint. */
export function parseFollowListQuery(
  params: URLSearchParams,
): FollowListQuery {
  const rawType = params.get("type");
  const type: FollowListType | null =
    rawType === "followers" || rawType === "following" ? rawType : null;

  const rawPage = Number(params.get("page") || "1");
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;

  const rawLimit = Number(params.get("limit") || "20");
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.floor(rawLimit)), MAX_FOLLOW_LIST_LIMIT)
    : 20;

  return { type, page, limit };
}

// ---------------------------------------------------------------------------
// Counting helpers
//
// Follows are stored as plain ObjectId arrays on the user document
// (`followers` / `following`) - there is no denormalised counter to drift.
// Counts are therefore always derived live, but the stored arrays can still
// carry legacy noise: duplicates (writes before `$addToSet`) and self-follows.
// Every counter below normalises the same way: dedupe, then drop the document's
// own id.
// ---------------------------------------------------------------------------

/**
 * Dedupes a stored follow id list and removes self-references.
 * Ids are compared case-insensitively (ObjectId hex is lowercase, but legacy
 * string ids may not be).
 */
export function normalizeFollowIds(
  ids: readonly string[],
  selfId?: string | null,
): string[] {
  const self = selfId?.toLowerCase();
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const id of ids) {
    if (!id) continue;
    const key = id.toLowerCase();
    if (self && key === self) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(id);
  }

  return normalized;
}

/** Live follower/following count of one stored list (unique, self excluded). */
export function countFollowIds(
  ids: readonly string[],
  selfId?: string | null,
): number {
  return normalizeFollowIds(ids, selfId).length;
}

/**
 * Mongo aggregation expression for the live follow count of the current User
 * document. Mirrors {@link countFollowIds}: `$setUnion` dedupes, `$setDifference`
 * against `$_id` drops self-follows, `$size` counts.
 */
export function followCountExpression(
  field: FollowListType,
): Record<string, unknown> {
  return {
    $size: {
      $setDifference: [
        {
          // String conversion before the final dedupe so a legacy entry that
          // exists once as ObjectId and once as string counts only once.
          $setUnion: [
            {
              $map: {
                input: { $ifNull: [`$${field}`, []] },
                as: "followId",
                in: { $toString: "$$followId" },
              },
            },
            [],
          ],
        },
        [{ $toString: "$_id" }],
      ],
    },
  };
}

/**
 * Reconciles the two halves of one relationship: does the target list the
 * actor as follower, and does the actor list the target as following?
 *
 * A one-sided entry (legacy partial write) still counts as following and is
 * flagged for repair, so the route can heal it instead of ignoring it.
 */
export function resolveFollowPairState(input: {
  targetHasActor: boolean;
  actorHasTarget: boolean;
}): { following: boolean; needsRepair: boolean } {
  const following = input.targetHasActor || input.actorHasTarget;
  return {
    following,
    needsRepair: following && input.targetHasActor !== input.actorHasTarget,
  };
}

/**
 * Public follower count for the leaderboard.
 * Private profiles keep their place but never publish the number (`null` →
 * rendered as "Private"), same masking spirit as `/api/users`.
 */
export function publicFollowCount(
  count: number,
  isPrivate: boolean,
): number | null {
  if (isPrivate) return null;
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

export interface FollowTotals {
  users: number;
  follows: number;
  averageFollowers: number;
}

/** Totals block of `GET /api/stats/follows` (average rounded to 2 decimals). */
export function summarizeFollowTotals(input: {
  users: number;
  follows: number;
}): FollowTotals {
  const users = Math.max(0, Math.floor(input.users));
  const follows = Math.max(0, Math.floor(input.follows));
  return {
    users,
    follows,
    averageFollowers:
      users > 0 ? Math.round((follows / users) * 100) / 100 : 0,
  };
}

export interface FollowLeaderboardRow {
  username: string;
  avatar?: string | null;
  role?: string | null;
  followersCount: number;
  isPrivate?: boolean;
}

export interface FollowLeaderboardEntry {
  username: string;
  avatar: string | null;
  followers: number | null;
  role: string;
  isPrivate: boolean;
}

/**
 * Pipeline for the top-followed list. Shared by `/api/stats/follows` and the
 * server-rendered leaderboard on `/users`, so both always show the same rows.
 */
export function followLeaderboardPipeline(
  limit = 20,
): PipelineStage[] {
  const safeLimit = Number.isFinite(limit)
    ? Math.min(Math.max(1, Math.floor(limit)), 100)
    : 20;

  return [
    { $addFields: { followersCount: followCountExpression("followers") } },
    { $match: { followersCount: { $gt: 0 } } },
    { $sort: { followersCount: -1, username: 1 } },
    { $limit: safeLimit },
    {
      $project: {
        _id: 0,
        username: 1,
        avatar: 1,
        role: 1,
        followersCount: 1,
        isPrivate: {
          $eq: ["$privacySettings.isProfilePrivate", true],
        },
      },
    },
  ];
}

/** Pipeline for `{ users, follows }` totals across all user documents. */
export function followTotalsPipeline(): PipelineStage[] {
  return [
    { $project: { followersCount: followCountExpression("followers") } },
    {
      $group: {
        _id: null,
        users: { $sum: 1 },
        follows: { $sum: "$followersCount" },
      },
    },
  ];
}

/** Maps raw leaderboard rows to the public shape (privacy masking applied). */
export function toPublicLeaderboard(
  rows: readonly FollowLeaderboardRow[],
): FollowLeaderboardEntry[] {
  return rows.map((row) => {
    const isPrivate = row.isPrivate === true;
    return {
      username: row.username,
      avatar: row.avatar || null,
      followers: publicFollowCount(row.followersCount, isPrivate),
      role: row.role || "user",
      isPrivate,
    };
  });
}

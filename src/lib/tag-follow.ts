/**
 * Pure tag-follow count helpers (no DB access — unit-testable).
 *
 * Source of truth for favorites is `User.tags`; `Tag.followersCount` is a
 * denormalized counter maintained with `$inc` in
 * `src/app/api/user/tags/route.ts` and rebuilt by
 * `src/scripts/backfill-tag-followers.ts`.
 */

/** Next count after a follow toggle (optimistic UI + route responses). */
export function nextTagFollowersCount(
  current: number,
  followingAfter: boolean,
): number {
  const base = Number.isFinite(current) ? Math.max(0, Math.floor(current)) : 0;
  return followingAfter ? base + 1 : Math.max(0, base - 1);
}

/** Whether POST /api/user/tags should increment the counter. */
export function shouldIncrementTagFollowers(alreadyFollowing: boolean): boolean {
  return !alreadyFollowing;
}

/**
 * Whether DELETE /api/user/tags should decrement the counter.
 * Only when the pull actually removed the tag (modifiedCount > 0).
 */
export function shouldDecrementTagFollowers(modifiedCount: number): boolean {
  return modifiedCount > 0;
}

/** Clamp a counter read so legacy/negative values never leak to the UI. */
export function clampTagFollowersCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

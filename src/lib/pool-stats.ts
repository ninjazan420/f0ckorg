/**
 * Pure pool "new items" accounting, shared by every pool list/detail route so
 * `newItemsToday` / `newItemsThisWeek` mean exactly the same thing everywhere.
 *
 * Definition: a post counts as new when it was *added to the pool* in the
 * window. The authoritative timestamp is `postsWithMeta[].addedAt` (stamped
 * by the add-post routes going forward). Pools created before that field
 * existed have no per-post stamps; for those we fall back to the post's own
 * `createdAt` — the closest available proxy for "when did it enter the pool"
 * (a post cannot be added before it exists). Entries with neither timestamp
 * simply do not count.
 *
 * Windows reuse the tag pages' local-day helpers (`startOfLocalDay` /
 * `startOfLocalWeek` from `@/lib/tags-stats`), so "today" is local midnight
 * today and "this week" is local midnight 7 days ago — the same buckets the
 * tag statistics use, not a calendar-week (Monday) boundary.
 *
 * This module is side-effect free (no Mongo models, no I/O): callers resolve
 * `Post.createdAt` for legacy entries via `collectMissingPostIds` and pass
 * the resulting map in, which keeps the counting logic unit-testable.
 */

import { startOfLocalDay, startOfLocalWeek } from "@/lib/tags-stats";

/** One `postsWithMeta` entry, loosely typed for lean/hydrated/plain inputs. */
export interface PoolPostMetaInput {
  postId?: unknown;
  addedAt?: Date | string | null;
}

/** Minimal pool shape the counters need (works for lean and hydrated docs). */
export interface PoolLikeForStats {
  posts?: readonly unknown[] | null;
  postsWithMeta?: readonly PoolPostMetaInput[] | null;
}

/** A pool membership resolved to the timestamps the counter needs. */
export interface PoolPostTiming {
  postId: string;
  addedAt?: Date | string | null;
  postCreatedAt?: Date | string | null;
}

export interface PoolNewItemsStats {
  newItemsToday: number;
  newItemsThisWeek: number;
}

/** String form of an ObjectId / ObjectId-like / plain id, or null if unusable. */
export function poolPostIdToString(id: unknown): string | null {
  if (id === null || id === undefined) return null;
  if (typeof id === "string" || typeof id === "number") {
    const s = String(id).trim();
    return s.length > 0 ? s : null;
  }
  if (typeof id === "object") {
    const nested = (id as { _id?: unknown })._id;
    if (nested !== undefined && nested !== id) return poolPostIdToString(nested);
    const s = id.toString();
    return s && s !== "[object Object]" ? s : null;
  }
  return null;
}

function parseValidDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Effective "added to pool" time: the stamp wins, legacy pools use Post.createdAt. */
export function effectivePoolAddedAt(entry: PoolPostTiming): Date | null {
  return parseValidDate(entry.addedAt) ?? parseValidDate(entry.postCreatedAt);
}

/** Map of postId → addedAt for every validly stamped meta entry. */
export function addedAtByPostId(
  pool: PoolLikeForStats,
): Map<string, Date> {
  const byId = new Map<string, Date>();
  for (const meta of pool.postsWithMeta ?? []) {
    const postId = poolPostIdToString(meta?.postId);
    const addedAt = parseValidDate(meta?.addedAt);
    if (postId && addedAt) byId.set(postId, addedAt);
  }
  return byId;
}

/**
 * Resolve a pool's membership to timings. `posts` is the source of truth for
 * membership (deduplicated by post id); meta entries pointing at posts that
 * are no longer in `posts` are ignored. Only when `posts` is absent entirely
 * (not merely empty) do we fall back to the meta entries themselves.
 */
export function resolvePoolPostTimings(
  pool: PoolLikeForStats,
  postCreatedAtById?: ReadonlyMap<string, Date | string | null | undefined>,
): PoolPostTiming[] {
  const addedById = addedAtByPostId(pool);
  const timings: PoolPostTiming[] = [];
  const seen = new Set<string>();

  const push = (postId: string | null) => {
    if (!postId || seen.has(postId)) return;
    seen.add(postId);
    timings.push({
      postId,
      addedAt: addedById.get(postId),
      postCreatedAt: postCreatedAtById?.get(postId),
    });
  };

  if (Array.isArray(pool.posts)) {
    for (const id of pool.posts) push(poolPostIdToString(id));
  } else {
    for (const meta of pool.postsWithMeta ?? []) {
      push(poolPostIdToString(meta?.postId));
    }
  }
  return timings;
}

/**
 * Post ids (deduplicated, across all given pools) that have no valid addedAt
 * stamp — i.e. exactly the ids a caller must look up `Post.createdAt` for.
 */
export function collectMissingPostIds(
  pools: readonly PoolLikeForStats[],
): string[] {
  const missing = new Set<string>();
  for (const pool of pools) {
    const stamped = addedAtByPostId(pool);
    for (const timing of resolvePoolPostTimings(pool)) {
      if (!stamped.has(timing.postId)) missing.add(timing.postId);
    }
  }
  return [...missing];
}

/**
 * Count distinct posts added today / this week. Entries without a postId are
 * counted as-is; entries sharing a postId count once (first one wins).
 */
export function countNewPoolItems(
  timings: readonly PoolPostTiming[],
  now: Date = new Date(),
): PoolNewItemsStats {
  const startOfToday = startOfLocalDay(now);
  const startOfWeek = startOfLocalWeek(now);
  let newItemsToday = 0;
  let newItemsThisWeek = 0;
  const seen = new Set<string>();

  for (const entry of timings) {
    if (entry.postId) {
      if (seen.has(entry.postId)) continue;
      seen.add(entry.postId);
    }
    const addedAt = effectivePoolAddedAt(entry);
    if (!addedAt) continue;
    if (addedAt >= startOfWeek) newItemsThisWeek += 1;
    if (addedAt >= startOfToday) newItemsToday += 1;
  }
  return { newItemsToday, newItemsThisWeek };
}

/** Convenience: resolve + count for a single pool. */
export function statsForPool(
  pool: PoolLikeForStats,
  postCreatedAtById?: ReadonlyMap<string, Date | string | null | undefined>,
  now: Date = new Date(),
): PoolNewItemsStats {
  return countNewPoolItems(resolvePoolPostTimings(pool, postCreatedAtById), now);
}

/**
 * Return a new meta array with `entry` stamped for its post: an existing
 * entry for the same post is replaced (the caller decides when a re-add is a
 * genuine new addition; the routes only call this for newly added posts).
 */
export function withPostAddedAt<M extends PoolPostMetaInput>(
  meta: readonly M[] | null | undefined,
  entry: M,
): M[] {
  const entryId = poolPostIdToString(entry.postId);
  const kept = (meta ?? []).filter(
    (existing) => poolPostIdToString(existing?.postId) !== entryId,
  );
  return [...kept, entry];
}

/** Return a new meta array without the given post's stamp. */
export function withoutPostAddedAt<M extends PoolPostMetaInput>(
  meta: readonly M[] | null | undefined,
  postId: unknown,
): M[] {
  const targetId = poolPostIdToString(postId);
  return (meta ?? []).filter(
    (existing) => poolPostIdToString(existing?.postId) !== targetId,
  );
}

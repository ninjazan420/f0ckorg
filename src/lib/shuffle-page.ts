/**
 * Page-order helpers for the deterministic shuffle mode.
 *
 * Mongo cannot `skip`/`limit` a random order, so the ordering is computed here
 * instead: every matching post id is sorted by the stable
 * `shuffleKey(id, seed)`, and only the requested slice is loaded afterwards.
 * The same seed over the same id set always yields the same order, which is
 * what keeps "page N" meaningful while the visitor pages through a shuffled
 * list (and what keeps infinite scroll append-only).
 *
 * Deliberately Mongo-free: the feed routes call exactly these helpers, so the
 * ordering can be unit-tested without a database.
 */
import { compareShuffled, shuffleKey } from "@/lib/shuffle";

/** Minimum shape the shuffling needs: a numeric post id and the pin flag. */
export interface ShuffleRow {
  id: number;
  isPinned?: boolean | null;
}

/**
 * Legacy documents can miss `id` / `numericId`. They cannot be fetched by id
 * afterwards, so they are ordered last instead of taking a page slot.
 */
function readId(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Non-negative integer index, anything unusable becomes 0. */
function clampIndex(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

/**
 * Deterministic order of a whole id set: pinned posts first (`isPinned` desc),
 * then the shuffle key ascending with the numeric id as the tie-breaker.
 *
 * Pinned tiles stay on top exactly like in the normal view; everything below
 * them is reshuffled per seed.
 */
export function orderShuffled<T extends ShuffleRow>(
  rows: readonly T[],
  seed: number,
): T[] {
  return rows
    .map((row) => {
      const id = readId(row.id);
      return {
        row,
        id: id ?? 0,
        missing: id === null ? 1 : 0,
        key: shuffleKey(id ?? 0, seed),
        pinned: row.isPinned ? 1 : 0,
      };
    })
    .sort(
      (a, b) =>
        a.missing - b.missing ||
        b.pinned - a.pinned ||
        compareShuffled(a, b),
    )
    .map((entry) => entry.row);
}

/**
 * Ids of the requested page of the shuffled order (`offset`/`limit` are the
 * plain page window, so page N = page N of the shuffled order).
 */
export function shuffleIdSlice<T extends ShuffleRow>(
  rows: readonly T[],
  seed: number,
  offset: number,
  limit: number,
): number[] {
  const start = clampIndex(offset);
  const size = clampIndex(limit);
  if (size === 0) return [];

  return orderShuffled(rows, seed)
    .slice(start, start + size)
    .map((row) => readId(row.id))
    .filter((id): id is number => id !== null);
}

/** Same as `shuffleIdSlice`, but returns the rows instead of their ids. */
export function shufflePage<T extends ShuffleRow>(
  rows: readonly T[],
  seed: number,
  offset: number,
  limit: number,
): T[] {
  const start = clampIndex(offset);
  const size = clampIndex(limit);
  if (size === 0) return [];

  return orderShuffled(rows, seed).slice(start, start + size);
}

/**
 * Puts fetched documents back into the slice order. Documents missing from
 * `order` are dropped, ids without a document are skipped - so a post deleted
 * between the id query and the document query cannot shift the page.
 */
export function reorderByShuffleOrder<T extends ShuffleRow>(
  docs: readonly T[],
  order: readonly number[],
): T[] {
  const byId = new Map<string, T>();
  for (const doc of docs) {
    const id = readId(doc.id);
    if (id === null) continue;
    byId.set(String(id), doc);
  }

  const ordered: T[] = [];
  for (const id of order) {
    const key = String(id);
    const doc = byId.get(key);
    if (!doc) continue;
    ordered.push(doc);
    byId.delete(key);
  }
  return ordered;
}

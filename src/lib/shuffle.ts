/**
 * Deterministic shuffle helpers shared by the posts listing and the post
 * pager.
 *
 * The seed is chosen once when the visitor enables shuffle mode and is sent
 * with every request, so page 1..N describe the SAME random order instead of
 * re-rolling on every navigation. The ordering is computed from the numeric
 * post id, so it needs no extra database field and stays stable while the
 * visitor pages through.
 */

export const SHUFFLE_SEED_MIN = 1;
export const SHUFFLE_SEED_MAX = 2147483646;

/** New seed for a shuffle session. Not security-sensitive. */
export function createShuffleSeed(): number {
  return (
    SHUFFLE_SEED_MIN +
    Math.floor(Math.random() * (SHUFFLE_SEED_MAX - SHUFFLE_SEED_MIN + 1))
  );
}

/** Accepts only integer seeds in range; anything else means "no shuffle". */
export function parseShuffleSeed(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  if (
    !Number.isInteger(parsed) ||
    parsed < SHUFFLE_SEED_MIN ||
    parsed > SHUFFLE_SEED_MAX
  ) {
    return null;
  }
  return parsed;
}

/**
 * 32-bit finalizer (murmur-style) over `id ^ seed`. The same input always
 * produces the same key, which is what makes paginated shuffling possible.
 */
export function shuffleKey(id: number, seed: number): number {
  let h = (id ^ seed) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

/** Stable comparator: shuffle key first, numeric id as the tie-breaker. */
export function compareShuffled(
  a: { id: number; key: number },
  b: { id: number; key: number },
): number {
  return a.key - b.key || a.id - b.id;
}

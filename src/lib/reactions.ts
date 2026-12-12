/**
 * Anonymous reactions (7.0.0 workstream F) — pure, dependency-free helpers.
 *
 * Deliberately free of React, mongoose and node:crypto imports: the model, the
 * API route, the client component and the tests all share this file, and a
 * single accidental `mongoose` import here would drag the driver into the
 * browser bundle.
 *
 * Semantics
 * ---------
 * - A reaction is `(targetType, targetId, kind, identityHash)` — unique per
 *   identity and kind, so one visitor can give `fire` AND `like` on the same
 *   post, but not `fire` twice.
 * - Reactions are separate from the account-based like/dislike/favorite
 *   interactions (`Post.stats`, `User.likes`). Anonymous visitors can react;
 *   nothing here touches the 6.x counters.
 * - Counts are always complete: every known kind is present, unknown kinds are
 *   dropped, values are clamped to non-negative integers so a malformed
 *   aggregate can never render `-1` or `NaN`.
 */

export const REACTION_TARGET_TYPES = ["post", "comment"] as const;
export type ReactionTargetType = (typeof REACTION_TARGET_TYPES)[number];

export const REACTION_KINDS = ["fire", "like", "love", "laugh", "wow"] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

/** Complete per-kind count map (every kind present, always). */
export type ReactionCounts = Record<ReactionKind, number>;

/** Loose input for count maps (API payloads, props, aggregate rows). */
export type ReactionCountInput =
  | Partial<Record<ReactionKind, number | null | undefined>>
  | Record<string, number | null | undefined>
  | null
  | undefined;

/** Emoji + accessible label per kind (UI mirrors the API enum). */
export const REACTION_EMOJI: Record<ReactionKind, string> = {
  fire: "🔥",
  like: "👍",
  love: "❤️",
  laugh: "😂",
  wow: "😮",
};

export const REACTION_LABELS: Record<ReactionKind, string> = {
  fire: "Fire",
  like: "Like",
  love: "Love",
  laugh: "Laugh",
  wow: "Wow",
};

/**
 * Maximum accepted length of a raw target id.
 * Covers an ObjectId (24), a numeric id (short) and a rotated AD token (~110),
 * while still refusing unbounded input.
 */
export const REACTION_TARGET_ID_MAX_LENGTH = 160;

/** `POST` body / query parameter `kind` validation. */
export function isReactionKind(value: unknown): value is ReactionKind {
  return (
    typeof value === "string" &&
    (REACTION_KINDS as readonly string[]).includes(value)
  );
}

/** `targetType` validation. */
export function isReactionTargetType(
  value: unknown,
): value is ReactionTargetType {
  return (
    typeof value === "string" &&
    (REACTION_TARGET_TYPES as readonly string[]).includes(value)
  );
}

/**
 * Normalizes a raw target id (`"1234"`, an ObjectId hex string) for lookup.
 * Returns `null` for anything that cannot be a post/comment id, so the route
 * answers 400 instead of querying Mongo with attacker-controlled junk.
 */
export function parseReactionTargetId(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const value = String(raw).trim();
  if (!value || value.length > REACTION_TARGET_ID_MAX_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return value;
}

/** Fresh zeroed count map. */
export function emptyReactionCounts(): ReactionCounts {
  const counts = {} as ReactionCounts;
  for (const kind of REACTION_KINDS) counts[kind] = 0;
  return counts;
}

/** Clamps one counter value to a non-negative integer. */
export function clampReactionCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

/**
 * Turns any partial/loose count map into a complete, clamped one.
 * Unknown keys are ignored; missing kinds become 0.
 */
export function normalizeReactionCounts(input: ReactionCountInput): ReactionCounts {
  const counts = emptyReactionCounts();
  if (!input || typeof input !== "object") return counts;
  const source = input as Record<string, unknown>;
  for (const kind of REACTION_KINDS) {
    if (source[kind] === undefined || source[kind] === null) continue;
    counts[kind] = clampReactionCount(source[kind]);
  }
  return counts;
}

/** Valid kinds only, in canonical order, deduplicated. */
export function normalizeReactionKinds(input: unknown): ReactionKind[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<ReactionKind>();
  for (const value of input) {
    if (isReactionKind(value)) seen.add(value);
  }
  return REACTION_KINDS.filter((kind) => seen.has(kind));
}

/** Total number of reactions across all kinds. */
export function reactionTotal(counts: ReactionCountInput): number {
  const normalized = normalizeReactionCounts(counts);
  return REACTION_KINDS.reduce((sum, kind) => sum + normalized[kind], 0);
}

/**
 * Applies a ±1 delta to one kind for an optimistic UI update.
 * Never goes below 0.
 */
export function applyReactionCountDelta(
  counts: ReactionCountInput,
  kind: ReactionKind,
  delta: number,
): ReactionCounts {
  const next = normalizeReactionCounts(counts);
  if (!isReactionKind(kind)) return next;
  const step = delta === 0 ? 0 : delta > 0 ? 1 : -1;
  next[kind] = Math.max(0, next[kind] + step);
  return next;
}

/** Adds/removes one kind in a "my reactions" list. */
export function applyReactionMine(
  mine: unknown,
  kind: ReactionKind,
  active: boolean,
): ReactionKind[] {
  const current = normalizeReactionKinds(mine);
  if (!isReactionKind(kind)) return current;
  return active
    ? normalizeReactionKinds([...current, kind])
    : current.filter((k) => k !== kind);
}

/**
 * Aggregation → counts. Accepts the `$group` shape (`_id` = kind) as well as
 * `{ kind, count }` rows, so DB rows and fixtures both work.
 */
export function summarizeReactionCounts(
  rows: ReadonlyArray<Record<string, unknown>> | null | undefined,
): ReactionCounts {
  const counts = emptyReactionCounts();
  if (!Array.isArray(rows)) return counts;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const kind = row.kind ?? row._id;
    if (!isReactionKind(kind)) continue;
    counts[kind] = Math.max(
      0,
      counts[kind] + clampReactionCount(row.count ?? row.n),
    );
  }
  return counts;
}

export interface ReactionPayload {
  targetType: ReactionTargetType;
  targetId: string;
  counts: ReactionCounts;
  total: number;
  /** Kinds the calling identity currently has on the target. */
  mine: ReactionKind[];
  /** Only present on POST: state of the kind that was just toggled. */
  active?: boolean;
}

/**
 * The wire shape of `/api/reactions` (GET and POST). One builder for both so
 * the component, the tests and the route cannot drift apart.
 */
export function buildReactionPayload(input: {
  targetType: ReactionTargetType;
  targetId: string;
  counts?: ReactionCountInput;
  mine?: unknown;
  active?: boolean;
}): ReactionPayload {
  const counts = normalizeReactionCounts(input.counts);
  const payload: ReactionPayload = {
    targetType: input.targetType,
    targetId: input.targetId,
    counts,
    total: REACTION_KINDS.reduce((sum, kind) => sum + counts[kind], 0),
    mine: normalizeReactionKinds(input.mine),
  };
  if (typeof input.active === "boolean") payload.active = input.active;
  return payload;
}

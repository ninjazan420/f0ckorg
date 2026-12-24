/**
 * Pure premium-points rules (no database, no I/O) — the 7.1-preparation
 * foundation for earning Premium with points.
 *
 * Points are earned for real activity only:
 *   - giving a like / favourite,
 *   - receiving a like / favourite on your own post,
 *   - writing a comment,
 *   - uploading a post.
 *
 * Dislikes / downvotes earn NOTHING — neither for giving one nor for
 * receiving one. They are deliberately absent from `POINT_RULES`:
 * `pointsForAction("dislike")` (and every other unknown action) is 0.
 *
 * Why these numbers (slow fill, no instant Premium):
 *   - The per-action values are small (1–15). Giving likes/favourites is
 *     cheap social feedback (1 pt), a comment is a small text contribution
 *     (2 pts), an upload is the main contribution (15 pts) and a received
 *     favourite is the strongest signal (2 pts).
 *   - Every action has a daily cap, and there is one global daily cap on
 *     top (see `MAX_POINTS_PER_DAY`). Even a maximally active day — 2 paid
 *     uploads, 10 comments, 10 likes and 10 favourites given, plus a popular
 *     post being liked/favourited — stops at 100 points. Caps are multiples
 *     of the action value, so awards are always full-or-nothing: a ledger
 *     row for an action always carries exactly `POINT_RULES[action].points`.
 *   - There is intentionally NO lifetime cap: saving points up over weeks
 *     is the point of the system. Anti-farming comes from the daily caps
 *     plus the lifetime idempotency keys (see the `*PointKey` builders) —
 *     unlike/re-like cycles can never pay twice for the same pair.
 *   - Liking/favouriting your OWN post earns nothing (neither the "given"
 *     nor the "received" side), otherwise self-farming would be trivial.
 *
 * The price of a Premium day in points is a 7.1-release decision and is NOT
 * fixed here. `redeemPointsForPremiumDays` is a pure quote helper only —
 * it books nothing.
 *
 * "Today" for caps is the UTC calendar day (`startOfUtcDay`): server-side,
 * timezone-independent and identical for every user. The FAQ/settings UI
 * (later step) should phrase the reset as "per day" without a timezone
 * promise, or localize it explicitly.
 */

/** Actions that can earn points. Dislikes/downvotes are not in this list. */
export const PREMIUM_POINT_ACTIONS = [
  "comment",
  "upload",
  "like_given",
  "favorite_given",
  "like_received",
  "favorite_received",
] as const;

export type PremiumPointAction = (typeof PREMIUM_POINT_ACTIONS)[number];

/** Ledger action for spending points (7.1 release). */
export const PREMIUM_REDEEM_ACTION = "premium_redeem" as const;

/** Ledger action for spending points on a Premium gift (username or link). */
export const PREMIUM_GIFT_ACTION = "premium_gift" as const;

/** Every action that may appear in the ledger (earn + spend). */
export const PREMIUM_POINT_LEDGER_ACTIONS = [
  ...PREMIUM_POINT_ACTIONS,
  PREMIUM_REDEEM_ACTION,
  PREMIUM_GIFT_ACTION,
] as const;

export type PremiumPointLedgerAction =
  (typeof PREMIUM_POINT_LEDGER_ACTIONS)[number];

export interface PremiumPointRule {
  /** Points credited for one successful action (always awarded in full). */
  points: number;
  /** Max points that may be earned with this action per UTC day. */
  dailyCapPoints: number;
  /** Short English label for FAQ/settings/API display. */
  label: string;
  /** Why the value is what it is (also the FAQ source text). */
  description: string;
}

/**
 * The earning table. Daily caps are exact multiples of `points`, so an
 * award is either the full rule value or nothing at all.
 */
export const POINT_RULES: Record<PremiumPointAction, PremiumPointRule> = {
  comment: {
    points: 2,
    dailyCapPoints: 20, // 10 comments/day
    label: "Comment",
    description: "Earn 2 points for each comment you write (max 20 points per day).",
  },
  upload: {
    points: 15,
    dailyCapPoints: 30, // 2 uploads/day
    label: "Upload",
    description: "Earn 15 points for each upload you publish (max 30 points per day).",
  },
  like_given: {
    points: 1,
    dailyCapPoints: 10, // 10 likes/day
    label: "Like given",
    description: "Earn 1 point for each post you like (max 10 points per day).",
  },
  favorite_given: {
    points: 1,
    dailyCapPoints: 10, // 10 favourites/day
    label: "Favorite given",
    description: "Earn 1 point for each post you favorite (max 10 points per day).",
  },
  like_received: {
    points: 1,
    dailyCapPoints: 50, // 50 received likes/day
    label: "Like received",
    description: "Earn 1 point for each like on your own post (max 50 points per day).",
  },
  favorite_received: {
    points: 2,
    dailyCapPoints: 40, // 20 received favourites/day
    label: "Favorite received",
    description:
      "Earn 2 points for each favorite on your own post (max 40 points per day).",
  },
};

/**
 * Global daily earning cap across all actions. The per-action caps sum to
 * 160, so this cap is what stops one exceptional day (e.g. a viral post plus
 * heavy own activity) from filling the balance instantly.
 */
export const MAX_POINTS_PER_DAY = 100;

export function isPremiumPointAction(
  action: unknown,
): action is PremiumPointAction {
  return (
    typeof action === "string" &&
    (PREMIUM_POINT_ACTIONS as readonly string[]).includes(action)
  );
}

export interface PointEarnContext {
  /** True when the actor acts on their own content (self-like, self-favorite, ...). */
  isSelfAction?: boolean;
  /** Points already earned today (UTC) with this exact action. */
  earnedForActionToday?: number;
  /** Points already earned today (UTC) across all earning actions. */
  earnedTotalToday?: number;
}

function nonNegativePoints(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

/**
 * Nominal points for one action. Returns 0 for dislikes/downvotes, unknown
 * actions and self-actions — those simply never earn.
 */
export function pointsForAction(
  action: string,
  context: { isSelfAction?: boolean } = {},
): number {
  if (context.isSelfAction === true) return 0;
  if (!isPremiumPointAction(action)) return 0;
  return POINT_RULES[action].points;
}

/**
 * Whether one more full award for `action` still fits today's caps.
 * Full-or-nothing: if only part of the rule value would fit, this is false.
 */
export function canEarnToday(
  action: string,
  context: PointEarnContext = {},
): boolean {
  const points = pointsForAction(action, context);
  if (points <= 0) return false;
  if (!isPremiumPointAction(action)) return false;

  const earnedForAction = nonNegativePoints(context.earnedForActionToday);
  const earnedTotal = nonNegativePoints(context.earnedTotalToday);

  return (
    earnedForAction + points <= POINT_RULES[action].dailyCapPoints &&
    earnedTotal + points <= MAX_POINTS_PER_DAY
  );
}

/**
 * How many more points could still be earned today for `action` — the
 * smaller of the remaining action cap and the remaining global cap,
 * clamped at 0 (and at the action's own value: one action never pays more
 * than its rule value). Note awards are full-or-nothing, so a remaining
 * headroom below the rule value means `canEarnToday` is already false.
 */
export function remainingPointsToday(
  action: string,
  context: PointEarnContext = {},
): number {
  const points = pointsForAction(action, context);
  if (points <= 0 || !isPremiumPointAction(action)) return 0;

  const actionRemaining =
    POINT_RULES[action].dailyCapPoints -
    nonNegativePoints(context.earnedForActionToday);
  const globalRemaining =
    MAX_POINTS_PER_DAY - nonNegativePoints(context.earnedTotalToday);

  return Math.max(0, Math.min(points, actionRemaining, globalRemaining));
}

/** Start (00:00:00.000 UTC) of the UTC day containing `input` (default: now). */
export function startOfUtcDay(input: Date | number = Date.now()): Date {
  const date = input instanceof Date ? new Date(input) : new Date(input);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** `YYYY-MM-DD` (UTC) — used in day-scoped contexts and tests. */
export function utcDayKey(input: Date | number = Date.now()): string {
  return startOfUtcDay(input).toISOString().slice(0, 10);
}

function idPart(value: string | number): string {
  return String(value).trim();
}

/**
 * Idempotency keys for ledger rows. Built from the entity/action identity,
 * never from the request — a retry of the same mutation rebuilds the same
 * key and the unique index turns the second booking into a no-op.
 *
 * Like/favorite keys are deliberately NOT day-scoped (no `:day` suffix):
 * the like/favorite routes already refuse duplicates while the like exists,
 * and a lifetime key also blocks the unlike→re-like-next-day farming loop.
 * The daily caps are enforced separately against the ledger, not via keys.
 */
export function commentPointKey(commentId: string): string {
  return `comment:${idPart(commentId)}`;
}

export function uploadPointKey(postId: string | number): string {
  return `upload:${idPart(postId)}`;
}

export function likeGivenPointKey(postId: string, actorId: string): string {
  return `like-given:${idPart(postId)}:${idPart(actorId)}`;
}

export function likeReceivedPointKey(
  postId: string,
  actorId: string,
  recipientId?: string | null,
): string {
  const base = `like-received:${idPart(postId)}:${idPart(actorId)}`;
  return recipientId ? `${base}:${idPart(recipientId)}` : base;
}

export function favoriteGivenPointKey(postId: string, actorId: string): string {
  return `favorite-given:${idPart(postId)}:${idPart(actorId)}`;
}

export function favoriteReceivedPointKey(
  postId: string,
  actorId: string,
  recipientId?: string | null,
): string {
  const base = `favorite-received:${idPart(postId)}:${idPart(actorId)}`;
  return recipientId ? `${base}:${idPart(recipientId)}` : base;
}

export interface RedeemQuote {
  days: number;
  costPerDay: number;
  totalCost: number;
  balance: number;
  remainingBalance: number;
  affordable: boolean;
}

/**
 * Redemption price (7.1): 250 points buy one Premium day. At the 100/day cap a
 * fully active day earns 2.5 Premium days; a casual day (~40 points) earns one
 * Premium day in roughly a week. Deliberately slow - points are a way to earn
 * Premium by activity, not a replacement for paying.
 */
export const PREMIUM_POINT_COST_PER_DAY = 250;

/** Days that can be redeemed in one booking. */
export const PREMIUM_REDEEM_ALLOWED_DAYS = [1, 7, 30] as const;
export type PremiumRedeemDays = (typeof PREMIUM_REDEEM_ALLOWED_DAYS)[number];

export function isPremiumRedeemDays(
  value: unknown,
): value is PremiumRedeemDays {
  return (
    typeof value === "number" &&
    (PREMIUM_REDEEM_ALLOWED_DAYS as readonly number[]).includes(value)
  );
}

/**
 * Pure quote for redeeming points for Premium days. The booking itself lives
 * in `premium-points-server.ts` (`redeemPointsForPremium`).
 *
 * Returns `null` for invalid input (non-positive or non-integer days,
 * non-positive cost, non-finite/negative balance).
 */
export function redeemPointsForPremiumDays(
  balance: number,
  days: number,
  costPerDay: number,
): RedeemQuote | null {
  if (!Number.isFinite(balance) || balance < 0) return null;
  if (!Number.isInteger(days) || days <= 0) return null;
  if (!Number.isFinite(costPerDay) || costPerDay <= 0) return null;

  const wholeBalance = Math.floor(balance);
  const totalCost = days * costPerDay;
  return {
    days,
    costPerDay,
    totalCost,
    balance: wholeBalance,
    remainingBalance: wholeBalance - totalCost,
    affordable: wholeBalance >= totalCost,
  };
}

/** How many full Premium days the balance can currently pay for. */
export function maxAffordablePremiumDays(
  balance: number,
  costPerDay: number = PREMIUM_POINT_COST_PER_DAY,
): number {
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  if (!Number.isFinite(costPerDay) || costPerDay <= 0) return 0;
  return Math.floor(Math.floor(balance) / costPerDay);
}

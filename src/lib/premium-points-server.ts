import mongoose from "mongoose";
import PremiumPointTransaction from "@/models/PremiumPointTransaction";
import User from "@/models/User";
import {
  premiumBonusMs,
  premiumEffectiveEndDate,
} from "@/lib/premium-entitlement";
import {
  canEarnToday,
  pointsForAction,
  PREMIUM_POINT_COST_PER_DAY,
  PREMIUM_REDEEM_ACTION,
  redeemPointsForPremiumDays,
  startOfUtcDay,
  type PremiumPointAction,
  type PremiumRedeemDays,
} from "@/lib/premium-points";

/**
 * DB-backed premium-points ledger access (server only).
 *
 * `awardPoints` is strictly best-effort: points must NEVER fail the action
 * that earned them (like, favourite, comment, upload). It therefore catches
 * everything, logs, and reports `{ awarded: false, reason }` — callers still
 * use `await awardPoints(...).catch(log)` as a second line of defence.
 *
 * Guarantees:
 *   - Idempotency is atomic: the unique `idempotencyKey` index makes a
 *     duplicate booking impossible, even for concurrent retries (the loser
 *     gets a duplicate-key error and is reported as `duplicate`).
 *   - Caps are check-then-insert: today's earnings are summed from the
 *     ledger, then the pure `canEarnToday` rule decides. Two truly
 *     concurrent awards for DIFFERENT events can both pass that read and
 *     overshoot a daily cap slightly; there is no cross-document lock to
 *     take in a ledger-only design. The unique key closes the dangerous
 *     case (same event twice), and the overshoot is bounded by the number
 *     of in-flight requests at points worth 1–15 each — acceptable while
 *     nothing can be redeemed yet. Revisit if/when redemption ships.
 *   - Indexes are ensured lazily once per process (best-effort): this
 *     project runs with `autoIndex: false` and the central registry in
 *     `ensureIndexes.ts` does not list this collection yet, so without
 *     this the unique key would not be enforced on a fresh database.
 */

export interface AwardPointsRelated {
  relatedType?: "post" | "comment" | null;
  /** Post (ObjectId or numeric id) or comment id; stored as a string. */
  relatedId?: string | number | null;
  /**
   * The user who performed the action. For `*_received` awards this is the
   * post author-facing counterparty: when it equals the recipient
   * (`userId`), the award is treated as a self-action and skipped.
   */
  actorId?: string | null;
}

export interface AwardPointsOptions {
  /**
   * Explicit self-action flag (e.g. liking your own post — neither the
   * given nor the received side earns). Auto-detected for `*_received`
   * when `related.actorId === userId`.
   */
  isSelfAction?: boolean;
}

export type AwardPointsReason =
  | "invalid_user"
  | "invalid_key"
  | "unknown_action"
  | "self_action"
  | "duplicate"
  | "cap_reached"
  | "error";

export interface AwardPointsResult {
  awarded: boolean;
  /** Points actually credited (the full rule value, or 0). */
  points: number;
  reason?: AwardPointsReason;
  transactionId?: string;
}

export interface PremiumPointTransactionView {
  id: string;
  action: string;
  points: number;
  relatedType: string | null;
  relatedId: string | null;
  /** ISO string. */
  createdAt: string;
}

export interface PremiumPointsSummary {
  balance: number;
  /** Gross points earned today (UTC), positive earning rows only. */
  earnedToday: number;
  earnedTodayByAction: Partial<Record<PremiumPointAction, number>>;
  transactions: PremiumPointTransactionView[];
}

const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TRANSACTION_LIMIT = 20;
const MAX_TRANSACTION_LIMIT = 100;

let indexesPromise: Promise<void> | null = null;

/** Create the ledger indexes once per process; failures are logged, not thrown. */
function ensurePointIndexesOnce(): Promise<void> {
  if (!indexesPromise) {
    indexesPromise = PremiumPointTransaction.createIndexes()
      .then(() => undefined)
      .catch((error) => {
        console.warn(
          "⚠️ Could not ensure premium-points indexes:",
          error instanceof Error ? error.message : "Unknown error",
        );
        // Allow a later call to retry instead of caching the failure forever.
        indexesPromise = null;
      });
  }
  return indexesPromise;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}

interface EarnedTodayRow {
  _id: string;
  total: number;
}

/** Positive earning rows grouped by action since `dayStart` (UTC). */
async function earnedTodayByAction(
  userObjectId: mongoose.Types.ObjectId,
  dayStart: Date,
): Promise<EarnedTodayRow[]> {
  return PremiumPointTransaction.aggregate<EarnedTodayRow>([
    {
      $match: {
        userId: userObjectId,
        createdAt: { $gte: dayStart },
        points: { $gt: 0 },
      },
    },
    { $group: { _id: "$action", total: { $sum: "$points" } } },
  ]);
}

/**
 * Credit `pointsForAction(action)` to a user, once per `idempotencyKey`,
 * subject to the daily caps. Never throws.
 */
export async function awardPoints(
  userId: string,
  action: string,
  related: AwardPointsRelated = {},
  idempotencyKey?: string,
  options: AwardPointsOptions = {},
): Promise<AwardPointsResult> {
  try {
    const userIdString = typeof userId === "string" ? userId.trim() : "";
    if (!mongoose.isValidObjectId(userIdString)) {
      return { awarded: false, points: 0, reason: "invalid_user" };
    }

    const key = typeof idempotencyKey === "string" ? idempotencyKey.trim() : "";
    if (!key || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      return { awarded: false, points: 0, reason: "invalid_key" };
    }

    const actorId =
      typeof related.actorId === "string" ? related.actorId.trim() : "";
    const isReceivedAction = action.endsWith("_received");
    const isSelfAction =
      options.isSelfAction === true ||
      (isReceivedAction && !!actorId && actorId === userIdString);

    const points = pointsForAction(action, { isSelfAction });
    if (points <= 0) {
      return {
        awarded: false,
        points: 0,
        reason: isSelfAction ? "self_action" : "unknown_action",
      };
    }

    await ensurePointIndexesOnce();

    // Fast path for the common retry case (the unique index below is the
    // actual guarantee; this only picks the correct reason).
    const existing = await PremiumPointTransaction.findOne({
      idempotencyKey: key,
    })
      .select("_id")
      .lean();
    if (existing) {
      return { awarded: false, points: 0, reason: "duplicate" };
    }

    const userObjectId = new mongoose.Types.ObjectId(userIdString);
    const rows = await earnedTodayByAction(userObjectId, startOfUtcDay());
    const earnedForAction =
      rows.find((row) => row._id === action)?.total ?? 0;
    const earnedTotal = rows.reduce((sum, row) => sum + row.total, 0);

    if (
      !canEarnToday(action, {
        isSelfAction,
        earnedForActionToday: earnedForAction,
        earnedTotalToday: earnedTotal,
      })
    ) {
      return { awarded: false, points: 0, reason: "cap_reached" };
    }

    const created = await PremiumPointTransaction.create({
      userId: userObjectId,
      action,
      points,
      relatedType: related.relatedType ?? null,
      relatedId:
        related.relatedId !== null && related.relatedId !== undefined
          ? String(related.relatedId)
          : null,
      idempotencyKey: key,
    });

    return {
      awarded: true,
      points,
      transactionId: created._id.toString(),
    };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return { awarded: false, points: 0, reason: "duplicate" };
    }
    console.warn(
      "⚠️ Premium points award failed (best-effort, the action itself is unaffected):",
      error instanceof Error ? error.message : "Unknown error",
    );
    return { awarded: false, points: 0, reason: "error" };
  }
}

/** Current balance: sum of every ledger row for the user (0 when none/invalid). */
export async function getPointsBalance(userId: string): Promise<number> {
  const userIdString = typeof userId === "string" ? userId.trim() : "";
  if (!mongoose.isValidObjectId(userIdString)) return 0;

  await ensurePointIndexesOnce();

  const rows = await PremiumPointTransaction.aggregate<{
    _id: null;
    balance: number;
  }>([
    {
      $match: {
        userId: new mongoose.Types.ObjectId(userIdString),
      },
    },
    { $group: { _id: null, balance: { $sum: "$points" } } },
  ]);
  return rows[0]?.balance ?? 0;
}

/**
 * Balance + today's earnings + the newest transactions for one user.
 * Invalid user ids yield the empty summary instead of throwing.
 */
export async function getPointsSummary(
  userId: string,
  options: { limit?: number; now?: Date | number } = {},
): Promise<PremiumPointsSummary> {
  const empty: PremiumPointsSummary = {
    balance: 0,
    earnedToday: 0,
    earnedTodayByAction: {},
    transactions: [],
  };

  const userIdString = typeof userId === "string" ? userId.trim() : "";
  if (!mongoose.isValidObjectId(userIdString)) return empty;

  await ensurePointIndexesOnce();

  const limit =
    typeof options.limit === "number" && Number.isFinite(options.limit)
      ? Math.min(
          MAX_TRANSACTION_LIMIT,
          Math.max(1, Math.floor(options.limit)),
        )
      : DEFAULT_TRANSACTION_LIMIT;

  const userObjectId = new mongoose.Types.ObjectId(userIdString);
  const dayStart = startOfUtcDay(options.now ?? Date.now());

  const [balanceRows, earnedRows, transactions] = await Promise.all([
    PremiumPointTransaction.aggregate<{ _id: null; balance: number }>([
      { $match: { userId: userObjectId } },
      { $group: { _id: null, balance: { $sum: "$points" } } },
    ]),
    earnedTodayByAction(userObjectId, dayStart),
    PremiumPointTransaction.find({ userId: userObjectId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select("action points relatedType relatedId createdAt")
      .lean(),
  ]);

  const earnedTodayByActionMap: Partial<
    Record<PremiumPointAction, number>
  > = {};
  let earnedToday = 0;
  for (const row of earnedRows) {
    earnedToday += row.total;
    earnedTodayByActionMap[row._id as PremiumPointAction] = row.total;
  }

  return {
    balance: balanceRows[0]?.balance ?? 0,
    earnedToday,
    earnedTodayByAction: earnedTodayByActionMap,
    transactions: transactions.map((transaction) => ({
      id: transaction._id.toString(),
      action: transaction.action,
      points: transaction.points,
      relatedType: transaction.relatedType ?? null,
      relatedId: transaction.relatedId ?? null,
      createdAt:
        transaction.createdAt instanceof Date
          ? transaction.createdAt.toISOString()
          : new Date(transaction.createdAt).toISOString(),
    })),
  };
}


/* ------------------------------------------------------------------ */
/* Redemption: points -> Premium days (7.1)                            */
/* ------------------------------------------------------------------ */

export interface RedeemPointsResult {
  ok: boolean;
  reason?: "invalid_days" | "invalid_request" | "insufficient_points" | "user_not_found" | "user_banned" | "error";
  days?: PremiumRedeemDays;
  totalCost?: number;
  balanceAfter?: number;
  /** ISO end date of the extended Premium period. */
  endDate?: string | null;
  /** True when this requestId had already redeemed (idempotent retry). */
  duplicate?: boolean;
}

// One in-flight redemption per user (single-process pm2 fork). The unique
// idempotency key is the cross-restart guard; the lock only closes the
// check-then-book race between two concurrent clicks.
const redeemLocks = new Map<string, Promise<void>>();

export async function withPremiumPointsLock<T>(
  userId: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = redeemLocks.get(userId) ?? Promise.resolve();
  let release!: () => void;
  const acquired = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chain = previous.then(() => acquired);
  redeemLocks.set(userId, chain);
  await previous.catch(() => undefined);
  try {
    return await run();
  } finally {
    release();
    if (redeemLocks.get(userId) === chain) redeemLocks.delete(userId);
  }
}

export async function redeemPointsForPremium(
  userId: string,
  days: PremiumRedeemDays,
  requestId: string,
): Promise<RedeemPointsResult> {
  const uid = typeof userId === "string" ? userId.trim() : "";
  const rid = typeof requestId === "string" ? requestId.trim() : "";
  if (!uid) return { ok: false, reason: "invalid_request" };
  if (!rid || rid.length > 80) return { ok: false, reason: "invalid_request" };

  const idempotencyKey = `redeem:${uid}:${rid}`;

  try {
    return await withPremiumPointsLock(uid, async () => {
      const existing = await PremiumPointTransaction.findOne({ idempotencyKey })
        .select("_id points")
        .lean();
      if (existing) {
        const user = await User.findById(uid).select("premium").lean();
        const balanceAfter = await getPointsBalance(uid);
        const effectiveEnd = premiumEffectiveEndDate(
          (user as { premium?: { endDate?: Date; bonusMs?: number } | null } | null)?.premium,
        );
        return {
          ok: true,
          duplicate: true,
          days,
          totalCost: Math.abs(existing.points),
          balanceAfter,
          endDate: effectiveEnd ? effectiveEnd.toISOString() : null,
        };
      }

      const balance = await getPointsBalance(uid);
      const quote = redeemPointsForPremiumDays(
        balance,
        days,
        PREMIUM_POINT_COST_PER_DAY,
      );
      if (!quote) return { ok: false, reason: "invalid_days" };
      if (!quote.affordable) return { ok: false, reason: "insufficient_points" };

      const user = await User.findById(uid);
      if (!user) return { ok: false, reason: "user_not_found" };
      if (user.role === "banned") return { ok: false, reason: "user_banned" };

      // Book first (unique key makes retries safe), then extend Premium. If
      // the extension fails, the ledger row is removed again (compensation),
      // so a failed redeem never burns points.
      let bookedId: mongoose.Types.ObjectId | null = null;
      try {
        const booked = await PremiumPointTransaction.create({
          userId: uid,
          action: PREMIUM_REDEEM_ACTION,
          points: -quote.totalCost,
          relatedType: null,
          relatedId: null,
          idempotencyKey,
        });
        bookedId = booked._id;

        const now = new Date();
        const previous =
          (user.premium as any)?.toObject?.() ?? user.premium ?? {};
        const currentEnd = previous.endDate
          ? new Date(previous.endDate)
          : null;
        const stripePeriodRunning = Boolean(
          previous.subscriptionId &&
            currentEnd &&
            currentEnd.getTime() > now.getTime(),
        );
        const effectiveCurrent = premiumEffectiveEndDate(previous);
        const accessRunning = Boolean(
          effectiveCurrent && effectiveCurrent.getTime() > now.getTime(),
        );

        let effectiveEnd: Date;
        let nextPremium: Record<string, any>;
        if (stripePeriodRunning) {
          // Running Stripe subscription: stack the days as a bonus on top of
          // the Stripe period so renewal/update events cannot overwrite them.
          const bonusMs = premiumBonusMs(previous.bonusMs) + days * DAY_MS;
          nextPremium = {
            ...previous,
            isActive: true,
            startDate: previous.startDate ?? now,
            bonusMs,
          };
          effectiveEnd = new Date(currentEnd!.getTime() + bonusMs);
        } else {
          const base = accessRunning ? effectiveCurrent! : now;
          const newEnd = new Date(base.getTime() + days * DAY_MS);
          nextPremium = {
            ...previous,
            isActive: true,
            bonusMs: 0,
            startDate: accessRunning
              ? (previous.startDate ?? now)
              : now,
            endDate: newEnd,
          };
          effectiveEnd = newEnd;
        }

        // Match paid purchases: an active points grant carries the premium
        // role for non-staff accounts (effective expiry comes from endDate
        // plus any stacked bonusMs).
        if (!["admin", "moderator", "banned"].includes(String(user.role || ""))) {
          user.role = "premium";
        }
        user.premium = nextPremium as any;
        await user.save();

        return {
          ok: true,
          days,
          totalCost: quote.totalCost,
          balanceAfter: quote.remainingBalance,
          endDate: effectiveEnd.toISOString(),
        };
      } catch (error) {
        if (bookedId) {
          await PremiumPointTransaction.deleteOne({ _id: bookedId }).catch(() => undefined);
        }
        throw error;
      }
    });
  } catch (error) {
    console.error("Premium points redemption failed:", error);
    return { ok: false, reason: "error" };
  }
}

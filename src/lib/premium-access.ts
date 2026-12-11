import User from "@/models/User";

/**
 * Structural subset of a user document that decides premium access.
 * Kept loose on purpose so both `lean()` results (plain objects) and
 * hydrated documents can be passed in.
 */
export interface PremiumAccessUser {
  role?: string | null;
  isPremium?: boolean | null;
  premium?: {
    isActive?: boolean | null;
    endDate?: Date | string | number | null;
  } | null;
}

/** Staff (admin / moderator) is treated as premium everywhere. */
export function isStaffRole(role?: string | null): boolean {
  return role === "admin" || role === "moderator";
}

/**
 * A banned account never holds premium access, whatever billing state is
 * left on the document. Paying does not lift a ban - the Stripe webhook and
 * the Monero review queue both refuse to grant premium to a banned user - so
 * the entitlement predicate must agree instead of trusting a stale
 * `premium.isActive` left over from before the ban.
 */
export function isBannedRole(role?: string | null): boolean {
  return role === "banned";
}

/**
 * Normalise `premium.endDate` into a comparable timestamp.
 *
 * `present: false` means the account has no paid period on record (legacy
 * grant). `present: true` with `time: null` means the stored value cannot be
 * parsed, which is treated as expired further down (fail closed).
 */
function premiumEndTime(
  endDate?: Date | string | number | null,
): { present: boolean; time: number | null } {
  if (endDate === null || endDate === undefined || endDate === "") {
    return { present: false, time: null };
  }
  const time =
    endDate instanceof Date
      ? endDate.getTime()
      : new Date(endDate).getTime();
  return { present: true, time: Number.isFinite(time) ? time : null };
}

/**
 * SINGLE SOURCE OF TRUTH for premium entitlement.
 *
 * Rules (pure - never touches the database):
 *  - admin / moderator always pass, unconditionally;
 *  - a banned account never passes, whatever billing state is left on it;
 *  - a paid subscription only counts while `premium.isActive === true` AND
 *    (`endDate` is missing OR `endDate` is in the future);
 *  - an `endDate` in the past revokes premium even if a stale role or
 *    `isActive` flag says otherwise (missed cancellation webhook case);
 *  - legacy grants (`role === "premium"` or the old `isPremium` flag without
 *    any paid period recorded) keep working, but only while no `endDate`
 *    exists. As soon as a period is on record, `endDate` governs.
 */
export function isEffectivePremium(
  user: PremiumAccessUser | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!user) return false;

  // Staff keeps access regardless of billing state.
  if (isStaffRole(user.role)) return true;

  // A ban is never lifted by a leftover premium flag.
  if (isBannedRole(user.role)) return false;

  const { present, time } = premiumEndTime(user.premium?.endDate);

  // An unparsable end date must not be read as "never expires".
  if (present && time === null) return false;

  // Expired period: no premium, whatever the role or isActive flag says.
  if (present && time !== null && time <= now) return false;

  if (user.premium?.isActive === true) {
    // endDate is missing (lifetime/manual grant) or still in the future.
    return true;
  }

  // Legacy grants without a paid period attached to the account.
  if (!present && (user.role === "premium" || user.isPremium === true)) {
    return true;
  }

  return false;
}

/**
 * Single source of truth for "does this user have premium-level access?".
 * Used by pool limits, tag-favorite limits, private pools and tag categories.
 * Staff (admin / moderator) is treated as premium everywhere.
 */
export async function isPremiumUser(userId: string | null): Promise<boolean> {
  if (!userId) return false;
  try {
    const user = await User.findById(userId)
      .select("role isPremium premium")
      .lean();
    if (!user) return false;
    return isEffectivePremium(user as PremiumAccessUser);
  } catch (error) {
    console.warn(
      "⚠️ Error checking premium status:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return false;
  }
}

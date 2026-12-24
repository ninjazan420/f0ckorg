import User from "@/models/User";
import {
  isEffectivePremium,
  type PremiumAccessUser,
} from "@/lib/premium-entitlement";

/**
 * Premium entitlement + the DB-backed lookup.
 *
 * The pure predicate lives in `premium-entitlement.ts` (no Mongoose import, so
 * client code such as the avatar policy can share it). It is re-exported here
 * so every existing server import of `@/lib/premium-access` keeps working.
 */
export {
  isBannedRole,
  isEffectivePremium,
  isStaffRole,
  premiumBonusMs,
  premiumEffectiveEnd,
  premiumEffectiveEndDate,
  premiumEndTime,
} from "@/lib/premium-entitlement";
export type { PremiumAccessUser } from "@/lib/premium-entitlement";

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

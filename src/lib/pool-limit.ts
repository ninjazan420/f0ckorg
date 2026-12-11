import Pool from "@/models/Pool";
import { isPremiumUser } from "@/lib/premium-access";
import { PREMIUM_TIERS } from "@/lib/stripe";

export const FREE_POOL_LIMIT = PREMIUM_TIERS.free.maxPools;
export const PRIVATE_POOL_REQUIRES_PREMIUM = true;

export interface PoolLimitResult {
  allowed: boolean;
  currentCount: number;
  limit: number;
  reason?: string;
}

/**
 * Check if a user can create a new pool.
 * Premium (and staff) users can create unlimited pools.
 * Free users are limited to FREE_POOL_LIMIT pools.
 */
export async function checkPoolLimit(
  userId: string | null,
): Promise<PoolLimitResult> {
  // Premium users bypass the pool limit
  if (await isPremiumUser(userId)) {
    return { allowed: true, currentCount: 0, limit: -1 }; // -1 = unlimited
  }

  if (!userId) {
    return {
      allowed: false,
      currentCount: 0,
      limit: FREE_POOL_LIMIT,
      reason: "You must be logged in to create pools.",
    };
  }

  try {
    const poolCount = await Pool.countDocuments({ creator: userId });

    if (poolCount >= FREE_POOL_LIMIT) {
      return {
        allowed: false,
        currentCount: poolCount,
        limit: FREE_POOL_LIMIT,
        reason: `You have reached the maximum of ${FREE_POOL_LIMIT} pools. Upgrade to Premium for unlimited pools!`,
      };
    }

    return {
      allowed: true,
      currentCount: poolCount,
      limit: FREE_POOL_LIMIT,
    };
  } catch (error) {
    console.error("Error checking pool limit:", error);
    return {
      allowed: false,
      currentCount: 0,
      limit: FREE_POOL_LIMIT,
      reason: "Error checking pool limit. Please try again.",
    };
  }
}

/**
 * Check if a user may create / own a private pool.
 * Private pools are a Premium feature (staff included via isPremiumUser).
 * Enforced in POST /api/pools and PUT /api/pools/[id].
 */
export async function canCreatePrivatePool(
  userId: string | null,
): Promise<boolean> {
  return isPremiumUser(userId);
}

import User from "@/models/User";
import { isPremiumUser } from "@/lib/premium-access";
import { PREMIUM_TIERS } from "@/lib/stripe";

export const FREE_TAG_FAVORITE_LIMIT = PREMIUM_TIERS.free.maxTagFavorites;

export interface TagLimitResult {
  allowed: boolean;
  currentCount: number;
  limit: number;
  reason?: string;
}

/**
 * Check if a user can add more tag favorites.
 * Premium (and staff) users can have unlimited tag favorites.
 * Free users are limited to FREE_TAG_FAVORITE_LIMIT tag favorites.
 */
export async function checkTagFavoriteLimit(
  userId: string | null,
): Promise<TagLimitResult> {
  // Premium users bypass the tag favorite limit
  if (await isPremiumUser(userId)) {
    return { allowed: true, currentCount: 0, limit: -1 }; // -1 = unlimited
  }

  if (!userId) {
    return {
      allowed: false,
      currentCount: 0,
      limit: FREE_TAG_FAVORITE_LIMIT,
      reason: "You must be logged in to favorite tags.",
    };
  }

  try {
    const user = await User.findById(userId).select("tags").lean();
    const tagCount = user?.tags?.length || 0;

    if (tagCount >= FREE_TAG_FAVORITE_LIMIT) {
      return {
        allowed: false,
        currentCount: tagCount,
        limit: FREE_TAG_FAVORITE_LIMIT,
        reason: `You have reached the maximum of ${FREE_TAG_FAVORITE_LIMIT} tag favorites. Upgrade to Premium for unlimited favorites!`,
      };
    }

    return {
      allowed: true,
      currentCount: tagCount,
      limit: FREE_TAG_FAVORITE_LIMIT,
    };
  } catch (error) {
    console.error("Error checking tag favorite limit:", error);
    return {
      allowed: false,
      currentCount: 0,
      limit: FREE_TAG_FAVORITE_LIMIT,
      reason: "Error checking tag favorite limit. Please try again.",
    };
  }
}

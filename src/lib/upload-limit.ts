import { isEffectivePremium, type PremiumAccessUser } from "@/lib/premium-access";

const UPLOAD_LIMIT_PER_HOUR = 20;
const CLEANUP_INTERVAL = 60 * 1000;

const userUploads = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [key, value] of userUploads) {
    if (value.resetAt < now) {
      userUploads.delete(key);
    }
  }
}, CLEANUP_INTERVAL);

/**
 * Check if a user has premium status (premium, admin, or moderator role).
 * Premium users bypass the upload limit.
 *
 * Expiry is decided by the shared `isEffectivePremium` predicate so a lapsed
 * subscription (past `premium.endDate`) no longer bypasses the limit.
 */
async function isPremiumUser(userId: string | null): Promise<boolean> {
  if (!userId) return false;
  try {
    const User = (await import("@/models/User")).default;
    const user = await User.findById(userId).select("role isPremium premium").lean();
    if (!user) return false;
    return isEffectivePremium(user as PremiumAccessUser);
  } catch (error) {
    console.warn("⚠️ Error checking premium status:", error instanceof Error ? error.message : "Unknown error");
    return false;
  }
}

export async function checkUploadLimit(
  userId: string | null,
): Promise<{ allowed: boolean; reason?: string }> {
  // Premium users bypass the upload limit
  if (await isPremiumUser(userId)) {
    return { allowed: true };
  }

  const now = Date.now();
  const key = userId || "anonymous";

  let entry = userUploads.get(key);

  if (!entry || entry.resetAt < now) {
    entry = { count: 0, resetAt: now + 3600000 };
    userUploads.set(key, entry);
  }

  if (entry.count >= UPLOAD_LIMIT_PER_HOUR) {
    const resetMinutes = Math.ceil((entry.resetAt - now) / 60000);
    return {
      allowed: false,
      reason: `Upload limit exceeded. Try again in ${resetMinutes} minute(s).`,
    };
  }

  entry.count++;

  return { allowed: true };
}

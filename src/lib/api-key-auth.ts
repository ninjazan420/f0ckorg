import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import ApiKey from "@/models/ApiKey";
import User from "@/models/User";
import { isEffectivePremium } from "@/lib/premium-entitlement";

const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

const TIER_RATE_LIMITS: Record<string, number> = {
  free: 30,
  basic: 200,
  pro: 1000,
  enterprise: 5000,
};

function checkRateLimit(key: string, limit: number): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;

  const entry = rateLimitStore.get(key);
  if (!entry || entry.resetTime < now) {
    rateLimitStore.set(key, { count: 1, resetTime: now + windowMs });
    return { allowed: true, retryAfter: 0 };
  }

  entry.count++;
  if (entry.count > limit) {
    const retryAfter = Math.ceil((entry.resetTime - now) / 1000);
    return { allowed: false, retryAfter };
  }

  return { allowed: true, retryAfter: 0 };
}

function cleanupOldEntries() {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (entry.resetTime < now) {
      rateLimitStore.delete(key);
    }
  }
}

export interface ApiKeyAuthResult {
  authenticated: boolean;
  userId?: string;
  tier?: string;
  rateLimit?: number;
  /** Role of the owning user, so API-key callers can pass role checks. */
  role?: string;
  /** Scope of the key: "read" keys may never mutate state. */
  scope?: "read" | "full";
  error?: string;
  retryAfter?: number;
}

export async function validateApiKey(request: NextRequest): Promise<ApiKeyAuthResult> {
  const apiKeyHeader = request.headers.get("x-api-key");
  if (!apiKeyHeader) {
    return { authenticated: false, error: "No API key provided" };
  }

  try {
    await dbConnect();

    const keyHash = (ApiKey as any).hashKey(apiKeyHeader);
    const apiKey = await ApiKey.findOne({ keyHash, isActive: true }).lean();

    if (!apiKey) {
      return { authenticated: false, error: "Invalid API key" };
    }

    if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) {
      return { authenticated: false, error: "API key has expired" };
    }

    const user = await User.findById(apiKey.userId).lean();
    if (!user) {
      return { authenticated: false, error: "User not found" };
    }

    const tier =
      user.role === "admin" || user.role === "moderator"
        ? "enterprise"
        : !isEffectivePremium(user)
          ? "free"
          : user.premium?.tier || "basic";
    const tierRateLimit = TIER_RATE_LIMITS[tier] || 30;
    const effectiveLimit = Math.min(apiKey.rateLimit, tierRateLimit);

    cleanupOldEntries();
    const { allowed, retryAfter } = checkRateLimit(`apikey:${apiKey._id}`, effectiveLimit);
    if (!allowed) {
      return {
        authenticated: false,
        error: "Rate limit exceeded",
        retryAfter,
      };
    }

    await ApiKey.updateOne(
      { _id: apiKey._id },
      { $set: { lastUsed: new Date() } },
    ).catch(() => {});

    return {
      authenticated: true,
      userId: apiKey.userId.toString(),
      tier,
      rateLimit: effectiveLimit,
      role: (user.role as string) || "user",
      scope: apiKey.scope === "read" ? "read" : "full",
    };
  } catch (error) {
    console.warn("API key validation error:", error);
    return { authenticated: false, error: "Internal error during authentication" };
  }
}

export function addRateLimitHeaders(
  response: NextResponse,
  limit: number,
  remaining: number,
  resetSeconds: number,
): NextResponse {
  response.headers.set("X-RateLimit-Limit", limit.toString());
  response.headers.set("X-RateLimit-Remaining", Math.max(0, remaining).toString());
  response.headers.set("X-RateLimit-Reset", resetSeconds.toString());
  return response;
}

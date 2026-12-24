import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { rateLimitLegacy } from "@/lib/rateLimit";
import crypto from "node:crypto";
import {
  POINT_RULES,
  PREMIUM_POINT_COST_PER_DAY,
  PREMIUM_REDEEM_ALLOWED_DAYS,
  isPremiumRedeemDays,
} from "@/lib/premium-points";
import {
  getPointsSummary,
  redeemPointsForPremium,
} from "@/lib/premium-points-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/user/premium-points
 *
 * Session-only read of the caller's premium-points ledger (7.1 preparation):
 * current balance, points earned today (UTC), the newest 20 transactions and
 * the public earning rules — everything a later FAQ/settings UI needs,
 * nothing interactive yet. Redeeming points is deliberately not part of
 * this endpoint.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const rateLimitResult = rateLimitLegacy(
      `premium_points_${session.user.id}`,
      60,
      60,
    );
    if (rateLimitResult) return rateLimitResult;

    await dbConnect();

    const summary = await getPointsSummary(session.user.id, { limit: 20 });

    return NextResponse.json(
      {
        balance: summary.balance,
        earnedToday: summary.earnedToday,
        earnedTodayByAction: summary.earnedTodayByAction,
        transactions: summary.transactions,
        rules: POINT_RULES,
        costPerDay: PREMIUM_POINT_COST_PER_DAY,
        redeemAllowedDays: [...PREMIUM_REDEEM_ALLOWED_DAYS],
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Error fetching premium points:", error);
    return NextResponse.json(
      { error: "Failed to fetch premium points" },
      { status: 500 },
    );
  }
}


/**
 * POST /api/user/premium-points/redeem-shaped body on this same route:
 * `{ days: 1 | 7 | 30, requestId?: string }` spends balance (250/day) and
 * extends the caller's Premium end date. Idempotent per requestId.
 */
export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const rateLimited = rateLimitLegacy(
      `premium_points_redeem_${session.user.id}`,
      10,
      60,
    );
    if (rateLimited) return rateLimited;

    const body = (await request.json().catch(() => null)) as {
      days?: unknown;
      requestId?: unknown;
    } | null;

    if (!body || !isPremiumRedeemDays(body.days)) {
      return NextResponse.json(
        {
          error: `days must be one of: ${PREMIUM_REDEEM_ALLOWED_DAYS.join(", ")}`,
          code: "INVALID_DAYS",
        },
        { status: 400 },
      );
    }

    const requestId =
      typeof body.requestId === "string" && body.requestId.trim()
        ? body.requestId.trim().slice(0, 80)
        : crypto.randomUUID();

    await dbConnect();
    const result = await redeemPointsForPremium(
      session.user.id,
      body.days,
      requestId,
    );

    if (!result.ok) {
      const status =
        result.reason === "insufficient_points"
          ? 402
          : result.reason === "user_not_found"
            ? 404
            : result.reason === "user_banned"
              ? 403
              : result.reason === "error"
                ? 500
                : 400;
      return NextResponse.json(
        {
          error:
            result.reason === "insufficient_points"
              ? `Not enough points: ${PREMIUM_POINT_COST_PER_DAY} points buy one Premium day.`
              : result.reason === "user_banned"
                ? "Banned accounts cannot redeem points for Premium."
                : "Redemption failed. Please try again.",
          code:
            result.reason === "insufficient_points"
              ? "INSUFFICIENT_POINTS"
              : result.reason === "user_banned"
                ? "USER_BANNED"
                : "REDEEM_FAILED",
        },
        { status },
      );
    }

    return NextResponse.json(
      { success: true, ...result },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Error redeeming premium points:", error);
    return NextResponse.json(
      { error: "Failed to redeem points" },
      { status: 500 },
    );
  }
}

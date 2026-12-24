import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { redeemGiftLink } from "@/lib/premium-gift-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/premium/gift/[token]/redeem
 *
 * One-time claim of a Premium gift link by the signed-in account. The link
 * is bearer-controlled; redemption atomically marks it used and extends the
 * caller's Premium by the gift's days.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const rateLimited = rateLimitLegacy(
      `premium_gift_redeem_${session.user.id}`,
      10,
      60,
    );
    if (rateLimited) return rateLimited;

    const { token } = await params;
    await dbConnect();
    const result = await redeemGiftLink(token, session.user.id);

    if (!result.ok) {
      const status =
        result.reason === "not_found" || result.reason === "invalid_token"
          ? 404
          : result.reason === "already_redeemed"
            ? 409
            : result.reason === "user_banned"
              ? 403
              : result.reason === "error"
                ? 500
                : 400;
      const messages: Record<string, string> = {
        invalid_token: "This gift link is not valid.",
        not_found: "This gift link does not exist or was already removed.",
        already_redeemed: "This gift link has already been redeemed.",
        self_redeem:
          "You created this gift link — send it to someone else to redeem.",
        user_not_found: "Your account could not be found.",
        user_banned: "Banned accounts cannot redeem Premium gifts.",
        error: "Redemption failed. Please try again.",
      };
      const codes: Record<string, string> = {
        invalid_token: "INVALID_TOKEN",
        not_found: "GIFT_NOT_FOUND",
        already_redeemed: "ALREADY_REDEEMED",
        self_redeem: "SELF_REDEEM",
        user_not_found: "USER_NOT_FOUND",
        user_banned: "USER_BANNED",
        error: "REDEEM_FAILED",
      };
      return NextResponse.json(
        {
          error:
            messages[result.reason ?? "error"] ||
            "Redemption failed. Please try again.",
          code: codes[result.reason ?? "error"] || "REDEEM_FAILED",
        },
        { status },
      );
    }

    return NextResponse.json(
      { success: true, ...result },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Error redeeming Premium gift link:", error);
    return NextResponse.json(
      { error: "Failed to redeem Premium gift link", code: "REDEEM_FAILED" },
      { status: 500 },
    );
  }
}

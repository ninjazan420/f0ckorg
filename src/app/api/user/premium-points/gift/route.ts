import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { rateLimitLegacy } from "@/lib/rateLimit";
import crypto from "node:crypto";
import {
  PREMIUM_POINT_COST_PER_DAY,
  PREMIUM_REDEEM_ALLOWED_DAYS,
} from "@/lib/premium-points";
import { isPremiumGiftMode } from "@/lib/premium-gifts";
import { createPointsGift } from "@/lib/premium-gift-server";

export const dynamic = "force-dynamic";

/**
 * POST /api/user/premium-points/gift
 *
 * Body:
 *   { mode: "username", days: 1 | 7 | 30, recipient: "name", requestId? }
 *   { mode: "link", days: 1 | 7 | 30, requestId? }
 *
 * Spends points (250/day) either on an instant gift to @recipient or on a
 * one-time bearer gift link. Points are deducted at creation either way;
 * idempotent per requestId.
 */
export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const rateLimited = rateLimitLegacy(
      `premium_points_gift_${session.user.id}`,
      10,
      60,
    );
    if (rateLimited) return rateLimited;

    const body = (await request.json().catch(() => null)) as {
      mode?: unknown;
      days?: unknown;
      recipient?: unknown;
      recipientUsername?: unknown;
      requestId?: unknown;
    } | null;
    if (!body) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    if (!isPremiumGiftMode(body.mode)) {
      return NextResponse.json(
        { error: 'mode must be "username" or "link"', code: "INVALID_MODE" },
        { status: 400 },
      );
    }
    if (
      typeof body.days !== "number" ||
      !Number.isInteger(body.days) ||
      !PREMIUM_REDEEM_ALLOWED_DAYS.includes(body.days as 1 | 7 | 30)
    ) {
      return NextResponse.json(
        {
          error: `days must be one of: ${PREMIUM_REDEEM_ALLOWED_DAYS.join(", ")}`,
          code: "INVALID_DAYS",
        },
        { status: 400 },
      );
    }

    const recipientRaw =
      typeof body.recipient === "string"
        ? body.recipient
        : typeof body.recipientUsername === "string"
          ? body.recipientUsername
          : "";
    const requestId =
      typeof body.requestId === "string" && body.requestId.trim()
        ? body.requestId.trim().slice(0, 80)
        : crypto.randomUUID();

    await dbConnect();
    const result = await createPointsGift({
      giverId: session.user.id,
      mode: body.mode,
      days: body.days,
      recipientUsername: recipientRaw,
      requestId,
    });

    if (!result.ok) {
      const status =
        result.reason === "insufficient_points"
          ? 402
          : result.reason === "recipient_not_found"
            ? 404
            : result.reason === "recipient_banned" ||
                result.reason === "user_banned"
              ? 403
              : result.reason === "error"
                ? 500
                : 400;
      const messages: Record<string, string> = {
        invalid_request: "Choose a recipient or gift-link mode, then try again.",
        invalid_days: `days must be one of: ${PREMIUM_REDEEM_ALLOWED_DAYS.join(", ")}`,
        invalid_mode: 'mode must be "username" or "link"',
        self_gift: "You cannot gift Premium to yourself — use Redeem instead.",
        recipient_not_found: "No account with that username exists.",
        recipient_banned: "That account cannot receive Premium gifts.",
        insufficient_points: `Not enough points: ${PREMIUM_POINT_COST_PER_DAY} points buy one Premium day.`,
        user_not_found: "Your account could not be found.",
        user_banned: "Banned accounts cannot gift Premium.",
        error: "Gift failed. Please try again.",
      };
      const codes: Record<string, string> = {
        invalid_request: "INVALID_REQUEST",
        invalid_days: "INVALID_DAYS",
        invalid_mode: "INVALID_MODE",
        self_gift: "SELF_GIFT",
        recipient_not_found: "RECIPIENT_NOT_FOUND",
        recipient_banned: "RECIPIENT_BANNED",
        insufficient_points: "INSUFFICIENT_POINTS",
        user_banned: "USER_BANNED",
        error: "GIFT_FAILED",
      };
      return NextResponse.json(
        {
          error: messages[result.reason ?? "error"] || "Gift failed. Please try again.",
          code: codes[result.reason ?? "error"] || "GIFT_FAILED",
        },
        { status },
      );
    }

    return NextResponse.json(
      { success: true, ...result },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Error creating Premium gift:", error);
    return NextResponse.json(
      { error: "Failed to create Premium gift", code: "GIFT_FAILED" },
      { status: 500 },
    );
  }
}

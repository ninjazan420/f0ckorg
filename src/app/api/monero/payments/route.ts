import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import MoneroPayment from "@/models/MoneroPayment";
import {
  MONERO_PLAN_IDS,
  buildMoneroUri,
  computePaymentExpiry,
  isMoneroPlanId,
  isValidMoneroTxHash,
  resolveMoneroPricing,
} from "@/lib/monero";
import { renderMoneroQrDataUri } from "@/lib/moneroQr";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { getClientIp } from "@/lib/client-ip";
import { isEffectivePremium } from "@/lib/premium-access";

export const dynamic = "force-dynamic";

function clientIp(req: NextRequest): string {
  return getClientIp(req);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * POST /api/monero/payments
 *
 * Creates a pending payment ticket. Called from "I have sent the payment".
 *
 * Guards:
 *   - signed-in session required
 *   - per-user and per-IP rate limits
 *   - one open pending ticket per user (app check + unique partial index)
 *   - a user who already holds active premium is refused
 *   - the XMR amount is frozen from the current quote, so a moving rate cannot
 *     change what the user has to send after the fact
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const userId = session.user.id;
    if (!userId) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const byUser = rateLimitLegacy(`monero_payment_user_${userId}`, 3, 3600);
    if (byUser) return byUser;
    const byIp = rateLimitLegacy(`monero_payment_ip_${clientIp(req)}`, 10, 3600);
    if (byIp) return byIp;

    const body = await req.json().catch(() => ({}));
    const plan = body?.plan;
    if (!isMoneroPlanId(plan)) {
      return NextResponse.json(
        { error: `Invalid plan. Expected one of: ${MONERO_PLAN_IDS.join(", ")}` },
        { status: 400 },
      );
    }

    const rawTxHash = typeof body?.txHash === "string" ? body.txHash.trim() : "";
    if (rawTxHash && !isValidMoneroTxHash(rawTxHash)) {
      return NextResponse.json(
        { error: "Invalid transaction hash (expected 64 hex characters)" },
        { status: 400 },
      );
    }

    // Optional paid gift: buy this plan for another account instead.
    const giftTo =
      typeof body?.giftTo === "string" ? body.giftTo.trim().slice(0, 50) : "";

    await dbConnect();

    const user = await User.findById(userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Mirror the Stripe checkout rule: paying does not lift a ban, so a banned
    // account must not open a payment ticket that can never be honoured.
    if (user.role === "banned") {
      return NextResponse.json(
        { error: "Account is banned and cannot purchase premium" },
        { status: 403 },
      );
    }

    let giftRecipient: { _id: any; username: string; role?: string } | null = null;
    if (giftTo) {
      const recipient = await User.findOne({
        username: new RegExp(`^${escapeRegex(giftTo)}$`, "i"),
      })
        .select("_id username role")
        .lean();
      if (!recipient) {
        return NextResponse.json(
          { error: "Recipient account not found" },
          { status: 404 },
        );
      }
      if (String(recipient._id) === String(user._id)) {
        return NextResponse.json(
          { error: "You cannot gift Premium to yourself — use the regular plans." },
          { status: 400 },
        );
      }
      if (recipient.role === "banned") {
        return NextResponse.json(
          { error: "That account cannot receive Premium gifts" },
          { status: 403 },
        );
      }
      giftRecipient = recipient as unknown as { _id: any; username: string; role?: string };
    }

    // Mirror the Stripe checkout rule: no second purchase on top of effective
    // premium (staff, active Stripe/Monero/Points/Gift period). A stale expired
    // record does not block a fresh ticket; a paid gift does not conflict with
    // the giver's own premium.
    if (!giftRecipient && isEffectivePremium(user as any)) {
      return NextResponse.json(
        { error: "You already have active Premium access" },
        { status: 400 },
      );
    }

    // Reap tickets whose window has passed so they stop blocking new ones.
    const now = new Date();
    await MoneroPayment.updateMany(
      { userId: user._id, status: "pending", expiresAt: { $lt: now } },
      { $set: { status: "expired" } },
    );

    const openTicket = await MoneroPayment.findOne({
      userId: user._id,
      status: "pending",
    });
    if (openTicket) {
      return NextResponse.json(
        {
          error:
            "You already have an open Monero payment. Wait for it to be confirmed or let it expire.",
          paymentId: openTicket._id.toString(),
        },
        { status: 409 },
      );
    }

    const pricing = await resolveMoneroPricing();
    const quote = pricing.plans.find((p) => p.id === plan);
    if (!quote) {
      return NextResponse.json({ error: "Unknown plan" }, { status: 400 });
    }

    const payment = await MoneroPayment.create({
      userId: user._id,
      username: user.username,
      plan,
      ...(giftRecipient
        ? {
            isGift: true,
            giftRecipientId: giftRecipient._id,
            giftRecipientUsername: giftRecipient.username,
          }
        : {}),
      usdAmount: quote.usd,
      xmrAmount: quote.xmr,
      rateUsdPerXmr: pricing.rateUsdPerXmr,
      rateSource: pricing.rateSource,
      walletAddress: pricing.walletAddress,
      // Hex hashes are case-insensitive; store them canonical (lowercase) so
      // the admin duplicate-payment check can compare them reliably.
      txHash: rawTxHash ? rawTxHash.toLowerCase() : null,
      status: "pending",
      expiresAt: computePaymentExpiry(process.env, now),
    });

    return NextResponse.json(
      {
        success: true,
        payment: await serialize(payment.toObject()),
        quote: {
          walletAddress: pricing.walletAddress,
          uri: quote.uri,
          usd: quote.usd,
          xmr: quote.xmr,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    // The unique partial index turns a race into a duplicate-key error.
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json(
        { error: "You already have an open Monero payment." },
        { status: 409 },
      );
    }
    console.error("Error creating Monero payment:", error);
    return NextResponse.json(
      { error: "Failed to create Monero payment" },
      { status: 500 },
    );
  }
}

/**
 * GET /api/monero/payments
 *
 * Returns the caller's own tickets, newest first. Used to restore the pending
 * state after a reload.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    await dbConnect();

    const now = new Date();
    await MoneroPayment.updateMany(
      { userId: session.user.id, status: "pending", expiresAt: { $lt: now } },
      { $set: { status: "expired" } },
    );

    const payments = await MoneroPayment.find({ userId: session.user.id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    return NextResponse.json({
      payments: await Promise.all(
        payments.map((payment) =>
          serialize(payment as unknown as Record<string, unknown>),
        ),
      ),
    });
  } catch (error) {
    console.error("Error fetching Monero payments:", error);
    return NextResponse.json(
      { error: "Failed to fetch Monero payments" },
      { status: 500 },
    );
  }
}

/** Flattens a Mongoose doc and adds the frozen-amount URI + QR data URI. */
async function serialize(payment: Record<string, unknown>) {
  const { _id, __v, ...rest } = payment;
  const walletAddress = String(rest.walletAddress || "");
  const xmrAmount = Number(rest.xmrAmount) || 0;
  let uri: string | null = null;
  let qrDataUri: string | null = null;
  if (walletAddress && xmrAmount > 0) {
    try {
      uri = buildMoneroUri(walletAddress, xmrAmount);
      qrDataUri = await renderMoneroQrDataUri(uri);
    } catch (error) {
      // Never let a bad historical row break the whole list response.
      console.warn(`Could not render QR for payment ${_id}:`, error);
    }
  }
  return {
    id: (_id as { toString(): string })?.toString(),
    ...rest,
    uri,
    qrDataUri,
  };
}

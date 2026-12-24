import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import MoneroPayment, {
  type MoneroPaymentStatus,
} from "@/models/MoneroPayment";
import {
  computePremiumEndDate,
  isValidMoneroTxHash,
  MONERO_PLAN_IDS,
  isMoneroPlanId,
} from "@/lib/monero";
import { recordPaidPremiumGift } from "@/lib/premium-gift-server";
import { premiumEffectiveEndDate } from "@/lib/premium-entitlement";

export const dynamic = "force-dynamic";

const VALID_STATUSES: MoneroPaymentStatus[] = [
  "pending",
  "confirmed",
  "rejected",
  "expired",
];

/**
 * GET /api/admin/monero/payments?status=pending&limit=50
 *
 * Admin/moderation queue for Monero payments. Defaults to the pending queue.
 * Read-only for moderators: they may look and reject, but only admins can
 * confirm a ticket (see POST).
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const statusParam = req.nextUrl.searchParams.get("status");
    const status = statusParam && VALID_STATUSES.includes(statusParam as MoneroPaymentStatus)
      ? (statusParam as MoneroPaymentStatus)
      : "pending";
    const limit = Math.min(
      Number(req.nextUrl.searchParams.get("limit") || 50),
      200,
    );

    await dbConnect();

    const payments = await MoneroPayment.find({ status })
      .sort({ createdAt: status === "pending" ? 1 : -1 })
      .limit(Number.isFinite(limit) && limit > 0 ? limit : 50)
      .populate("userId", "email username")
      .lean();

    return NextResponse.json({
      status,
      payments: payments.map((payment) => {
        const { _id, __v, userId, ...rest } = payment as Record<string, unknown>;
        const user = userId as
          | { _id?: unknown; email?: string; username?: string }
          | null
          | undefined;
        return {
          id: (_id as { toString(): string })?.toString(),
          userEmail: user?.email ?? null,
          username: user?.username ?? rest.username,
          ...rest,
        };
      }),
    });
  } catch (error) {
    console.error("Error listing Monero payments:", error);
    return NextResponse.json(
      { error: "Failed to load Monero payments" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/admin/monero/payments
 *
 * Body: { paymentId, action: "confirm" | "reject", txHash?, note? }
 *
 * `confirm` is the Monero equivalent of the Stripe webhook: it flips the user
 * to premium with the same premium fields (isActive, plan, startDate, endDate)
 * and the plan's duration. Because it writes premium entitlement it is
 * **admin-only** - a moderator can review the queue and reject tickets, but
 * must never be able to grant premium.
 *
 * Before any entitlement is written the ticket must carry proof of payment:
 * either the Monero transaction hash on the ticket (or supplied with the
 * request) or a recorded wallet-RPC match. Contradicting hashes or a missing
 * proof are rejected with 400 so no admin can activate premium blind. The same
 * on-chain transfer can only ever credit one ticket: a hash that is already
 * confirmed elsewhere is rejected instead of paying a second period.
 *
 * Banned accounts are refused: a ban is not lifted by paying, and the role
 * must never be overwritten from "banned" to "premium".
 *
 * Transactional ordering matters:
 *
 *   1. verify the account and the proof
 *   2. atomically claim the ticket (pending/expired -> confirmed) so a double
 *      click or two admins cannot grant premium twice
 *   3. only then write the user document
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const isAdmin = auth.user.role === "admin";
    const session = { user: { id: auth.user.id, role: auth.user.role } };

    const body = await req.json().catch(() => ({}));
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : "";
    const action = body?.action;

    if (!paymentId) {
      return NextResponse.json({ error: "paymentId is required" }, { status: 400 });
    }
    if (!mongoose.Types.ObjectId.isValid(paymentId)) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }
    if (action !== "confirm" && action !== "reject") {
      return NextResponse.json(
        { error: "action must be 'confirm' or 'reject'" },
        { status: 400 },
      );
    }
    if (action === "confirm" && !isAdmin) {
      return NextResponse.json(
        {
          error:
            "Only admins can confirm Monero payments. Confirming activates premium entitlement; moderators can review the queue and reject tickets only.",
        },
        { status: 403 },
      );
    }

    const txHash = typeof body?.txHash === "string" ? body.txHash.trim() : "";
    if (txHash && !isValidMoneroTxHash(txHash)) {
      return NextResponse.json(
        { error: "Invalid transaction hash (expected 64 hex characters)" },
        { status: 400 },
      );
    }
    const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";

    await dbConnect();

    const payment = await MoneroPayment.findById(paymentId);
    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }

    // Expiry is bookkeeping for the user's ticket window, not a money
    // decision: a ticket past `expiresAt` can still be backed by a real
    // on-chain transfer, so an admin may confirm it. Rejected and already
    // confirmed tickets are final.
    const confirmable = payment.status === "pending" || payment.status === "expired";
    if (action === "reject" && payment.status !== "pending") {
      return NextResponse.json(
        { error: `Payment is already ${payment.status}` },
        { status: 409 },
      );
    }
    if (action === "confirm" && !confirmable) {
      return NextResponse.json(
        { error: `Payment is already ${payment.status}` },
        { status: 409 },
      );
    }

    if (action === "reject") {
      const rejected = await MoneroPayment.findOneAndUpdate(
        { _id: payment._id, status: "pending" },
        {
          $set: {
            status: "rejected",
            rejectedAt: new Date(),
            rejectedBy: session.user.id,
            adminNote: note || null,
            ...(txHash ? { txHash } : {}),
          },
        },
        { new: true },
      );
      if (!rejected) {
        return NextResponse.json(
          { error: "Payment is no longer pending" },
          { status: 409 },
        );
      }
      return NextResponse.json({ success: true, payment: rejected });
    }

    if (!isMoneroPlanId(payment.plan)) {
      return NextResponse.json(
        { error: `Unsupported plan on ticket: ${payment.plan} (expected one of ${MONERO_PLAN_IDS.join(", ")})` },
        { status: 422 },
      );
    }

    // Proof of payment gate: a ticket is only confirmable with the on-chain
    // transaction hash (on the ticket or supplied now) or a wallet-RPC match.
    const proof = resolvePaymentProof(payment, txHash);
    if (!proof.ok) {
      return NextResponse.json({ error: proof.error }, { status: 400 });
    }

    // The account must exist and must not be banned before anything is
    // claimed or written: paying never lifts a ban. Gift tickets credit the
    // recipient, so for those the recipient is the account that matters.
    const giftRecipientId =
      payment.isGift && payment.giftRecipientId
        ? String(payment.giftRecipientId)
        : null;
    const isGift = Boolean(giftRecipientId);
    const user = await User.findById(isGift ? giftRecipientId : payment.userId);
    if (!user) {
      return NextResponse.json(
        {
          error: isGift
            ? "The recipient account for this gift payment no longer exists"
            : "The user account for this payment no longer exists",
        },
        { status: 404 },
      );
    }
    if (user.role === "banned") {
      return NextResponse.json(
        {
          error: isGift
            ? "Cannot activate premium for a banned gift recipient. Reject the payment; a ban is not lifted by paying."
            : "Cannot activate premium for a banned account. Reject the payment; a ban is not lifted by paying.",
        },
        { status: 409 },
      );
    }

    // One on-chain transfer may only ever credit one ticket.
    const alreadyCredited = await findConfirmedByTxHash(
      proof.txHash,
      String(payment._id),
    );
    if (alreadyCredited) {
      return NextResponse.json(
        {
          error: `This transaction hash is already confirmed on payment ${String(alreadyCredited._id)}. It cannot credit a second ticket.`,
        },
        { status: 409 },
      );
    }

    // 1. Claim the ticket first.
    const confirmed = await MoneroPayment.findOneAndUpdate(
      { _id: payment._id, status: payment.status },
      {
        $set: {
          status: "confirmed",
          confirmedAt: new Date(),
          confirmedBy: session.user.id,
          adminNote: note || null,
          txHash: proof.txHash,
        },
      },
      { new: true },
    );
    if (!confirmed) {
      return NextResponse.json(
        { error: "Payment is no longer pending" },
        { status: 409 },
      );
    }

    // 2. Re-check after the claim: two admins confirming two different
    //    tickets with the same hash at the same time both pass the check
    //    above. Whoever sees the other's claim gives their ticket back.
    const racedDuplicate = await findConfirmedByTxHash(
      proof.txHash,
      String(confirmed._id),
    );
    if (racedDuplicate) {
      await MoneroPayment.updateOne(
        { _id: confirmed._id, status: "confirmed" },
        {
          $set: {
            status: payment.status,
            confirmedAt: null,
            confirmedBy: null,
          },
        },
      );
      return NextResponse.json(
        {
          error: `This transaction hash was just confirmed on payment ${String(racedDuplicate._id)}. This ticket was not credited.`,
        },
        { status: 409 },
      );
    }

    // Gift ticket: credit the recipient through the shared paid-gift path
    // (records the gift, extends the recipient, sends notifications/e-mails).
    if (isGift) {
      const credited = await recordPaidPremiumGift({
        source: "monero",
        giverId: String(payment.userId),
        recipientId: giftRecipientId!,
        plan: confirmed.plan,
        paymentRef: `monero:${confirmed._id.toString()}`,
        amountUsd: confirmed.xmrAmount,
        currency: "xmr",
      });
      if (!credited.ok) {
        await MoneroPayment.updateOne(
          { _id: confirmed._id, status: "confirmed" },
          {
            $set: {
              status: payment.status,
              confirmedAt: null,
              confirmedBy: null,
            },
          },
        );
        const status =
          credited.reason === "recipient_not_found"
            ? 404
            : credited.reason === "recipient_banned"
              ? 409
              : 500;
        return NextResponse.json(
          {
            error:
              credited.reason === "recipient_not_found"
                ? "The gift recipient account no longer exists. This ticket was not confirmed."
                : credited.reason === "recipient_banned"
                  ? "The gift recipient is banned. This ticket was not confirmed."
                  : "Could not activate the Premium gift. This ticket was not confirmed.",
          },
          { status },
        );
      }
      return NextResponse.json({
        success: true,
        payment: confirmed,
        gift: {
          recipientUsername: credited.recipientUsername ?? null,
          endDate: credited.endDate ?? null,
        },
        premium: {
          isActive: true,
          plan: confirmed.plan,
          endDate: credited.endDate ?? null,
        },
      });
    }

    // 3. Activate premium with the same fields the Stripe webhook writes.
    const now = new Date();
    // Never shorten an already-running period: stack on top of it. A future
    // endDate is a real paid period even if `isActive` was left false.
    const previousPremium: Record<string, any> =
      (user.premium as any)?.toObject?.() ?? user.premium ?? {};
    const existingEnd = previousPremium.endDate
      ? new Date(previousPremium.endDate)
      : null;
    const stripePeriodRunning = Boolean(
      previousPremium.subscriptionId &&
        existingEnd &&
        existingEnd.getTime() > now.getTime(),
    );
    const effectiveCurrent = premiumEffectiveEndDate(previousPremium);
    const accessRunning = Boolean(
      effectiveCurrent && effectiveCurrent.getTime() > now.getTime(),
    );

    const invoiceEntry = {
      id: `xmr_${confirmed._id.toString()}`,
      amount: confirmed.xmrAmount,
      currency: "xmr",
      status: "paid",
      created: now,
    };
    const invoices = [...(previousPremium.invoices || []), invoiceEntry];

    let nextPremium: Record<string, any>;
    let effectiveEndDate: Date;
    if (stripePeriodRunning) {
      const base = existingEnd!;
      const effectiveBase =
        effectiveCurrent && effectiveCurrent.getTime() > base.getTime()
          ? effectiveCurrent
          : base;
      const newEffective = computePremiumEndDate(confirmed.plan, effectiveBase);
      const bonusMs = Math.max(0, newEffective.getTime() - base.getTime());
      effectiveEndDate = new Date(base.getTime() + bonusMs);
      nextPremium = {
        ...previousPremium,
        isActive: true,
        plan: previousPremium.plan ?? confirmed.plan,
        startDate: previousPremium.startDate ?? now,
        endDate: base,
        bonusMs,
        cancelAtPeriodEnd: previousPremium.cancelAtPeriodEnd === true,
        invoices,
      };
    } else {
      const base = accessRunning ? effectiveCurrent! : now;
      effectiveEndDate = computePremiumEndDate(confirmed.plan, base);
      nextPremium = {
        ...previousPremium,
        isActive: true,
        plan: confirmed.plan,
        startDate: accessRunning
          ? (previousPremium.startDate ?? now)
          : now,
        endDate: effectiveEndDate,
        bonusMs: 0,
        cancelAtPeriodEnd: false,
        invoices,
      };
    }

    // Preserve staff roles: a moderator/admin who buys premium must not be
    // silently demoted to "premium" by the role overwrite.
    if (!["admin", "moderator"].includes(user.role)) {
      user.role = "premium";
    }
    user.premium = nextPremium as any;
    await user.save();

    return NextResponse.json({
      success: true,
      payment: confirmed,
      premium: {
        isActive: user.premium.isActive,
        plan: user.premium.plan,
        startDate: user.premium.startDate,
        endDate: effectiveEndDate,
      },
    });
  } catch (error) {
    console.error("Error reviewing Monero payment:", error);
    return NextResponse.json(
      { error: "Failed to review Monero payment" },
      { status: 500 },
    );
  }
}

/** Two ticket amounts count as the same XMR amount within this epsilon. */
const XMR_AMOUNT_EPSILON = 1e-6;

type PaymentProof = { ok: true; txHash: string } | { ok: false; error: string };

interface PaymentProofSource {
  txHash?: string | null;
  xmrAmount?: number | null;
  rpcMatchedAt?: Date | null;
  rpcMatchedTxHash?: string | null;
  rpcMatchedAmountXmr?: number | null;
}

function normaliseTxHash(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Proof-of-payment gate for `confirm`.
 *
 * A ticket is only confirmable when it carries a Monero transaction hash (on
 * the ticket or supplied with the request) or a recorded wallet-RPC match, and
 * every hash in play agrees. Ambiguity is an error, never a silent pass, so a
 * wrong ticket cannot be turned into premium entitlement.
 */
function resolvePaymentProof(
  payment: PaymentProofSource,
  submittedTxHash: string,
): PaymentProof {
  const ticketTxHash = normaliseTxHash(payment.txHash);
  const rpcTxHash = payment.rpcMatchedAt
    ? normaliseTxHash(payment.rpcMatchedTxHash)
    : null;

  if (ticketTxHash && !isValidMoneroTxHash(ticketTxHash)) {
    return {
      ok: false,
      error:
        "The transaction hash stored on this ticket is not a valid Monero transaction hash (64 hex characters). Correct the ticket before confirming.",
    };
  }
  if (rpcTxHash && !isValidMoneroTxHash(rpcTxHash)) {
    return {
      ok: false,
      error:
        "The wallet RPC match on this ticket carries an invalid transaction hash. Run the wallet check again before confirming.",
    };
  }

  const submitted = normaliseTxHash(submittedTxHash);

  if (submitted && ticketTxHash && submitted !== ticketTxHash) {
    return {
      ok: false,
      error:
        "Transaction hash mismatch: the hash supplied here does not match the hash on this payment ticket. Confirm only with the hash the paying user sent.",
    };
  }
  if (submitted && rpcTxHash && submitted !== rpcTxHash) {
    return {
      ok: false,
      error:
        "Transaction hash mismatch: the hash supplied here does not match the transaction the wallet RPC check found.",
    };
  }
  if (!submitted && ticketTxHash && rpcTxHash && ticketTxHash !== rpcTxHash) {
    return {
      ok: false,
      error:
        "Transaction hash mismatch: the user's transaction hash and the wallet RPC match point at different transactions. Verify both in the wallet before confirming.",
    };
  }

  const proofTxHash = submitted ?? ticketTxHash ?? rpcTxHash;
  if (!proofTxHash) {
    return {
      ok: false,
      error:
        "Cannot confirm this payment: the ticket has no transaction hash and no wallet RPC match. Add the on-chain transaction hash (64 hex characters) or run the wallet check first.",
    };
  }
  if (!isValidMoneroTxHash(proofTxHash)) {
    return {
      ok: false,
      error:
        "Cannot confirm this payment: the transaction hash must be 64 hex characters.",
    };
  }

  if (payment.rpcMatchedAt) {
    const expected = Number(payment.xmrAmount) || 0;
    const recorded = payment.rpcMatchedAmountXmr;
    if (typeof recorded !== "number" || !Number.isFinite(recorded)) {
      return {
        ok: false,
        error:
          "The wallet RPC match on this ticket has no recorded amount. Run the wallet check again before confirming.",
      };
    }
    if (
      expected > 0 &&
      Math.abs(recorded - expected) > XMR_AMOUNT_EPSILON
    ) {
      return {
        ok: false,
        error: `Amount mismatch: the wallet RPC matched ${recorded} XMR but this ticket asks for ${expected} XMR. Do not confirm until the amounts line up.`,
      };
    }
  }

  return { ok: true, txHash: proofTxHash };
}

/**
 * Finds another confirmed ticket carrying the same on-chain transaction hash.
 * Hex hashes are case-insensitive and older tickets may have stored them
 * upper-case, so the match is case-insensitive. Returns null when unused.
 */
async function findConfirmedByTxHash(
  txHash: string,
  excludeId: string,
): Promise<{ _id: unknown } | null> {
  const escaped = txHash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = await MoneroPayment.findOne({
    _id: { $ne: excludeId },
    status: "confirmed",
    txHash: new RegExp(`^${escaped}$`, "i"),
  })
    .select("_id")
    .lean();
  return (match as unknown as { _id: unknown } | null) ?? null;
}

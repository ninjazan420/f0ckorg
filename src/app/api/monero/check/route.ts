import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import MoneroPayment from "@/models/MoneroPayment";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  describeMoneroRpcConfig,
  findPaymentCandidates,
  getMoneroWalletRpcUrl,
  readMoneroCheckOptions,
  type MoneroPaymentCandidate,
} from "@/lib/moneroWalletRpc";

export const dynamic = "force-dynamic";

/** Never contact a wallet RPC for more tickets than this in one request. */
const MAX_TICKETS_PER_CHECK = 200;

/**
 * GET /api/monero/check
 *
 * Admin/mod only. Asks the operator's monero-wallet-rpc which open tickets
 * have a matching incoming transfer, and writes that into the ticket as an
 * audit note.
 *
 * HARD RULE: this route never grants premium. A wallet hit marks a ticket as
 * "money probably arrived" - a human still confirms it in the Moderation
 * Dashboard → Monero tab. Static single receive address + per-plan amounts
 * means two tickets can share one amount, so only a person can tell them apart.
 *
 * Without MONERO_WALLET_RPC_URL the route answers 501 and says so plainly:
 * staff approval is the only path, and that is a perfectly fine way to run it.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user || !["admin", "moderator"].includes(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const limited = rateLimitLegacy(`monero_check_${session.user.id}`, 10, 60);
    if (limited) return limited;

    const rpcUrl = getMoneroWalletRpcUrl(process.env);
    if (!rpcUrl) {
      return NextResponse.json(
        {
          error:
            "Monero wallet RPC is not configured. Set MONERO_WALLET_RPC_URL to let the server look up open tickets in the wallet; until then tickets are confirmed by hand in the Moderation Dashboard.",
          code: "MONERO_RPC_NOT_CONFIGURED",
          rpcConfigured: describeMoneroRpcConfig(process.env).configured,
        },
        { status: 501 },
      );
    }

    const limit = Math.min(
      Number(req.nextUrl.searchParams.get("limit") || 50) || 50,
      MAX_TICKETS_PER_CHECK,
    );

    await dbConnect();

    const now = new Date();
    // Expire stale tickets first so they stop showing up as "open".
    await MoneroPayment.updateMany(
      { status: "pending", expiresAt: { $lt: now } },
      { $set: { status: "expired" } },
    );

    const tickets = await MoneroPayment.find({ status: "pending" })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean();

    if (tickets.length === 0) {
      return NextResponse.json({
        success: true,
        rpcConfigured: true,
        checked: 0,
        matched: 0,
        walletHeight: null,
        results: [],
        note: NOTE,
      });
    }

    const { minConfirmations, timeoutMs } = readMoneroCheckOptions(process.env);

    const { height, candidates } = await findPaymentCandidates(
      rpcUrl,
      tickets.map((ticket) => ({
        id: String(ticket._id),
        xmrAmount: Number(ticket.xmrAmount) || 0,
        txHash: (ticket.txHash as string | null) ?? null,
      })),
      { minConfirmations, timeoutMs },
    );

    // Audit trail only. `status` is never touched here.
    await MoneroPayment.updateMany(
      { _id: { $in: tickets.map((ticket) => ticket._id) } },
      { $set: { lastCheckedAt: now } },
    );

    const results: Array<Record<string, unknown>> = [];
    let matchedCount = 0;

    for (const ticket of tickets) {
      const paymentId = String(ticket._id);
      const candidate: MoneroPaymentCandidate | null = candidates[paymentId] ?? null;

      if (candidate) {
        matchedCount += 1;
        await MoneroPayment.updateOne(
          { _id: ticket._id },
          {
            $set: {
              rpcMatchedAt: now,
              rpcMatchedTxHash: candidate.txHash,
              rpcMatchedAmountXmr: candidate.amountXmr,
              rpcMatchedConfirmations: candidate.confirmations,
              rpcCheckNote: matchNote(candidate),
            },
          },
        );
      } else {
        await MoneroPayment.updateOne(
          { _id: ticket._id },
          {
            $set: {
              rpcMatchedAt: null,
              rpcMatchedTxHash: null,
              rpcMatchedAmountXmr: null,
              rpcMatchedConfirmations: null,
              rpcCheckNote: `no transfer of ${Number(ticket.xmrAmount) || 0} XMR in the wallet at this height`,
            },
          },
        );
      }

      results.push({
        paymentId,
        plan: ticket.plan,
        username: ticket.username ?? null,
        usdAmount: ticket.usdAmount,
        xmrAmount: ticket.xmrAmount,
        userTxHash: ticket.txHash ?? null,
        createdAt: ticket.createdAt,
        expiresAt: ticket.expiresAt,
        candidate,
        previouslyMatchedAt: (ticket.rpcMatchedAt as Date | null) ?? null,
      });
    }

    console.log(
      `# Monero check by ${session.user.id}: ${tickets.length} open, ${matchedCount} matched (wallet height ${height})`,
    );

    return NextResponse.json({
      success: true,
      rpcConfigured: true,
      checked: tickets.length,
      matched: matchedCount,
      walletHeight: height || null,
      minConfirmations,
      results,
      note: NOTE,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Monero check failed:", error);
    return NextResponse.json(
      {
        error: `Monero wallet RPC check failed: ${message.slice(0, 200)}`,
        code: "MONERO_RPC_FAILED",
      },
      { status: 502 },
    );
  }
}

const NOTE =
  "A wallet match is a hint for staff, not a confirmation. Tickets are only activated by an admin in the Moderation Dashboard → Monero tab.";

function matchNote(candidate: MoneroPaymentCandidate): string {
  const parts = [
    `wallet holds a transfer of ${candidate.amountXmr} XMR`,
    candidate.hashMatches ? "tx hash matches the user's input" : "matched on amount",
    `${candidate.confirmations ?? 0} confirmations`,
  ];
  return parts.join(" · ");
}

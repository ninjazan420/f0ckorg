"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

interface MoneroPaymentRow {
  id: string;
  plan: "monthly" | "quarterly" | "halfyearly" | "yearly";
  username: string;
  isGift?: boolean;
  giftRecipientUsername?: string | null;
  userEmail: string | null;
  usdAmount: number;
  xmrAmount: number;
  rateUsdPerXmr: number | null;
  rateSource: "live" | "manual" | "default";
  walletAddress: string;
  txHash: string | null;
  status: "pending" | "confirmed" | "rejected" | "expired";
  expiresAt: string;
  createdAt: string;
  confirmedAt?: string | null;
  adminNote?: string | null;
  rpcMatchedAt?: string | null;
  rpcMatchedTxHash?: string | null;
  rpcMatchedAmount?: number | null;
  rpcMatchedConfirmations?: number | null;
  lastCheckedAt?: string | null;
}

type Filter = "pending" | "confirmed" | "rejected" | "expired";

const PLAN_MONTHS: Record<MoneroPaymentRow["plan"], number> = {
  monthly: 1,
  quarterly: 3,
  halfyearly: 6,
  yearly: 12,
};

const STATUS_STYLE: Record<MoneroPaymentRow["status"], string> = {
  pending: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  confirmed: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  rejected: "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30",
  expired: "bg-zinc-500/15 text-zinc-500 border-zinc-500/30",
};

function shortAddress(address: string): string {
  if (address.length <= 22) return address;
  return `${address.slice(0, 11)}…${address.slice(-8)}`;
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
}

/**
 * Admin queue for Monero premium payments.
 *
 * Confirming a ticket activates premium with the same fields the Stripe
 * webhook writes (isActive, plan, startDate, endDate for the plan duration).
 * Moderators and admins both see it; the API enforces the role.
 */
export function MoneroPaymentsPanel() {
  const [rows, setRows] = useState<MoneroPaymentRow[]>([]);
  const [filter, setFilter] = useState<Filter>("pending");
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async (status: Filter) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/monero/payments?status=${status}&limit=100`, {
        cache: "no-store",
      });
      if (!res.ok) {
        toast.error("Could not load Monero payments");
        return;
      }
      const data = await res.json();
      setRows(Array.isArray(data.payments) ? data.payments : []);
    } catch {
      toast.error("Could not load Monero payments");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(filter);
  }, [filter, load]);

  const review = async (paymentId: string, action: "confirm" | "reject") => {
    const target = rows.find((row) => row.id === paymentId);
    const giftNote =
      target?.isGift && target.giftRecipientUsername
        ? ` This is a GIFT for @${target.giftRecipientUsername} (paid by ${target.username}).`
        : "";
    const confirmed =
      action === "reject" ||
      window.confirm(
        `Confirm this Monero payment and activate premium for ${target?.isGift ? "the gift recipient" : "this user"}?${giftNote}`,
      );
    if (!confirmed) return;

    setWorkingId(paymentId);
    try {
      const res = await fetch("/api/admin/monero/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentId,
          action,
          note: notes[paymentId] || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Action failed");
        return;
      }
      toast.success(
        action === "confirm"
          ? "Premium activated"
          : "Payment rejected",
      );
      setNotes((prev) => {
        const next = { ...prev };
        delete next[paymentId];
        return next;
      });
      await load(filter);
    } catch {
      toast.error("Network error");
    } finally {
      setWorkingId(null);
    }
  };

  const inputClass =
    "w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:ring-1 focus:ring-orange-500";

  return (
    <div className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30">
      <h2 className="text-sm font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400 mb-1">
        Monero Payments
      </h2>
      <p className="text-xs text-gray-500 mb-4">
        Confirm on-chain XMR payments to activate Premium. The amount on a ticket is
        frozen at creation — compare it against what actually arrived in the wallet
        before confirming.
      </p>

      <div className="flex gap-1 mb-4">
        {(["pending", "confirmed", "rejected", "expired"] as Filter[]).map((status) => (
          <button
            key={status}
            onClick={() => setFilter(status)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${
              filter === status
                ? "bg-orange-500/20 text-orange-600 dark:text-orange-400"
                : "bg-black/5 dark:bg-white/5 text-gray-500 hover:bg-black/10 dark:hover:bg-white/10"
            }`}
          >
            {status}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="text-sm text-gray-500 py-6 text-center">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-sm text-gray-500 py-6 text-center">
          No {filter} Monero payments.
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => (
            <div
              key={row.id}
              className="p-4 rounded-xl bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700/50"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                      {row.username}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded-full border capitalize ${STATUS_STYLE[row.status]}`}
                    >
                      {row.status}
                    </span>
                    <span className="text-[10px] text-gray-500 capitalize">
                      {row.plan} · {PLAN_MONTHS[row.plan]} month
                      {PLAN_MONTHS[row.plan] > 1 ? "s" : ""}
                    </span>
                    {row.isGift && row.giftRecipientUsername && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full border border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300 font-semibold">
                        🎁 Gift for @{row.giftRecipientUsername}
                      </span>
                    )}
                  </div>
                  {row.userEmail && (
                    <div className="text-[11px] text-gray-500 mt-0.5">{row.userEmail}</div>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-lg font-bold font-mono text-orange-500">
                    {row.xmrAmount} XMR
                  </div>
                  <div className="text-[11px] text-gray-500">
                    ${row.usdAmount.toFixed(2)}
                    {row.rateUsdPerXmr
                      ? ` @ ${row.rateUsdPerXmr} USD/XMR`
                      : " · fixed amount"}
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-2 text-[11px] text-gray-500 mb-3">
                <div>
                  <span className="block text-gray-400 dark:text-gray-500">Wallet</span>
                  <code className="font-mono break-all">{shortAddress(row.walletAddress)}</code>
                </div>
                <div>
                  <span className="block text-gray-400 dark:text-gray-500">Tx hash</span>
                  <code className="font-mono break-all">
                    {row.txHash || "— not provided —"}
                  </code>
                </div>
                <div>
                  <span className="block text-gray-400 dark:text-gray-500">Created</span>
                  {formatTimestamp(row.createdAt)}
                </div>
                <div>
                  <span className="block text-gray-400 dark:text-gray-500">
                    {row.status === "pending" ? "Expires" : "Reviewed"}
                  </span>
                  {formatTimestamp(row.expiresAt)}
                  {row.confirmedAt ? ` · ${formatTimestamp(row.confirmedAt)}` : ""}
                </div>
              </div>

              {row.adminNote && (
                <div className="text-[11px] text-gray-500 italic mb-3">“{row.adminNote}”</div>
              )}

              {row.rpcMatchedAt && (
                <div className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                  <span className="font-semibold">Chain match found</span> via wallet RPC
                  {row.rpcMatchedConfirmations
                    ? ` · ${row.rpcMatchedConfirmations} confirmation${row.rpcMatchedConfirmations === 1 ? "" : "s"}`
                    : ""}
                  {row.rpcMatchedTxHash ? ` · tx ${row.rpcMatchedTxHash.slice(0, 16)}…` : ""}
                  {` · checked ${formatTimestamp(row.rpcMatchedAt)}`}
                  <span className="block text-emerald-600/80 dark:text-emerald-400/80">
                    Verify the tx hash in your wallet, then confirm — the check never grants premium by itself.
                  </span>
                </div>
              )}

              {!row.rpcMatchedAt && row.lastCheckedAt && row.status === "pending" && (
                <div className="mb-3 text-[11px] text-gray-400 dark:text-gray-500">
                  No chain match yet · last checked {formatTimestamp(row.lastCheckedAt)}
                </div>
              )}

              {row.status === "pending" && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[180px]">
                    <input
                      value={notes[row.id] ?? ""}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))
                      }
                      placeholder="Note (optional)"
                      maxLength={500}
                      className={inputClass}
                    />
                  </div>
                  <button
                    onClick={() => review(row.id, "confirm")}
                    disabled={workingId === row.id}
                    className="px-3 py-2 text-xs font-medium rounded-lg text-white bg-emerald-500 hover:bg-emerald-600 transition-colors disabled:opacity-50"
                  >
                    {workingId === row.id ? "…" : "Confirm & activate"}
                  </button>
                  <button
                    onClick={() => review(row.id, "reject")}
                    disabled={workingId === row.id}
                    className="px-3 py-2 text-xs font-medium rounded-lg text-white bg-red-500 hover:bg-red-600 transition-colors disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Lock } from "lucide-react";
import { toast } from "sonner";
import {
  formatXmr,
  type MoneroPlanId,
} from "@/lib/monero";

interface MoneroPlanQuote {
  id: MoneroPlanId;
  label: string;
  usd: number;
  months: number;
  per: string;
  save: string | null;
  xmr: number;
  uri: string;
  qrDataUri: string;
}

interface MoneroQuote {
  /**
   * Present in the API payload (the server needs it for the `monero:` URI),
   * but intentionally never rendered on a public surface — see the
   * widget-only notice inside the component.
   */
  walletAddress: string;
  rateUsdPerXmr: number | null;
  rateSource: "live" | "manual" | "default";
  hasFixedPlanRates: boolean;
  plans: MoneroPlanQuote[];
}

interface MoneroPayment {
  id: string;
  plan: MoneroPlanId;
  isGift?: boolean;
  giftRecipientUsername?: string | null;
  usdAmount: number;
  xmrAmount: number;
  rateSource: "live" | "manual" | "default";
  walletAddress: string;
  txHash?: string | null;
  status: "pending" | "confirmed" | "rejected" | "expired";
  expiresAt: string;
  createdAt: string;
  /** `monero:` URI for the frozen amount on this ticket. */
  uri?: string | null;
  /** QR for that URI, generated server-side. */
  qrDataUri?: string | null;
}

interface MoneroCheckoutProps {
  selectedPlan: MoneroPlanId;
  onSelectPlan: (plan: MoneroPlanId) => void;
  /**
   * Drop the component's own glass card. Used when the caller already supplies
   * the orange accent card around it (the Premium page), so the block reads as
   * one surface instead of a card inside a card.
   */
  bare?: boolean;
  /**
   * When set, the payment buys the selected plan as a gift for this username
   * instead of activating Premium on the payer's own account.
   */
  giftTo?: string;
}

const RATE_LABEL: Record<MoneroQuote["rateSource"], string> = {
  live: "Live XMR rate",
  manual: "Fixed by operator",
  default: "Fallback rate",
};

const PLAN_LABEL: Record<MoneroPlanId, string> = {
  monthly: "Monthly",
  quarterly: "3 Months",
  halfyearly: "6 Months",
  yearly: "Yearly",
};

/** Seconds left on a ticket, floored at 0. */
function secondsLeft(expiresAt: string): number {
  return Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

function Countdown({ expiresAt }: { expiresAt: string }) {
  const [left, setLeft] = useState(() => secondsLeft(expiresAt));

  useEffect(() => {
    const id = setInterval(() => setLeft(secondsLeft(expiresAt)), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  const hours = Math.floor(left / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  return (
    <span className="tabular-nums">
      {left === 0 ? "expired" : `${hours}h ${String(minutes).padStart(2, "0")}m`}
    </span>
  );
}

export function MoneroCheckout({ selectedPlan, onSelectPlan, bare = false, giftTo }: MoneroCheckoutProps) {
  const { data: session } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [quote, setQuote] = useState<MoneroQuote | null>(null);
  const [quoteError, setQuoteError] = useState(false);
  const [payments, setPayments] = useState<MoneroPayment[]>([]);
  const [txHash, setTxHash] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const isSignedIn = !!session?.user;

  const loadQuote = useCallback(async () => {
    try {
      const res = await fetch("/api/monero/quote", { cache: "no-store" });
      if (!res.ok) throw new Error(`quote ${res.status}`);
      const data = await res.json();
      setQuote(data);
      setQuoteError(false);
    } catch {
      setQuote(null);
      setQuoteError(true);
    }
  }, []);

  const loadPayments = useCallback(async () => {
    if (!isSignedIn) return;
    try {
      const res = await fetch("/api/monero/payments", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setPayments(Array.isArray(data.payments) ? data.payments : []);
    } catch {
      /* the page stays usable without the history */
    }
  }, [isSignedIn]);

  useEffect(() => {
    loadQuote();
  }, [loadQuote]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  const activeQuote = useMemo(
    () => quote?.plans.find((p) => p.id === selectedPlan) ?? null,
    [quote, selectedPlan],
  );

  const openTicket = useMemo(
    () => payments.find((p) => p.status === "pending") ?? null,
    [payments],
  );

  const copyAddress = async (address: string) => {
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Address copied to clipboard");
    } catch {
      toast.error("Could not copy — please select the address manually");
    }
  };

  const submitPayment = async () => {
    if (!activeQuote) return;
    setSubmitting(true);
    try {
      const giftRecipient = typeof giftTo === "string" ? giftTo.trim() : "";
      const res = await fetch("/api/monero/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: selectedPlan,
          txHash: txHash.trim() || undefined,
          ...(giftRecipient ? { giftTo: giftRecipient } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not register your payment");
        return;
      }
      toast.success(
        giftRecipient
          ? `Gift payment registered for @${giftRecipient} — we will confirm it shortly`
          : "Payment registered — we will confirm it shortly",
      );
      setTxHash("");
      await loadPayments();
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSubmitting(false);
    }
  };

  /**
   * The block itself is public: prices, the live rate and the QR code all come
   * from the anonymous quote endpoint. The receive address is deliberately NOT
   * rendered here — it only appears inside the payment ticket that a signed-in
   * user opens. Opening that ticket needs an account, so the primary button
   * routes anonymous visitors to login and brings them straight back here.
   */
  const goToAuth = useCallback(() => {
    const target = pathname?.startsWith("/") ? pathname : "/premium";
    router.push(`/login?callbackUrl=${encodeURIComponent(target)}`);
  }, [pathname, router]);

  const glass =
    "rounded-2xl bg-white/50 dark:bg-white/5 border border-zinc-200 dark:border-zinc-800 p-5";
  // `bare` sits on the orange-tinted panel of /premium. That panel is light in
  // light mode and deep orange-zinc in dark mode, so both text sets are
  // theme-aware instead of hard-coded light.
  const muted = bare
    ? "text-orange-900/70 dark:text-orange-100/80"
    : "text-gray-600 dark:text-gray-400";
  const mutedDim = bare
    ? "text-orange-900/60 dark:text-orange-100/70"
    : "text-gray-500 dark:text-gray-400";
  const planButton = (plan: MoneroPlanQuote) => {
    const base = "relative p-3 rounded-xl text-center transition-all";
    if (selectedPlan === plan.id) {
      return `${base} bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/25`;
    }
    if (bare) {
      return `${base} border border-orange-500/20 bg-white/70 text-gray-700 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10`;
    }
    return `${base} bg-black/5 dark:bg-white/5 text-gray-700 dark:text-gray-400 hover:bg-black/10 dark:hover:bg-white/10 border border-zinc-200 dark:border-white/10`;
  };

  // Anonymous visitors get the whole preview; the button is the only gate.
  let primaryLabel = "Sign in to open a payment ticket";
  if (isSignedIn) {
    const giftName = typeof giftTo === "string" ? giftTo.trim() : "";
    primaryLabel = submitting
      ? "Registering…"
      : giftName
        ? `I have sent the payment for @${giftName}'s gift`
        : "I have sent the payment";
  }

  return (
    <section
      className={[
        bare
          ? "text-gray-900 dark:text-zinc-100"
          : `mb-8 ${glass} border-orange-500/20 dark:border-orange-500/20`,
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          {/* The official Monero mark (press kit), not a text glyph */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/monero-symbol.png"
            width={24}
            height={24}
            alt=""
            aria-hidden="true"
            className="rounded-full"
          />
          <h2 className="text-sm font-semibold text-orange-600 dark:text-orange-400 uppercase tracking-wider">
            Pay with Monero
          </h2>
        </div>
        {quote && (
          <div className="flex flex-col items-end gap-1 text-right">
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full border ${bare ? "border-orange-500/25 text-orange-900/70 dark:border-white/15 dark:text-orange-100/80" : "border-zinc-200 dark:border-white/10 text-gray-600 dark:text-gray-400"} whitespace-nowrap`}
              title={
                quote.rateSource === "default"
                  ? "No live rate and no manual rate configured — amounts use a built-in fallback."
                  : undefined
              }
            >
              {RATE_LABEL[quote.rateSource]}
              {quote.hasFixedPlanRates && " · fixed amounts"}
            </span>
            {quote.rateUsdPerXmr !== null && (
              <span className={`text-[10px] font-mono ${muted} whitespace-nowrap`}>
                1 XMR = ${quote.rateUsdPerXmr.toFixed(2)}
              </span>
            )}
          </div>
        )}
      </div>

      {quoteError && (
        <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-500">
          Monero prices could not be loaded. The wallet may not be configured yet.
        </div>
      )}

      {giftTo?.trim() && (
        <div className="mb-4 rounded-xl border border-purple-500/25 bg-purple-500/10 p-3 text-xs leading-relaxed text-purple-800 dark:text-purple-200">
          🎁 Gift mode: this payment buys Premium for{" "}
          <strong>@{giftTo.trim()}</strong>. Once an admin confirms the
          transfer, the plan is credited to their account.
        </div>
      )}

      {openTicket && isSignedIn ? (
        <OpenTicket ticket={openTicket} onCopy={copyAddress} />
      ) : (
        <>
          {/* Plan selection — same four plans, USD + XMR.
              Shown to everyone: the quote endpoint is public, so a signed-out
              visitor sees prices, the live rate and the QR code. The receive
              address is never part of this preview — it only appears inside
              the payment ticket, which needs a session. */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-5">
            {(quote?.plans ?? []).map((plan) => (
              <button
                key={plan.id}
                onClick={() => onSelectPlan(plan.id)}
                className={planButton(plan)}
              >
                {plan.save && (
                  <span className="absolute -top-2 -right-1 text-[10px] bg-green-500 text-white px-1.5 py-0.5 rounded-full font-bold">
                    -{plan.save}
                  </span>
                )}
                <div className="text-xs opacity-70">{plan.label}</div>
                <div className="text-lg font-bold">
                  ${plan.usd}
                  <span className="text-xs font-normal opacity-70">{plan.per}</span>
                </div>
                <div className="text-[11px] font-mono opacity-80">
                  {formatXmr(plan.xmr)} XMR
                </div>
              </button>
            ))}
          </div>

          {activeQuote && (
            <div className="grid md:grid-cols-[auto_1fr] gap-5 items-start">
              {/* QR — one per plan, straight from the public quote */}
              <div className="flex flex-col items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeQuote.qrDataUri}
                  width={176}
                  height={176}
                  alt={`Monero QR code for ${formatXmr(activeQuote.xmr)} XMR`}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white p-1"
                />
                <div className={`text-[10px] ${muted} text-center max-w-[176px]`}>
                  Scan with any Monero wallet
                </div>
              </div>

              {/* Amount + rate only — the receive address lives in the ticket */}
              <div className="min-w-0 space-y-3">
                <div>
                  <div className={`text-xs ${muted} mb-1`}>
                    Amount · {activeQuote.label}
                  </div>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-3xl font-bold font-mono text-orange-500 leading-none">
                      {formatXmr(activeQuote.xmr)} XMR
                    </span>
                    <span className={`text-sm ${muted}`}>
                      (${activeQuote.usd.toFixed(2)})
                    </span>
                  </div>
                  <div className={`text-[11px] ${mutedDim} mt-1`}>
                    {isSignedIn
                      ? "The amount shown is fixed once the ticket is opened. If the rate moves before you send, you will still be asked for this exact amount."
                      : "Amounts follow the live rate until a payment ticket is opened. Signing in freezes the amount you have to send."}
                  </div>
                </div>

                {/* No receive address here on purpose. The public preview keeps
                    the QR, the amounts and the rate; the address is only ever
                    printed inside the payment ticket. */}
                <div
                  className={`rounded-xl border p-3 ${bare ? "border-orange-500/20 bg-white/60 dark:border-white/10 dark:bg-white/5" : "border-zinc-200 bg-black/5 dark:border-white/10 dark:bg-black/20"}`}
                >
                  <div className={`flex items-start gap-2 text-[11px] leading-relaxed ${mutedDim}`}>
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      The receive address is not shown here — it appears inside
                      your payment ticket, which is also where the amount is
                      frozen.
                    </span>
                  </div>
                </div>

                {isSignedIn && (
                  <div>
                    <label
                      htmlFor="monero-txhash"
                      className={`text-xs ${muted} mb-1 block`}
                    >
                      Transaction hash <span className="opacity-60">(optional)</span>
                    </label>
                    <input
                      id="monero-txhash"
                      value={txHash}
                      onChange={(e) => setTxHash(e.target.value.trim())}
                      placeholder="64 hex characters"
                      maxLength={64}
                      className="w-full px-3 py-2 rounded-lg bg-white dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-xs font-mono text-gray-900 dark:text-gray-100 focus:outline-none focus:border-orange-500"
                    />
                  </div>
                )}

                <button
                  onClick={isSignedIn ? submitPayment : goToAuth}
                  disabled={submitting}
                  className="w-full px-4 py-3 rounded-xl text-sm font-bold bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/25 hover:from-orange-600 hover:to-amber-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {primaryLabel}
                </button>

                {!isSignedIn && (
                  <p className={`text-[11px] ${mutedDim} leading-relaxed`}>
                    Prices, rate and QR code are public — no account needed to
                    look. Signing in opens the ticket that shows the receive
                    address, tracks your transfer and gets your Premium
                    activated.
                  </p>
                )}

                <p className={`text-[11px] ${mutedDim} leading-relaxed`}>
                  No payment ID is required — the amount encoded in the QR code
                  identifies your transfer. Premium is activated once the payment
                  is confirmed by an admin, usually within a few hours.
                </p>
              </div>
            </div>
          )}

          {!activeQuote && !quoteError && (
            <div className={`text-center text-sm ${mutedDim} py-4`}>
              Loading Monero prices…
            </div>
          )}
        </>
      )}

      <p className={`text-center text-[11px] ${mutedDim} mt-4`}>
        Paid on-chain with Monero (XMR) · Prices from{" "}
        {quote?.rateSource === "manual" || quote?.rateSource === "default"
          ? "operator settings"
          : "a public price API"}
      </p>
    </section>
  );
}

function OpenTicket({
  ticket,
  onCopy,
}: {
  ticket: MoneroPayment;
  onCopy: (address: string) => void;
}) {
  const address = ticket.walletAddress;
  // The QR belongs to the frozen amount on the ticket, never to the plan
  // currently highlighted in the Stripe grid.
  const qr = ticket.qrDataUri ?? null;

  return (
    <div className="space-y-4">
      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300">
        ⏳ Open payment ticket — awaiting confirmation.{" "}
        <span className="opacity-70">
          Expires in <Countdown expiresAt={ticket.expiresAt} />
        </span>
      </div>

      <div className="grid md:grid-cols-[auto_1fr] gap-5 items-start">
        {qr && (
          <div className="flex flex-col items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={qr}
              width={176}
              height={176}
              alt={`Monero QR code for ${formatXmr(ticket.xmrAmount)} XMR`}
              className="rounded-xl border border-zinc-200 dark:border-zinc-800"
            />
          </div>
        )}

        <div className="min-w-0 space-y-3">
          <div>
            <div className="text-xs text-gray-600 dark:text-zinc-400 mb-1">
              Plan · {PLAN_LABEL[ticket.plan] ?? ticket.plan}
              {ticket.isGift && ticket.giftRecipientUsername
                ? ` · 🎁 gift for @${ticket.giftRecipientUsername}`
                : ""}
            </div>
            <div className="text-2xl font-bold font-mono text-orange-500">
              {formatXmr(ticket.xmrAmount)} XMR
            </div>
            <div className="text-[11px] text-gray-600 dark:text-zinc-400 mt-1">
              ${ticket.usdAmount.toFixed(2)} · rate{" "}
              {RATE_LABEL[ticket.rateSource].toLowerCase()}
            </div>
          </div>

          <div>
            <div className="text-xs text-gray-600 dark:text-zinc-400 mb-1">Receive address</div>
            <div className="flex items-stretch gap-2">
              <code className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-black/5 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-[11px] font-mono break-all">
                {address}
              </code>
              <button
                onClick={() => onCopy(address)}
                className="px-3 rounded-lg text-xs font-medium bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20 hover:bg-orange-500/20 transition-colors"
              >
                Copy
              </button>
            </div>
          </div>

          {ticket.txHash && (
            <div>
              <div className="text-xs text-gray-600 dark:text-zinc-400 mb-1">Your transaction hash</div>
              <code className="block px-3 py-2 rounded-lg bg-black/5 dark:bg-black/30 border border-zinc-200 dark:border-white/10 text-[11px] font-mono break-all">
                {ticket.txHash}
              </code>
            </div>
          )}

          <p className="text-[11px] text-gray-600 dark:text-zinc-400 leading-relaxed">
            If the ticket expires before your transfer is confirmed, simply open
            a new one — an admin reviews every ticket manually.
          </p>
        </div>
      </div>
    </div>
  );
}

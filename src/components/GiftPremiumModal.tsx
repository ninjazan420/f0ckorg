"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Check,
  Coins,
  Copy,
  CreditCard,
  ExternalLink,
  Gift,
  Loader2,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  PREMIUM_POINT_COST_PER_DAY,
  PREMIUM_REDEEM_ALLOWED_DAYS,
  maxAffordablePremiumDays,
} from "@/lib/premium-points";
import { PointsCalculator } from "@/components/PointsCalculator";
import { MoneroCheckout } from "@/app/premium/components/MoneroCheckout";

type Tab = "points" | "paid";
type GiftMode = "username" | "link";

interface GiftResult {
  type: "link" | "username";
  days: number;
  url?: string;
  recipient?: string;
  endDate?: string | null;
  balanceAfter?: number;
}

const GIFT_PLANS = [
  { id: "monthly", label: "Monthly", price: "$2.99" },
  { id: "quarterly", label: "3 Months", price: "$7.99" },
  { id: "halfyearly", label: "6 Months", price: "$14.99" },
  { id: "yearly", label: "Yearly", price: "$24.99" },
] as const;

type GiftPlanId = (typeof GIFT_PLANS)[number]["id"];

function makeRequestId(): string {
  const c = (typeof globalThis !== "undefined"
    ? globalThis.crypto
    : undefined) as Partial<Crypto> | undefined;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  if (typeof c?.getRandomValues === "function") {
    const bytes = c.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `req-${Date.now()}`;
}

interface GiftPremiumButtonProps {
  /** When set, the recipient is fixed to this profile (no search needed). */
  presetRecipient?: string | null;
  label?: string;
  /** Optional second line for card-style triggers (e.g. points card). */
  subLabel?: string;
  className?: string;
  disabled?: boolean;
  onPointsBalanceChange?: (balance: number) => void;
  onGifted?: () => void;
}

export function GiftPremiumButton({
  presetRecipient,
  label = "Gift Premium",
  subLabel,
  className,
  disabled,
  onPointsBalanceChange,
  onGifted,
}: GiftPremiumButtonProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("points");
  const [mode, setMode] = useState<GiftMode>("username");
  const [recipient, setRecipient] = useState(presetRecipient || "");
  const [days, setDays] = useState<number>(1);
  const [plan, setPlan] = useState<GiftPlanId>("monthly");
  const [payMethod, setPayMethod] = useState<"stripe" | "monero">("stripe");
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<GiftResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [suggestions, setSuggestions] = useState<
    Array<{ id: string; username: string; name: string; avatar?: string }>
  >([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const requestIdRef = useRef<string>(makeRequestId());

  useEffect(() => {
    if (presetRecipient) setRecipient(presetRecipient);
  }, [presetRecipient]);

  // New idempotency key whenever the spending form changes.
  useEffect(() => {
    requestIdRef.current = makeRequestId();
  }, [mode, days, recipient, tab]);

  const loadBalance = useCallback(async () => {
    setBalanceLoading(true);
    try {
      const res = await fetch("/api/user/premium-points", {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setBalance(Number(data.balance) || 0);
      }
    } catch {
      // Balance stays unknown; the calculator hides itself.
    } finally {
      setBalanceLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setError(null);
      void loadBalance();
    } else {
      setResult(null);
      setCopied(false);
      setSuggestions([]);
      setError(null);
    }
  }, [open, loadBalance]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  // Username autofill (same public search endpoint the comment @mention uses).
  useEffect(() => {
    if (presetRecipient || tab !== "paid" && mode !== "username") {
      setSuggestions([]);
      return;
    }
    const query = recipient.trim();
    if (query.length < 1) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/search?q=${encodeURIComponent(query)}&limit=6`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data)) {
          setSuggestions(
            data.filter(
              (u: any) =>
                typeof u?.username === "string" &&
                u.username.toLowerCase() !== query.toLowerCase(),
            ),
          );
          setSearchOpen(true);
        }
      } catch {
        // Search is a convenience only — manual entry keeps working.
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recipient, presetRecipient, mode, tab]);

  const wholeBalance =
    balance !== null && Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const cost = days * PREMIUM_POINT_COST_PER_DAY;
  const canAfford = balance !== null && wholeBalance >= cost;
  const maxDays =
    balance !== null
      ? maxAffordablePremiumDays(wholeBalance, PREMIUM_POINT_COST_PER_DAY)
      : 0;
  const leftoverAfterMaxDays =
    wholeBalance - maxDays * PREMIUM_POINT_COST_PER_DAY;
  const pointsToNextDay = PREMIUM_POINT_COST_PER_DAY - leftoverAfterMaxDays;
  const recipientName = (presetRecipient || recipient).trim();

  const copyLink = async () => {
    if (!result?.url) return;
    try {
      await navigator.clipboard.writeText(result.url);
      setCopied(true);
      toast.success("Gift link copied");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Could not copy — select the link manually");
    }
  };

  const submitPointsGift = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loading) return;
    if (mode === "username" && !recipientName) {
      setError("Enter the username of the person you want to gift.");
      return;
    }
    if (balance !== null && !canAfford) {
      setError(
        `Not enough points — ${PREMIUM_POINT_COST_PER_DAY} points buy one Premium day.`,
      );
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/user/premium-points/gift", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
        },
        body: JSON.stringify({
          mode,
          days,
          ...(mode === "username" ? { recipient: recipientName } : {}),
          requestId: requestIdRef.current,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = data?.error || "Gift failed. Please try again.";
        setError(message);
        toast.error(message);
        return;
      }
      if (typeof data.balanceAfter === "number") {
        setBalance(data.balanceAfter);
        onPointsBalanceChange?.(data.balanceAfter);
      }
      if (data.duplicate) {
        toast.success("Gift already processed");
      }
      if (data.mode === "link" && data.giftUrl) {
        setResult({
          type: "link",
          days: Number(data.days) || days,
          url: data.giftUrl,
          balanceAfter:
            typeof data.balanceAfter === "number"
              ? data.balanceAfter
              : undefined,
        });
        toast.success("Gift link created — points deducted now");
      } else {
        setResult({
          type: "username",
          days: Number(data.days) || days,
          recipient: data.recipient?.username || recipientName,
          endDate: data.endDate || null,
          balanceAfter:
            typeof data.balanceAfter === "number"
              ? data.balanceAfter
              : undefined,
        });
        toast.success(
          `Gift sent to @${data.recipient?.username || recipientName}`,
        );
        if (!presetRecipient) setRecipient("");
      }
      onGifted?.();
      requestIdRef.current = makeRequestId();
      setSuggestions([]);
    } catch {
      const message = "Network error — please try again.";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const startStripeGift = async () => {
    if (loading) return;
    if (!recipientName) {
      setError("Enter the recipient's username first.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan, giftTo: recipientName }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = data?.error || "Checkout could not be started.";
        setError(message);
        toast.error(message);
        return;
      }
      if (data?.url) {
        window.location.href = data.url;
      } else {
        const message = "The payment provider returned no checkout link.";
        setError(message);
        toast.error(message);
      }
    } catch {
      const message = "Network error — please try again.";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const resetResult = () => {
    setResult(null);
    setError(null);
    setCopied(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        className={
          className ||
          "inline-flex items-center gap-1.5 rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 text-xs font-semibold text-purple-700 transition hover:bg-purple-500/15 disabled:cursor-not-allowed disabled:opacity-50 dark:text-purple-300"
        }
      >
        {subLabel ? (
          <span className="flex min-w-0 flex-col items-start">
            <span className="inline-flex items-center gap-1.5">
              <Gift className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {label}
            </span>
            <span className="mt-0.5 text-[10px] font-normal opacity-80">
              {subLabel}
            </span>
          </span>
        ) : (
          <>
            <Gift className="h-3.5 w-3.5" aria-hidden="true" />
            {label}
          </>
        )}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
        <div
          className="fixed inset-0 z-[200] overflow-y-auto bg-black/60 backdrop-blur-sm"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div
            className="flex min-h-full items-center justify-center p-4 sm:p-6"
            onClick={(event) => {
              if (event.target === event.currentTarget) setOpen(false);
            }}
          >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="gift-premium-title"
            className="my-auto w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-purple-500/15 to-pink-500/20 text-purple-600 dark:text-purple-300">
                  <Gift className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2
                    id="gift-premium-title"
                    className="text-base font-bold text-zinc-900 dark:text-zinc-50"
                  >
                    Gift Premium
                  </h2>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {presetRecipient
                      ? `Gift to @${presetRecipient}`
                      : "Send Premium to a username or share a one-time link"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close gift dialog"
                className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="px-5 pb-5 pt-4">
              {result ? (
                <div className="space-y-4">
                  {result.type === "link" ? (
                    <>
                      <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <div className="text-xs leading-relaxed text-emerald-800 dark:text-emerald-200">
                          <strong>
                            {result.days} Premium day{result.days === 1 ? "" : "s"} gift link ready.
                          </strong>{" "}
                          Points are already deducted. Send this link to your
                          friend — it stays valid until redeemed once.
                        </div>
                      </div>
                      {typeof result.balanceAfter === "number" && (
                        <p className="rounded-lg border border-purple-500/20 bg-purple-500/5 p-2.5 text-xs text-zinc-700 dark:text-zinc-200">
                          Remaining points balance:{" "}
                          <strong className="text-purple-700 dark:text-purple-300">
                            {result.balanceAfter.toLocaleString("en-US")} pts
                          </strong>{" "}
                          · covers{" "}
                          {maxAffordablePremiumDays(
                            result.balanceAfter,
                            PREMIUM_POINT_COST_PER_DAY,
                          )}{" "}
                          Premium day
                          {maxAffordablePremiumDays(
                            result.balanceAfter,
                            PREMIUM_POINT_COST_PER_DAY,
                          ) === 1
                            ? ""
                            : "s"}
                          .
                        </p>
                      )}
                      <div className="space-y-2">
                        <label className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          One-time gift link
                        </label>
                        <div className="flex items-stretch gap-2">
                          <input
                            readOnly
                            value={result.url || ""}
                            onFocus={(e) => e.currentTarget.select()}
                            className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 font-mono text-[11px] text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                            aria-label="Gift link"
                          />
                          <button
                            type="button"
                            onClick={() => void copyLink()}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-500"
                          >
                            {copied ? (
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {copied ? "Copied" : "Copy"}
                          </button>
                        </div>
                        <a
                          href={result.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-600 hover:underline dark:text-purple-300"
                        >
                          Open link preview
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      </div>
                      <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                        The recipient redeems the link while signed in; logged-out
                        visitors are invited to create a free account first. Points
                        spent on unredeemed links are not refunded.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={resetResult}
                          className="flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                        >
                          Gift another
                        </button>
                        <button
                          type="button"
                          onClick={() => setOpen(false)}
                          className="flex-1 rounded-lg bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-500"
                        >
                          Done
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        <div className="text-xs leading-relaxed text-emerald-800 dark:text-emerald-200">
                          <strong>
                            {result.days} Premium day{result.days === 1 ? "" : "s"} added to @{result.recipient}.
                          </strong>{" "}
                          They were notified in-app
                          {result.endDate
                            ? ` — their Premium is active until ${new Date(result.endDate).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}.`
                            : "."}{" "}
                          If they have an email on file, a confirmation was sent too.
                        </div>
                      </div>
                      {typeof result.balanceAfter === "number" && (
                        <p className="rounded-lg border border-purple-500/20 bg-purple-500/5 p-2.5 text-xs text-zinc-700 dark:text-zinc-200">
                          Remaining points balance:{" "}
                          <strong className="text-purple-700 dark:text-purple-300">
                            {result.balanceAfter.toLocaleString("en-US")} pts
                          </strong>{" "}
                          · covers{" "}
                          {maxAffordablePremiumDays(
                            result.balanceAfter,
                            PREMIUM_POINT_COST_PER_DAY,
                          )}{" "}
                          Premium day
                          {maxAffordablePremiumDays(
                            result.balanceAfter,
                            PREMIUM_POINT_COST_PER_DAY,
                          ) === 1
                            ? ""
                            : "s"}
                          .
                        </p>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={resetResult}
                          className="flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                        >
                          Gift again
                        </button>
                        <button
                          type="button"
                          onClick={() => setOpen(false)}
                          className="flex-1 rounded-lg bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-500"
                        >
                          Done
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => {
                        setTab("points");
                        setError(null);
                      }}
                      aria-pressed={tab === "points"}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                        tab === "points"
                          ? "bg-white text-purple-700 shadow-sm dark:bg-zinc-800 dark:text-purple-300"
                          : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                      }`}
                    >
                      <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                      Pay with points
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTab("paid");
                        setError(null);
                      }}
                      aria-pressed={tab === "paid"}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                        tab === "paid"
                          ? "bg-white text-purple-700 shadow-sm dark:bg-zinc-800 dark:text-purple-300"
                          : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                      }`}
                    >
                      <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                      Buy for them
                    </button>
                  </div>

                  {tab === "paid" && (
                    <div className="mb-4">
                      <p className="mb-3 rounded-xl border border-purple-500/20 bg-purple-500/5 p-3 text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-300">
                        Buy a Premium plan as a gift — the full term is credited
                        to the recipient&apos;s account, not yours. Pay by card or
                        Monero.
                      </p>
                      {!presetRecipient && (
                        <RecipientInput
                          recipient={recipient}
                          setRecipient={setRecipient}
                          suggestions={suggestions}
                          searchOpen={searchOpen}
                          setSearchOpen={setSearchOpen}
                        />
                      )}
                    </div>
                  )}

                  {tab === "points" && (
                    <>
                      <div className="mb-4 inline-flex w-full rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
                        {(["username", "link"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setMode(m);
                              setError(null);
                            }}
                            aria-pressed={mode === m}
                            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                              mode === m
                                ? "bg-white text-purple-700 shadow-sm dark:bg-zinc-800 dark:text-purple-300"
                                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                            }`}
                          >
                            {m === "username"
                              ? "Send to username"
                              : "Create gift link"}
                          </button>
                        ))}
                      </div>

                      {mode === "username" && !presetRecipient && (
                        <div className="mb-4">
                          <RecipientInput
                            recipient={recipient}
                            setRecipient={setRecipient}
                            suggestions={suggestions}
                            searchOpen={searchOpen}
                            setSearchOpen={setSearchOpen}
                          />
                        </div>
                      )}
                      {mode === "username" && presetRecipient && (
                        <p className="mb-4 rounded-xl border border-purple-500/20 bg-purple-500/5 p-3 text-xs text-zinc-700 dark:text-zinc-200">
                          Sending to{" "}
                          <strong className="text-purple-700 dark:text-purple-300">
                            @{presetRecipient}
                          </strong>
                        </p>
                      )}
                      {mode === "link" && (
                        <p className="mb-4 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-[11px] leading-relaxed text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
                          Creates a one-time gift link you can share anywhere.
                          Points are deducted immediately at creation — the link
                          stays valid until someone redeems it, and is not
                          refunded if left unredeemed.
                        </p>
                      )}

                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900/60">
                        <div>
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            Your balance
                          </span>
                          <strong className="text-base text-purple-700 dark:text-purple-300">
                            {balanceLoading
                              ? "Loading..."
                              : balance === null
                                ? "Unavailable"
                                : `${wholeBalance.toLocaleString("en-US")} pts`}
                          </strong>
                        </div>
                        <div className="text-right">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                            Covers up to
                          </span>
                          <strong className="text-base text-zinc-900 dark:text-zinc-50">
                            {balanceLoading || balance === null
                              ? "…"
                              : `${maxDays} Premium day${maxDays === 1 ? "" : "s"}`}
                          </strong>
                          {balance !== null && (
                            <span className="block text-[10px] text-zinc-500 dark:text-zinc-400">
                              {maxDays > 0
                                ? `${leftoverAfterMaxDays.toLocaleString("en-US")} pts left over · ${pointsToNextDay.toLocaleString("en-US")} pts to next day`
                                : `Need ${pointsToNextDay.toLocaleString("en-US")} more pts for 1 day`}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mb-3 grid grid-cols-3 gap-2">
                        {PREMIUM_REDEEM_ALLOWED_DAYS.map((d) => {
                          const dCost = d * PREMIUM_POINT_COST_PER_DAY;
                          const dRemaining = wholeBalance - dCost;
                          const affordable =
                            balance === null || dRemaining >= 0;
                          return (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setDays(d)}
                              aria-pressed={days === d}
                              className={`rounded-xl border p-2.5 text-center transition ${
                                days === d
                                  ? "border-purple-500 bg-purple-600 text-white shadow-sm"
                                  : "border-zinc-200 bg-white text-zinc-700 hover:border-purple-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                              }`}
                            >
                              <span className="block text-sm font-bold">
                                {d} day{d === 1 ? "" : "s"}
                              </span>
                              <span
                                className={`block text-[10px] font-semibold tabular-nums ${
                                  days === d
                                    ? "text-white/85"
                                    : "text-zinc-500 dark:text-zinc-400"
                                }`}
                              >
                                {dCost.toLocaleString("en-US")} pts
                              </span>
                              {balance !== null && (
                                <span
                                  className={`mt-0.5 block text-[10px] font-medium tabular-nums ${
                                    days === d
                                      ? affordable
                                        ? "text-emerald-200"
                                        : "text-red-200"
                                      : affordable
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-red-500"
                                  }`}
                                >
                                  {affordable
                                    ? `${dRemaining.toLocaleString("en-US")} pts left`
                                    : `Need ${Math.abs(dRemaining).toLocaleString("en-US")} more`}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {balance !== null && (
                        <PointsCalculator
                          balance={wholeBalance}
                          compact
                          fixedDays={days}
                          fixedAction="gift"
                        />
                      )}

                      {balance !== null && !canAfford && (
                        <p
                          role="status"
                          className="mt-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs font-medium text-red-600 dark:text-red-300"
                        >
                          You need{" "}
                          <strong>
                            {(cost - wholeBalance).toLocaleString("en-US")} more
                            points
                          </strong>{" "}
                          for this gift: cost{" "}
                          {cost.toLocaleString("en-US")} pts, your balance{" "}
                          {wholeBalance.toLocaleString("en-US")} pts.
                        </p>
                      )}

                      <form onSubmit={submitPointsGift} className="mt-4">
                        {error && (
                          <p
                            role="alert"
                            className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-300"
                          >
                            {error}
                          </p>
                        )}
                        <button
                          type="submit"
                          disabled={loading || (balance !== null && !canAfford)}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {loading ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              Sending gift…
                            </>
                          ) : mode === "link" ? (
                            `Create ${days}-day gift link · ${cost.toLocaleString("en-US")} pts`
                          ) : (
                            `Gift ${days} day${days === 1 ? "" : "s"} to @${recipientName || "…"} · ${cost.toLocaleString("en-US")} pts`
                          )}
                        </button>
                      </form>
                    </>
                  )}

                  {tab === "paid" && (
                    <>
                      {payMethod === "stripe" && (
                        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {GIFT_PLANS.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setPlan(p.id)}
                              aria-pressed={plan === p.id}
                              className={`rounded-xl border p-2.5 text-center transition ${
                                plan === p.id
                                  ? "border-purple-500 bg-gradient-to-br from-purple-600 to-pink-600 text-white shadow-sm"
                                  : "border-zinc-200 bg-white text-zinc-700 hover:border-purple-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                              }`}
                            >
                              <span className="block text-xs font-semibold">
                                {p.label}
                              </span>
                              <span
                                className={`block text-sm font-bold ${
                                  plan === p.id
                                    ? "text-white"
                                    : "text-purple-700 dark:text-purple-300"
                                }`}
                              >
                                {p.price}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="mb-3 inline-flex w-full rounded-xl bg-zinc-100 p-1 dark:bg-zinc-900">
                        {(["stripe", "monero"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              setPayMethod(m);
                              setError(null);
                            }}
                            aria-pressed={payMethod === m}
                            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                              payMethod === m
                                ? "bg-white text-purple-700 shadow-sm dark:bg-zinc-800 dark:text-purple-300"
                                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                            }`}
                          >
                            {m === "stripe" ? "Card (Stripe)" : "Monero (XMR)"}
                          </button>
                        ))}
                      </div>

                      {error && (
                        <p
                          role="alert"
                          className="mb-3 rounded-xl border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-600 dark:text-red-300"
                        >
                          {error}
                        </p>
                      )}

                      {!recipientName ? (
                        <p className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                          Pick a recipient first — type their username above.
                        </p>
                      ) : payMethod === "stripe" ? (
                        <button
                          type="button"
                          onClick={() => void startStripeGift()}
                          disabled={loading}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {loading ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              Opening checkout…
                            </>
                          ) : (
                            `Buy Premium for @${recipientName}`
                          )}
                        </button>
                      ) : (
                        <div className="rounded-xl border border-orange-500/20 bg-orange-50/60 p-3 dark:border-orange-500/20 dark:bg-orange-950/20">
                          <p className="mb-2 text-[11px] leading-relaxed text-orange-900/80 dark:text-orange-100/80">
                            Pay on-chain for{" "}
                            <strong>@{recipientName}</strong>. An admin confirms
                            the transfer, then the plan is credited to their
                            account.
                          </p>
                          <MoneroCheckout
                            selectedPlan={plan}
                            onSelectPlan={(next) => setPlan(next as GiftPlanId)}
                            giftTo={recipientName}
                            bare
                          />
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function RecipientInput({
  recipient,
  setRecipient,
  suggestions,
  searchOpen,
  setSearchOpen,
}: {
  recipient: string;
  setRecipient: (value: string) => void;
  suggestions: Array<{ id: string; username: string; name: string; avatar?: string }>;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
}) {
  return (
    <div>
      <label
        htmlFor="gift-recipient"
        className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400"
      >
        Recipient username
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
          aria-hidden="true"
        />
        <input
          id="gift-recipient"
          type="text"
          value={recipient}
          onChange={(event) => {
            setRecipient(event.target.value.slice(0, 50));
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => {
            // Delay so a suggestion click registers before closing.
            setTimeout(() => setSearchOpen(false), 150);
          }}
          placeholder="Start typing a username…"
          autoComplete="off"
          maxLength={50}
          className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 pl-9 pr-3 text-sm text-zinc-900 outline-none transition focus:border-purple-400 focus:ring-2 focus:ring-purple-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
        />
        {searchOpen && suggestions.length > 0 && (
          <ul
            role="listbox"
            aria-label="Username suggestions"
            className="absolute left-0 right-0 top-full z-10 mt-1 max-h-48 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900"
          >
            {suggestions.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setRecipient(u.username);
                    setSearchOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-zinc-700 transition hover:bg-purple-50 dark:text-zinc-200 dark:hover:bg-purple-500/10"
                >
                  <span className="font-semibold">@{u.username}</span>
                  {u.name && u.name !== u.username && (
                    <span className="truncate text-[11px] text-zinc-400">
                      {u.name}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { Gift, Loader2, LockKeyhole, CheckCircle2, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { invalidatePremiumSettings } from "@/hooks/usePremiumSettings";

interface Preview {
  valid: boolean;
  status?: "active" | "redeemed";
  days?: number;
  giverName?: string;
  redeemedAt?: string | null;
}

export function GiftClaimClient({
  token,
  preview,
  isSignedIn,
  signedInUsername,
}: {
  token: string;
  preview: Preview;
  isSignedIn: boolean;
  signedInUsername: string | null;
}) {
  const [redeeming, setRedeeming] = useState(false);
  const [claimedDays, setClaimedDays] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const callback = `/gift/${encodeURIComponent(token)}`;
  const days = preview.days ?? claimedDays ?? 0;
  const dayLabel = `${days} Premium day${days === 1 ? "" : "s"}`;

  const redeem = async () => {
    if (redeeming) return;
    setRedeeming(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/premium/gift/${encodeURIComponent(token)}/redeem`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = data?.error || "Could not redeem this gift link.";
        setError(message);
        toast.error(message);
        return;
      }
      setClaimedDays(Number(data.days) || days);
      invalidatePremiumSettings();
      toast.success(`${dayLabel} added to your account!`);
      setTimeout(() => {
        // Full navigation so session/premium hooks refetch with the new grant.
        window.location.assign("/account#section-premium-points");
      }, 1200);
    } catch {
      setError("Network error — please try again.");
      toast.error("Network error — please try again.");
    } finally {
      setRedeeming(false);
    }
  };

  const card =
    "w-full max-w-lg rounded-3xl border border-zinc-200 bg-white/80 p-7 shadow-xl backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/70";

  if (!preview.valid) {
    return (
      <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center px-4 py-12">
        <div className={card}>
          <div className="mb-4 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-red-500/10 text-red-500">
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-red-500">
                Premium gift
              </p>
              <h1 className="text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-zinc-50">
                This gift link is not valid
              </h1>
            </div>
          </div>
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            The link may have been mistyped or removed. Ask the sender for a
            fresh link — points spent on a link are not refundable.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/premium"
              className="inline-flex items-center justify-center rounded-full bg-gradient-to-r from-purple-600 to-pink-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500"
            >
              See Premium
            </Link>
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-full border border-zinc-200 px-5 py-2.5 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              Back home
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (preview.status === "redeemed" && claimedDays === null) {
    return (
      <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center px-4 py-12">
        <div className={card}>
          <div className="mb-4 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-zinc-500/10 text-zinc-500">
              <LockKeyhole className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-purple-600 dark:text-purple-300">
                Premium gift
              </p>
              <h1 className="text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-zinc-50">
                This gift was already redeemed
              </h1>
            </div>
          </div>
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Gift links are one-time only. If you redeemed it, the added Premium
            days are already visible on your account.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/account#section-premium-points"
              className="inline-flex items-center justify-center rounded-full bg-gradient-to-r from-purple-600 to-pink-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500"
            >
              Open my account
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (claimedDays !== null) {
    return (
      <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center px-4 py-12">
        <div className={card}>
          <div className="mb-4 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-500">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-600 dark:text-emerald-400">
                Gift redeemed
              </p>
              <h1 className="text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-zinc-50">
                {claimedDays} Premium day{claimedDays === 1 ? "" : "s"} added
              </h1>
            </div>
          </div>
          <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Redirecting you to your account… Your Premium perks are active
            immediately.
          </p>
          <Link
            href="/account#section-premium-points"
            className="mt-6 inline-flex items-center justify-center rounded-full bg-gradient-to-r from-purple-600 to-pink-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500"
          >
            Open my account now
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-3xl flex-col items-center justify-center px-4 py-12">
      <div className={card}>
        <div className="mb-4 flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-purple-500/15 to-pink-500/15 text-purple-600 dark:text-purple-300">
            <Gift className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-purple-600 dark:text-purple-300">
              Premium gift
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-zinc-50">
              {preview.giverName || "Someone"} sent you {dayLabel}
            </h1>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
          This one-time gift link adds{" "}
          <strong className="text-zinc-900 dark:text-zinc-100">{dayLabel}</strong>{" "}
          of f0ck.org Premium to the account that redeems it. Any Premium time
          you already have is extended, never shortened.
        </p>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300"
          >
            {error}
          </p>
        )}

        {isSignedIn ? (
          <div className="mt-6 space-y-3">
            {signedInUsername && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Signed in as <strong className="text-zinc-800 dark:text-zinc-200">@{signedInUsername}</strong>
              </p>
            )}
            <button
              type="button"
              onClick={() => void redeem()}
              disabled={redeeming}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {redeeming ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Redeeming…
                </>
              ) : (
                `Redeem ${dayLabel}`
              )}
            </button>
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              Gift links can only be redeemed once. Points spent by the sender
              are non-refundable whether redeemed or not.
            </p>
          </div>
        ) : (
          <div className="mt-6 space-y-3">
            <p className="rounded-xl border border-purple-500/20 bg-purple-500/5 p-3 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
              To redeem this gift you need a free f0ck.org account. Create one
              in a moment and you will land right back on this gift link.
            </p>
            <Link
              href={`/register?callbackUrl=${encodeURIComponent(callback)}`}
              className="inline-flex w-full items-center justify-center rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500"
            >
              Create an account to claim it
            </Link>
            <Link
              href={`/login?callbackUrl=${encodeURIComponent(callback)}`}
              className="inline-flex w-full items-center justify-center rounded-xl border border-zinc-200 px-5 py-3 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              I already have an account — sign in
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}

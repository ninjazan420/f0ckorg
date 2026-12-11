"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { AlertTriangle, Loader2, X } from "lucide-react";

interface BanNotice {
  pending: boolean;
  reason?: string | null;
  bannedAt?: string | null;
  bannedUntil?: string | null;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * "5 Dec 2026, 14:00 UTC" — UTC getters on purpose, so every viewer (and any
 * future SSR render) sees the same string for the same instant.
 */
export function formatNoticeDateTime(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${pad2(
    date.getUTCHours(),
  )}:${pad2(date.getUTCMinutes())} UTC`;
}

export interface BanNoticeCopy {
  title: string;
  detail: string;
  /** true while the ban is still in force */
  active: boolean;
}

/**
 * Copy for the states a pending notice can be in: a ban that already ended
 * (temporary ban ran out), a ban that staff lifted early (`bannedUntil` is
 * cleared, the reason is kept for the notice), or — defensively — a ban that
 * is still running.
 */
export function describeBanNotice(notice: BanNotice): BanNoticeCopy {
  const started = formatNoticeDateTime(notice.bannedAt);
  const ends = formatNoticeDateTime(notice.bannedUntil);

  if (!notice.bannedUntil) {
    // A pending notice with no end date is a ban that staff lifted early
    // (`unban` nulls `bannedUntil` but keeps the reason for the notice), or a
    // permanent ban that was ended. Still being banned would mean the account
    // cannot sign in, so the notice always means "you are back".
    return {
      title: "Your ban was lifted",
      detail: started
        ? `Banned ${started} · lifted by staff — your account is usable again.`
        : "Lifted by staff — your account is usable again.",
      active: false,
    };
  }

  const endTime = new Date(notice.bannedUntil).getTime();
  const expired = !Number.isNaN(endTime) && endTime <= Date.now();

  if (expired) {
    return {
      title: "Your ban has ended",
      detail: `Banned ${started ?? "earlier"} · ended ${ends ?? "recently"}. Welcome back — your full account access is restored.`,
      active: false,
    };
  }

  return {
    title: "Your account was banned",
    detail: `Banned ${started ?? "recently"} · ends ${ends ?? "when staff lifts it"}.`,
    active: true,
  };
}

/**
 * Mounted once in the root layout. Calls /api/user/ban-notice after sign-in and
 * shows a fixed, dismissible notice while a ban explanation is pending.
 *
 * It never renders for signed-out visitors, and because it is `fixed` it cannot
 * shift the page layout.
 */
export function BanNoticeBanner() {
  const { data: session, status } = useSession();
  const [notice, setNotice] = useState<BanNotice | null>(null);
  const [dismissing, setDismissing] = useState(false);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [copy, setCopy] = useState<BanNoticeCopy | null>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);

  const isAuthenticated = status === "authenticated" && !!session?.user;

  useEffect(() => {
    if (!isAuthenticated) {
      setNotice(null);
      setCopy(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/user/ban-notice", {
          cache: "no-store",
        });
        if (!response.ok) return;
        const data = (await response.json()) as Partial<BanNotice> | null;
        if (cancelled || !data) return;
        if (!data.pending) {
          setNotice(null);
          setCopy(null);
          return;
        }
        const next: BanNotice = {
          pending: true,
          reason: data.reason ?? null,
          bannedAt: data.bannedAt ?? null,
          bannedUntil: data.bannedUntil ?? null,
        };
        setNotice(next);
        setCopy(describeBanNotice(next));
      } catch (error) {
        // A missing notice must never break the layout.
        console.warn("Failed to load ban notice:", error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, session?.user?.id]);

  const handleDismiss = useCallback(async () => {
    setDismissing(true);
    setDismissError(null);
    try {
      const response = await fetch("/api/user/ban-notice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledged: true }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setNotice(null);
      setCopy(null);
    } catch (error) {
      console.warn("Failed to acknowledge ban notice:", error);
      setDismissError("Could not dismiss — please try again.");
      dismissRef.current?.focus();
    } finally {
      setDismissing(false);
    }
  }, []);

  if (!isAuthenticated || !notice || !copy) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[95] p-3 sm:p-4">
      <div
        role="status"
        aria-live="polite"
        aria-label="Account ban notice"
        className="pointer-events-auto mx-auto flex w-full max-w-3xl items-start gap-3 rounded-2xl border border-red-300 bg-white/95 p-4 shadow-2xl backdrop-blur-sm dark:border-red-900/70 dark:bg-zinc-900/95"
      >
        <span
          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
            copy.active
              ? "bg-red-100 text-red-600 dark:bg-red-950/60 dark:text-red-400"
              : "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400"
          }`}
          aria-hidden="true"
        >
          <AlertTriangle className="h-4 w-4" />
        </span>

        <div className="min-w-0 flex-1 space-y-1">
          <p
            className={`text-sm font-semibold ${
              copy.active
                ? "text-red-700 dark:text-red-300"
                : "text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {copy.title}
          </p>

          {notice.reason && (
            <p className="break-words text-sm text-gray-700 dark:text-zinc-300">
              <span className="font-medium">Reason:</span> {notice.reason}
            </p>
          )}

          <p className="text-xs text-gray-600 dark:text-zinc-400">{copy.detail}</p>

          {copy.active && (
            <p className="text-[11px] text-gray-500 dark:text-zinc-500">
              Browsing still works; posting, uploading and account actions stay
              locked until the ban is lifted.
            </p>
          )}

          {dismissError && (
            <p className="text-[11px] text-red-600 dark:text-red-400" role="alert">
              {dismissError}
            </p>
          )}
        </div>

        <button
          ref={dismissRef}
          type="button"
          onClick={handleDismiss}
          disabled={dismissing}
          aria-label="Dismiss ban notice"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-zinc-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/70 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {dismissing ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <X className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

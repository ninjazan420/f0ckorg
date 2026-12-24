"use client";

import { useMemo, useState } from "react";
import {
  PREMIUM_POINT_COST_PER_DAY,
  PREMIUM_REDEEM_ALLOWED_DAYS,
  maxAffordablePremiumDays,
} from "@/lib/premium-points";

interface PointsCalculatorProps {
  /** Whole points balance (server-derived). */
  balance: number;
  compact?: boolean;
  defaultAction?: "redeem" | "gift";
}

/**
 * Live points calculator shared by the account points card and the gift modal.
 * Uses the same pure pricing helpers as the server so the numbers can never
 * promise a redemption the API would refuse.
 */
export function PointsCalculator({
  balance,
  compact = false,
  defaultAction = "redeem",
}: PointsCalculatorProps) {
  const [days, setDays] = useState<number>(1);
  const [action, setAction] = useState<"redeem" | "gift">(defaultAction);

  const whole = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const maxDays = useMemo(
    () => maxAffordablePremiumDays(whole, PREMIUM_POINT_COST_PER_DAY),
    [whole],
  );
  const maxCost = maxDays * PREMIUM_POINT_COST_PER_DAY;
  const cost = days * PREMIUM_POINT_COST_PER_DAY;
  const remaining = whole - cost;
  const affordable = remaining >= 0;

  return (
    <div
      className={
        compact
          ? "rounded-xl border border-zinc-200/80 bg-white/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/50"
          : "mt-3 rounded-xl border border-purple-500/15 bg-white/50 p-3 dark:border-purple-500/15 dark:bg-zinc-900/40"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Points calculator
        </span>
        <div className="inline-flex rounded-lg border border-zinc-200 p-0.5 text-[11px] dark:border-zinc-700">
          {(["redeem", "gift"] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAction(a)}
              aria-pressed={action === a}
              className={`rounded-md px-2 py-1 font-medium capitalize transition-colors ${
                action === a
                  ? "bg-purple-600 text-white"
                  : "text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-300"
              }`}
            >
              {a}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {PREMIUM_REDEEM_ALLOWED_DAYS.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDays(d)}
            aria-pressed={days === d}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
              days === d
                ? "bg-purple-600 text-white"
                : "border border-zinc-200 bg-white/70 text-zinc-600 hover:border-purple-300 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-300"
            }`}
          >
            {d}d · {(d * PREMIUM_POINT_COST_PER_DAY).toLocaleString("en-US")} pts
          </button>
        ))}
      </div>

      <div className="mt-2.5 space-y-1 text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-400">
        <p>
          {days}d {action === "redeem" ? "redeem" : "gift"}:{" "}
          <strong className="text-zinc-900 dark:text-zinc-100">
            {cost.toLocaleString("en-US")} pts
          </strong>{" "}
          →{" "}
          {affordable ? (
            <>
              <strong className="text-emerald-600 dark:text-emerald-400">
                {remaining.toLocaleString("en-US")} pts left
              </strong>{" "}
              after {action === "redeem" ? "redeeming" : "gifting"}
            </>
          ) : (
            <strong className="text-red-500">
              short by {Math.abs(remaining).toLocaleString("en-US")} pts
            </strong>
          )}
        </p>
        <p>
          Balance:{" "}
          <strong className="text-zinc-900 dark:text-zinc-100">
            {whole.toLocaleString("en-US")} pts
          </strong>{" "}
          · covers up to{" "}
          <strong className="text-purple-600 dark:text-purple-300">
            {maxDays} Premium day{maxDays === 1 ? "" : "s"}
          </strong>
          {maxDays > 0 ? ` (${maxCost.toLocaleString("en-US")} pts)` : ""}.
        </p>
      </div>
    </div>
  );
}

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
  /** When set, the day selection is controlled by the caller (e.g. gift modal). */
  fixedDays?: number;
  /** When set, the action toggle is hidden and this action is used. */
  fixedAction?: "redeem" | "gift";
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
  fixedDays,
  fixedAction,
}: PointsCalculatorProps) {
  const [selectedDays, setSelectedDays] = useState<number>(1);
  const [selectedAction, setSelectedAction] = useState<"redeem" | "gift">(
    defaultAction,
  );

  const days = fixedDays ?? selectedDays;
  const action = fixedAction ?? selectedAction;
  const actionLabel = action === "redeem" ? "redeem" : "gift";

  const whole = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const maxDays = useMemo(
    () => maxAffordablePremiumDays(whole, PREMIUM_POINT_COST_PER_DAY),
    [whole],
  );
  const leftover = whole - maxDays * PREMIUM_POINT_COST_PER_DAY;
  const pointsToNextDay = PREMIUM_POINT_COST_PER_DAY - leftover;
  const cost = days * PREMIUM_POINT_COST_PER_DAY;
  const remaining = whole - cost;
  const affordable = remaining >= 0;
  const shortfall = Math.abs(remaining);
  const maxCost = maxDays * PREMIUM_POINT_COST_PER_DAY;

  const boxClass = compact
    ? "rounded-xl border border-zinc-200/80 bg-white/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/60"
    : "mt-3 rounded-xl border border-purple-500/20 bg-white/60 p-4 dark:border-purple-500/20 dark:bg-zinc-900/50";

  const summaryStats = (
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-lg border border-zinc-200/70 bg-white/60 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/40">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Your balance
        </div>
        <div className="mt-0.5 text-lg font-extrabold tabular-nums leading-tight text-purple-700 dark:text-purple-300">
          {whole.toLocaleString("en-US")} pts
        </div>
        <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
          250 pts = 1 Premium day
        </div>
      </div>
      <div className="rounded-lg border border-zinc-200/70 bg-white/60 p-2.5 dark:border-zinc-800 dark:bg-zinc-950/40">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Covers up to
        </div>
        <div className="mt-0.5 text-lg font-extrabold leading-tight text-zinc-900 dark:text-zinc-50">
          {maxDays} Premium day{maxDays === 1 ? "" : "s"}
        </div>
        <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
          {maxDays > 0
            ? `${leftover.toLocaleString("en-US")} pts left over · ${pointsToNextDay.toLocaleString("en-US")} pts to next day`
            : `You need ${pointsToNextDay.toLocaleString("en-US")} more pts for 1 day`}
        </div>
      </div>
    </div>
  );

  const resultPanel = (
    <div
      className={`rounded-xl border p-3 ${
        affordable
          ? "border-emerald-500/30 bg-emerald-500/10"
          : "border-red-500/30 bg-red-500/10"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            {days} day{days === 1 ? "" : "s"} {actionLabel}
          </span>
          <span className="text-base font-extrabold tabular-nums text-zinc-900 dark:text-zinc-50">
            Cost: {cost.toLocaleString("en-US")} pts
          </span>
        </div>
        <div className="text-right">
          {affordable ? (
            <>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                Left after {action === "redeem" ? "redeeming" : "gifting"}
              </span>
              <span className="text-base font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300">
                {remaining.toLocaleString("en-US")} pts
              </span>
            </>
          ) : (
            <>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-red-600 dark:text-red-300">
                Still needed
              </span>
              <span className="text-base font-extrabold tabular-nums text-red-600 dark:text-red-300">
                {shortfall.toLocaleString("en-US")} pts
              </span>
            </>
          )}
        </div>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-600 dark:text-zinc-300">
        {affordable ? (
          <>
            After {action === "redeem" ? "redeeming" : "gifting"}{" "}
            <strong>{days} day{days === 1 ? "" : "s"}</strong>, your balance is{" "}
            <strong>{remaining.toLocaleString("en-US")} pts</strong>.
            {remaining >= PREMIUM_POINT_COST_PER_DAY
              ? ` That still covers ${Math.floor(remaining / PREMIUM_POINT_COST_PER_DAY)} more Premium day${Math.floor(remaining / PREMIUM_POINT_COST_PER_DAY) === 1 ? "" : "s"}.`
              : ""}
          </>
        ) : (
          <>
            You need{" "}
            <strong>{shortfall.toLocaleString("en-US")} more points</strong> for
            this {actionLabel}: cost {cost.toLocaleString("en-US")} pts,
            balance {whole.toLocaleString("en-US")} pts.
          </>
        )}
      </p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
        Your balance covers up to{" "}
        <strong className="text-zinc-800 dark:text-zinc-200">
          {maxDays} Premium day{maxDays === 1 ? "" : "s"}
        </strong>
        {maxDays > 0
          ? ` (${maxCost.toLocaleString("en-US")} pts, ${leftover.toLocaleString("en-US")} pts left over). ${pointsToNextDay.toLocaleString("en-US")} pts more unlock day ${maxDays + 1}.`
          : `. ${pointsToNextDay.toLocaleString("en-US")} pts more unlock your first Premium day.`}
      </p>
    </div>
  );

  return (
    <div className={boxClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
          Points calculator
        </span>
        {!fixedAction && (
          <div className="inline-flex rounded-lg border border-zinc-200 p-0.5 text-[11px] dark:border-zinc-700">
            {(["redeem", "gift"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => setSelectedAction(a)}
                aria-pressed={action === a}
                className={`rounded-md px-2.5 py-1 font-semibold capitalize transition-colors ${
                  action === a
                    ? "bg-purple-600 text-white"
                    : "text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-300"
                }`}
              >
                {a}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="mt-2.5">{summaryStats}</div>

      {!fixedDays && (
        <div className="mt-2.5 grid grid-cols-3 gap-2">
          {PREMIUM_REDEEM_ALLOWED_DAYS.map((d) => {
            const dCost = d * PREMIUM_POINT_COST_PER_DAY;
            const dRemaining = whole - dCost;
            const canAfford = dRemaining >= 0;
            const active = days === d;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setSelectedDays(d)}
                aria-pressed={active}
                className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                  active
                    ? "border-purple-500 bg-purple-600 text-white shadow-sm"
                    : "border-zinc-200 bg-white/70 text-zinc-700 hover:border-purple-300 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-200"
                }`}
              >
                <span className="block text-xs font-bold">
                  {d} day{d === 1 ? "" : "s"}
                </span>
                <span
                  className={`block text-[10px] font-semibold tabular-nums ${
                    active ? "text-white/85" : "text-zinc-500 dark:text-zinc-400"
                  }`}
                >
                  {dCost.toLocaleString("en-US")} pts
                </span>
                <span
                  className={`mt-0.5 block text-[10px] font-medium tabular-nums ${
                    active
                      ? canAfford
                        ? "text-emerald-200"
                        : "text-red-200"
                      : canAfford
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-red-500"
                  }`}
                >
                  {canAfford
                    ? `${dRemaining.toLocaleString("en-US")} pts left`
                    : `Need ${Math.abs(dRemaining).toLocaleString("en-US")} more`}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3">{resultPanel}</div>
    </div>
  );
}

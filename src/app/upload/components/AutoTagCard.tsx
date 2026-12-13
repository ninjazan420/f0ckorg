"use client";

import { Lock, Sparkles } from "lucide-react";

/**
 * Premium auto-tagging banner for the upload page.
 *
 * Lives directly under the "Tags for all uploads" row and spans the full width
 * of the upload column, so it reads as part of the tagging flow instead of
 * floating between the options and the buttons.
 */
export function AutoTagCard({
  enabled,
  premium,
  anonymous,
  onChange,
}: {
  enabled: boolean;
  premium: boolean;
  anonymous: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-xl border p-3 transition-colors ${
        premium
          ? "border-purple-500/40 bg-gradient-to-r from-purple-500/10 via-pink-500/10 to-orange-500/10"
          : "border-zinc-300/70 bg-gradient-to-r from-purple-500/5 to-pink-500/5 dark:border-zinc-700"
      }`}
    >
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-300">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              Auto-tag this upload
            </span>
            <span className="rounded-full border border-purple-500/30 bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-purple-700 dark:text-purple-300">
              PREMIUM
            </span>
          </div>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            Up to eight tags generated from the image. The 3-tag minimum is
            skipped while this is on.
          </p>
        </div>
        {premium ? (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Auto-tag this upload"
            disabled={anonymous}
            onClick={() => onChange(!enabled)}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              enabled
                ? "border-purple-400 bg-purple-500"
                : "border-zinc-300 bg-zinc-300 dark:border-zinc-600 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                enabled ? "translate-x-6" : "translate-x-0.5"
              }`}
            />
          </button>
        ) : (
          <a
            href="/premium"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:from-purple-500 hover:to-pink-500"
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Unlock
          </a>
        )}
      </div>
      {premium && anonymous && (
        <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
          Auto-tagging is not available for anonymous uploads.
        </p>
      )}
    </div>
  );
}

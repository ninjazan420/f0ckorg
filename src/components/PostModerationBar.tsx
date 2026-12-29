"use client";

import { CheckSquare, Shield, Trash2, X } from "lucide-react";

export type PostModerationAction = "delete" | "setRating";
export type PostModerationRating = "safe" | "sketchy" | "unsafe";

interface PostModerationBarProps {
  selectedCount: number;
  visibleCount: number;
  action: PostModerationAction;
  rating: PostModerationRating;
  reason: string;
  busy: boolean;
  result: { type: "success" | "error"; text: string } | null;
  onActionChange: (action: PostModerationAction) => void;
  onRatingChange: (rating: PostModerationRating) => void;
  onReasonChange: (reason: string) => void;
  onSelectVisible: () => void;
  onClearSelection: () => void;
  onApply: () => void;
  onExit: () => void;
}

export function PostModerationBar({
  selectedCount,
  visibleCount,
  action,
  rating,
  reason,
  busy,
  result,
  onActionChange,
  onRatingChange,
  onReasonChange,
  onSelectVisible,
  onClearSelection,
  onApply,
  onExit,
}: PostModerationBarProps) {
  return (
    <div
      role="region"
      aria-label="Bulk post moderation"
      className="rounded-xl border border-red-200 bg-red-50/90 p-3 shadow-sm backdrop-blur-md dark:border-red-500/30 dark:bg-red-950/30"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white">
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          Mod selection
        </span>
        <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
          {selectedCount} selected
          <span className="ml-1 font-normal text-gray-500 dark:text-gray-400">
            / {visibleCount} visible
          </span>
        </span>

        <button
          type="button"
          onClick={onSelectVisible}
          disabled={busy || visibleCount === 0}
          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-500/30 dark:bg-gray-900/70 dark:text-gray-200"
        >
          <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
          Select visible
        </button>
        <button
          type="button"
          onClick={onClearSelection}
          disabled={busy || selectedCount === 0}
          className="rounded-lg border border-gray-200 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900/70 dark:text-gray-200"
        >
          Clear
        </button>

        <span className="mx-1 hidden h-5 w-px bg-red-200 dark:bg-red-500/30 sm:block" />

        <label className="sr-only" htmlFor="post-mod-bulk-action">
          Moderation action
        </label>
        <select
          id="post-mod-bulk-action"
          value={action}
          onChange={(event) =>
            onActionChange(event.target.value as PostModerationAction)
          }
          disabled={busy}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-800 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        >
          <option value="delete">Delete posts</option>
          <option value="setRating">Change rating</option>
        </select>

        {action === "setRating" && (
          <select
            aria-label="New content rating"
            value={rating}
            onChange={(event) =>
              onRatingChange(event.target.value as PostModerationRating)
            }
            disabled={busy}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-800 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          >
            <option value="safe">→ Safe</option>
            <option value="sketchy">→ Sketchy</option>
            <option value="unsafe">→ Unsafe</option>
          </select>
        )}

        <input
          type="text"
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          disabled={busy}
          maxLength={500}
          placeholder="Reason (logged in mod log)"
          aria-label="Moderation reason"
          className="min-w-[180px] flex-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
        />

        <button
          type="button"
          onClick={onApply}
          disabled={
            busy ||
            selectedCount === 0 ||
            !reason.trim()
          }
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            action === "delete"
              ? "bg-red-600 hover:bg-red-700"
              : "bg-amber-600 hover:bg-amber-700"
          }`}
        >
          {action === "delete" ? (
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {busy
            ? "Applying..."
            : action === "delete"
              ? `Delete ${selectedCount}`
              : `Move ${selectedCount}`}
        </button>

        <button
          type="button"
          onClick={onExit}
          disabled={busy}
          aria-label="Exit mod selection"
          title="Exit mod selection"
          className="inline-flex items-center justify-center rounded-lg border border-transparent p-1.5 text-gray-500 transition-colors hover:bg-white/80 hover:text-gray-800 disabled:opacity-50 dark:text-gray-400 dark:hover:bg-gray-900/70 dark:hover:text-gray-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-gray-600 dark:text-gray-400">
        Click tiles to select or deselect them. {action === "delete"
          ? "Deleting removes the post, media files, comments and references."
          : "Moving changes the content rating immediately (safe → sketchy/unsafe or back)."}
      </p>

      {result && (
        <p
          role="status"
          aria-live="polite"
          className={`mt-2 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
            result.type === "success"
              ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200"
              : "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200"
          }`}
        >
          {result.text}
        </p>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { Flame, Heart, Smile, Sparkles, ThumbsUp } from "lucide-react";
import {
  REACTION_KINDS,
  REACTION_LABELS,
  applyReactionCountDelta,
  applyReactionMine,
  normalizeReactionCounts,
  normalizeReactionKinds,
  type ReactionCountInput,
  type ReactionKind,
  type ReactionPayload,
  type ReactionTargetType,
} from "@/lib/reactions";

export interface ReactionBarProps {
  /** Post route id (`1234` / ObjectId) or a comment ObjectId. */
  targetId: string;
  targetType?: ReactionTargetType;
  /** Server-rendered counts (optional — the bar loads them on mount anyway). */
  initialCounts?: ReactionCountInput;
  /** Server-rendered "my" kinds. */
  initialMine?: unknown;
  /** Extra classes for the wrapper (comment rows will need tighter spacing). */
  className?: string;
  /** Comment rows: icon-only, tighter, counts only when non-zero. */
  compact?: boolean;
  /** Fired with the server payload after a successful toggle. */
  onChanged?: (payload: ReactionPayload) => void;
}

const BUTTON_BASE =
  "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition-colors " +
  "disabled:cursor-wait disabled:opacity-60 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500";

const BUTTON_ACTIVE =
  "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-200 " +
  "ring-1 ring-inset ring-purple-300 dark:ring-purple-700";

const BUTTON_IDLE =
  "bg-white/50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 " +
  "hover:bg-gray-100 dark:hover:bg-gray-700";

const REACTION_ICONS = {
  fire: Flame,
  like: ThumbsUp,
  love: Heart,
  laugh: Smile,
  wow: Sparkles,
} as const;

/**
 * Anonymous reactions for one post (comment mounting comes in a later pass).
 *
 * - Works signed out: the API sets an httpOnly visitor cookie on the first
 *   request; no account, no email, no client-side identity.
 * - Optimistic: the count and the pressed state flip immediately, then the
 *   server payload replaces them. A failed request rolls back and toasts.
 * - `active` is sent explicitly, so a retried / double-clicked request is a
 *   set instead of a second toggle.
 * - One request at a time (`disabled` while pending) — no interleaved toggles.
 * - Hidden when the API says the target is gone (404) or gated (401): the post
 *   already renders its own restricted state.
 */
export function ReactionBar({
  targetId,
  targetType = "post",
  initialCounts,
  initialMine,
  className = "",
  compact = false,
  onChanged,
}: ReactionBarProps) {
  const [counts, setCounts] = useState(() =>
    normalizeReactionCounts(initialCounts),
  );
  const [mine, setMine] = useState<ReactionKind[]>(() =>
    normalizeReactionKinds(initialMine),
  );
  const [pendingKind, setPendingKind] = useState<ReactionKind | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const query = new URLSearchParams({ targetType, targetId });
        const response = await fetch(`/api/reactions?${query.toString()}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (cancelled) return;

        if (response.status === 404 || response.status === 401) {
          setAvailable(false);
          return;
        }
        if (!response.ok) return;

        const data = await response.json().catch(() => null);
        if (cancelled || !data) return;

        if (data.counts) setCounts(normalizeReactionCounts(data.counts));
        setMine(normalizeReactionKinds(data.mine));
      } catch {
        // Offline / aborted: keep whatever counts we render (initial props).
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [targetId, targetType]);

  const handleClick = useCallback(
    async (kind: ReactionKind) => {
      if (pendingKind) return;

      const wasActive = mine.includes(kind);
      const nextActive = !wasActive;
      const previousCounts = counts;
      const previousMine = mine;

      setPendingKind(kind);
      setCounts(applyReactionCountDelta(counts, kind, nextActive ? 1 : -1));
      setMine(applyReactionMine(mine, kind, nextActive));

      try {
        const response = await fetch("/api/reactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ targetType, targetId, kind, active: nextActive }),
        });

        if (response.status === 429) {
          throw new Error("Too many reactions — try again in a minute.");
        }
        if (response.status === 401) {
          throw new Error("Confirm you are 18+ to react to this content.");
        }
        if (!response.ok) {
          throw new Error("Could not save your reaction.");
        }

        const data = (await response.json().catch(() => null)) as
          | ReactionPayload
          | null;
        if (data && data.counts) {
          setCounts(normalizeReactionCounts(data.counts));
          setMine(normalizeReactionKinds(data.mine));
          onChanged?.(data);
        }
      } catch (error) {
        setCounts(previousCounts);
        setMine(previousMine);
        toast.error(
          error instanceof Error ? error.message : "Could not save your reaction.",
        );
      } finally {
        setPendingKind(null);
      }
    },
    [counts, mine, onChanged, pendingKind, targetId, targetType],
  );

  if (!available) return null;

  return (
    <div
      role="group"
      aria-label="Reactions"
      aria-busy={!loaded}
      className={`flex flex-wrap items-center ${compact ? "gap-1" : "gap-1.5"} ${className}`.trim()}
    >
      {REACTION_KINDS.map((kind) => {
        const active = mine.includes(kind);
        const count = counts[kind];
        const Icon = REACTION_ICONS[kind];
        const showCount = !compact || count > 0;
        return (
          <button
            key={kind}
            type="button"
            onClick={() => handleClick(kind)}
            disabled={pendingKind !== null}
            aria-pressed={active}
            aria-busy={pendingKind === kind}
            aria-label={`${REACTION_LABELS[kind]} reaction, ${count}`}
            title={REACTION_LABELS[kind]}
            className={
              compact
                ? `inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[11px] transition-colors disabled:cursor-wait disabled:opacity-60 ${
                    active ? BUTTON_ACTIVE : BUTTON_IDLE
                  }`
                : `${BUTTON_BASE} ${active ? BUTTON_ACTIVE : BUTTON_IDLE}`
            }
          >
            <Icon
              className={compact ? "h-3.5 w-3.5" : "h-4 w-4"}
              strokeWidth={2}
              aria-hidden="true"
            />
            {showCount && (
              <span
                className={`tabular-nums ${compact ? "text-[10px]" : "text-sm"}`}
                aria-hidden="true"
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default ReactionBar;

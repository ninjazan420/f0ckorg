"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  clampTagFollowersCount,
  nextTagFollowersCount,
} from "@/lib/tag-follow";

export function normalizeTagName(name: string): string {
  return name.toLowerCase().trim().replace(/\s+/g, "_");
}

interface ToggleResult {
  following: boolean;
  followersCount: number | null;
}

interface UseTagFavoritesResult {
  favorites: Set<string>;
  loading: boolean;
  pendingTag: string | null;
  error: string | null;
  isAuthenticated: boolean;
  isFollowing: (tagName: string) => boolean;
  toggleTag: (tagName: string) => Promise<ToggleResult>;
  reload: () => void;
}

/**
 * Shared tag-favorite state, wired exclusively to the existing
 * GET/POST/DELETE /api/user/tags endpoints (favorites live on User.tags).
 *
 * Follower counts come from the real `Tag.followersCount` counter
 * (POST/DELETE responses carry `favorite.followersCount`); no fake counts.
 */
export function useTagFavorites(): UseTagFavoritesResult {
  const { status } = useSession();
  const isAuthenticated = status === "authenticated";
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(isAuthenticated);
  const [pendingTag, setPendingTag] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (status !== "authenticated") {
      setFavorites(new Set());
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/user/tags", { cache: "no-store" });
      if (res.status === 401) {
        setFavorites(new Set());
        return;
      }
      if (!res.ok) throw new Error("Failed to load followed tags");
      const data = await res.json();
      const names: string[] = (data.favorites ?? []).map((f: { name: string }) =>
        normalizeTagName(f.name),
      );
      setFavorites(new Set(names));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load followed tags");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    load();
  }, [load]);

  const isFollowing = useCallback(
    (tagName: string) => favorites.has(normalizeTagName(tagName)),
    [favorites],
  );

  const toggleTag = useCallback(
    async (tagName: string): Promise<ToggleResult> => {
      const key = normalizeTagName(tagName);
      const following = favorites.has(key);
      setPendingTag(tagName);
      setError(null);
      try {
        const res = await fetch("/api/user/tags", {
          method: following ? "DELETE" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tag: tagName }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          throw new Error("Please sign in to follow tags.");
        }
        if (res.status === 429) {
          throw new Error("Too many requests. Please try again later.");
        }
        if (res.status === 403) {
          throw new Error(
            data?.error || "Tag favorite limit reached. Upgrade to Premium for more.",
          );
        }
        if (!res.ok) {
          throw new Error(data?.error || "Failed to update tag follow status");
        }
        setFavorites((prev) => {
          const next = new Set(prev);
          if (following) next.delete(key);
          else next.add(key);
          return next;
        });
        const serverCount =
          data?.favorite?.followersCount ?? data?.followersCount ?? null;
        return {
          following: !following,
          followersCount:
            serverCount === null || serverCount === undefined
              ? null
              : clampTagFollowersCount(serverCount),
        };
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update tag follow status");
        return { following, followersCount: null };
      } finally {
        setPendingTag(null);
      }
    },
    [favorites],
  );

  return {
    favorites,
    loading,
    pendingTag,
    error,
    isAuthenticated,
    isFollowing,
    toggleTag,
    reload: load,
  };
}

/**
 * Loads the real follower count for one tag from /api/tags/details.
 * Returns null while loading or when the tag has no count yet.
 */
export function useTagFollowersCount(
  tagName: string,
  initial: number | null = null,
): { count: number | null; loading: boolean; setCount: (n: number) => void } {
  const [count, setCountState] = useState<number | null>(
    initial === null ? null : clampTagFollowersCount(initial),
  );
  const [loading, setLoading] = useState(initial === null);
  const setCount = useCallback(
    (n: number) => setCountState(clampTagFollowersCount(n)),
    [],
  );

  useEffect(() => {
    if (initial !== null) {
      setCountState(clampTagFollowersCount(initial));
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/tags/details?name=${encodeURIComponent(tagName)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const raw = data?.tag?.followersCount;
        setCountState(raw === undefined || raw === null ? 0 : clampTagFollowersCount(raw));
      })
      .catch(() => {
        if (!cancelled) setCountState(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tagName, initial]);

  return { count, loading, setCount };
}

function formatCount(n: number): string {
  return n === 1 ? "1 follower" : `${n.toLocaleString("en-US")} followers`;
}

const sizeClasses: Record<"sm" | "md", string> = {
  sm: "px-3 py-1 text-xs min-w-[92px]",
  md: "px-5 py-1.5 text-sm min-w-[120px]",
};

interface TagFollowButtonProps {
  tagName: string;
  size?: "sm" | "md";
  /** Controlled mode: parent owns state (e.g. TagList bulk fetch). */
  following?: boolean;
  pending?: boolean;
  followersCount?: number | null;
  showCount?: boolean;
  onToggle?: (tagName: string) => void;
}

/**
 * Follow/Unfollow toggle for a tag. Self-sufficient by default (uses
 * useTagFavorites internally); supports controlled mode for list rendering.
 * Shows the real follower count (never a placeholder). Logged-out viewers
 * get a sign-in link instead of a dead button.
 */
export function TagFollowButton({
  tagName,
  size = "md",
  following: controlledFollowing,
  pending: controlledPending,
  followersCount: controlledCount,
  showCount = true,
  onToggle,
}: TagFollowButtonProps) {
  const uncontrolled = useTagFavorites();
  const controlled = controlledFollowing !== undefined;

  const following = controlled ? controlledFollowing : uncontrolled.isFollowing(tagName);
  const pending = controlled
    ? (controlledPending ?? false)
    : uncontrolled.pendingTag === tagName;

  const {
    count,
    loading: countLoading,
    setCount,
  } = useTagFollowersCount(
    tagName,
    controlledCount === undefined ? null : controlledCount,
  );

  if (!controlled && !uncontrolled.isAuthenticated && !uncontrolled.loading) {
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <Link
          href="/login"
          aria-label={`Sign in to follow ${tagName}`}
          className={`inline-flex items-center justify-center rounded-full font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-purple-500 hover:text-purple-600 dark:hover:text-purple-300 transition-colors ${sizeClasses[size]}`}
        >
          + Follow
        </Link>
        {showCount && count !== null && (
          <span className="text-xs text-gray-600 dark:text-zinc-400 tabular-nums">
            <span className="sr-only">{formatCount(count)} for {tagName}</span>
            <span aria-hidden="true">{formatCount(count)}</span>
          </span>
        )}
      </span>
    );
  }

  if (!controlled && uncontrolled.loading) {
    return (
      <div
        role="status"
        aria-label="Loading tag follow status"
        className={`animate-pulse rounded-full bg-gray-200 dark:bg-gray-800 ${sizeClasses[size]}`}
      />
    );
  }

  const handleClick = async () => {
    if (onToggle) {
      onToggle(tagName);
      return;
    }
    const result = await uncontrolled.toggleTag(tagName);
    // Prefer the authoritative server count; fall back to a local step.
    if (result.followersCount !== null) {
      setCount(result.followersCount);
    } else if (count !== null) {
      setCount(nextTagFollowersCount(count, result.following));
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        aria-pressed={following}
        aria-label={following ? `Unfollow ${tagName}` : `Follow ${tagName}`}
        className={`inline-flex items-center justify-center rounded-full font-medium transition-colors disabled:opacity-50 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${sizeClasses[size]} ${
          following
            ? "border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-red-400 hover:text-red-500"
            : "bg-purple-600 text-white hover:bg-purple-700"
        }`}
      >
        {pending ? "Saving…" : following ? "Following" : "+ Follow"}
      </button>
      {showCount &&
        (countLoading && count === null ? (
          <span
            role="status"
            aria-label="Loading follower count"
            className="h-3 w-20 animate-pulse rounded bg-gray-200 dark:bg-gray-800"
          />
        ) : (
          count !== null && (
            <span
              className="text-xs text-gray-600 dark:text-zinc-400 tabular-nums"
              aria-live="polite"
              aria-label={`${formatCount(count)} for ${tagName}`}
            >
              {formatCount(count)}
            </span>
          )
        ))}
      {!controlled && uncontrolled.error && (
        <span
          role="alert"
          className="text-xs text-red-600 dark:text-red-400 max-w-[220px]"
        >
          {uncontrolled.error}
        </span>
      )}
    </span>
  );
}

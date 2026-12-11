"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import type { FollowListType } from "@/lib/follow";

interface FollowUser {
  username: string;
  avatar: string | null;
}

interface FollowListModalProps {
  username: string;
  type: FollowListType;
  onClose: () => void;
}

const PAGE_SIZE = 20;

/**
 * Real follower/following list modal, backed by
 * GET /api/users/[username]/follow?type=. Full loading, error (with retry),
 * empty, and paginated states — no dead buttons.
 */
export function FollowListModal({ username, type, onClose }: FollowListModalProps) {
  const [items, setItems] = useState<FollowUser[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Element that opened the dialog — focus returns there on close.
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  // Keep the newest onClose without re-running the mount effect.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const title = type === "followers" ? "Followers" : "Following";

  const load = useCallback(
    async (pageNum: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetch(
          `/api/users/${encodeURIComponent(username)}/follow?type=${type}&page=${pageNum}&limit=${PAGE_SIZE}`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          throw new Error(
            res.status === 404 ? "User not found" : "Failed to load this list",
          );
        }
        const data = await res.json();
        setItems((prev) => (append ? [...prev, ...(data.items ?? [])] : (data.items ?? [])));
        setTotal(data.total ?? 0);
        setHasMore(!!data.hasMore);
        setPage(data.page ?? pageNum);
      } catch (err) {
        if (!append) setError(err instanceof Error ? err.message : "Failed to load this list");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [username, type],
  );

  useEffect(() => {
    setItems([]);
    setPage(1);
    load(1, false);
  }, [load]);

  useEffect(() => {
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    // Move focus into the dialog for keyboard and screen-reader users.
    dialogRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      // Hand focus back to whatever opened the list.
      previouslyFocusedRef.current?.focus();
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="follow-list-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 bg-black/50 cursor-default"
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl outline-none"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <h2
            id="follow-list-title"
            className="text-base font-semibold text-zinc-900 dark:text-zinc-50"
          >
            {title}{" "}
            <span className="font-normal text-sm text-zinc-500 dark:text-zinc-400 tabular-nums">
              {total}
            </span>
            <span className="sr-only"> of {username}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
            className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 dark:text-zinc-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-3">
          {loading ? (
            <ul className="space-y-2" aria-label={`Loading ${title.toLowerCase()}`}>
              {Array.from({ length: 5 }).map((_, i) => (
                <li key={i} className="flex items-center gap-3 p-2">
                  <div className="h-9 w-9 animate-pulse rounded-full bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-4 w-32 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
                </li>
              ))}
            </ul>
          ) : error ? (
            <div className="px-3 py-8 text-center" role="alert">
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
              <button
                type="button"
                onClick={() => load(1, false)}
                className="mt-3 rounded-full bg-purple-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-purple-700"
              >
                Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                {type === "followers" ? "No followers yet" : "Not following anyone yet"}
              </p>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                {type === "followers"
                  ? "When someone follows this user, they will appear here."
                  : "Accounts this user follows will appear here."}
              </p>
            </div>
          ) : (
            <>
              <ul className="space-y-1">
                {items.map((u) => (
                  <li key={u.username}>
                    <Link
                      href={`/user/${encodeURIComponent(u.username)}`}
                      onClick={onClose}
                      className="flex items-center gap-3 rounded-xl p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      {u.avatar ? (
                        <Image
                          src={getImageUrlWithCacheBuster(u.avatar)}
                          alt={`${u.username}'s avatar`}
                          width={36}
                          height={36}
                          className="h-9 w-9 rounded-full object-cover"
                          unoptimized
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-purple-100 text-sm font-semibold text-purple-700 dark:bg-purple-500/15 dark:text-purple-300"
                        >
                          {u.username.charAt(0).toUpperCase()}
                        </span>
                      )}
                      <span className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                        {u.username}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {hasMore && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => load(page + 1, true)}
                    disabled={loadingMore}
                    className="rounded-full border border-zinc-300 dark:border-zinc-700 px-4 py-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-200 hover:border-purple-500 hover:text-purple-600 dark:hover:text-purple-300 disabled:opacity-50"
                  >
                    {loadingMore ? "Loading…" : "Load more"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

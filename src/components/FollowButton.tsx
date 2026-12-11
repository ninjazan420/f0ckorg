"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { FollowListModal } from "@/components/FollowListModal";
import type { FollowListType } from "@/lib/follow";

interface FollowState {
  followersCount: number;
  followingCount: number;
  isFollowing: boolean;
}

/**
 * Follow/unfollow control for user profiles.
 * - Always shows real follower/following counts (no placeholders).
 * - The toggle button only renders for logged-in viewers on foreign
 *   profiles; own profiles and logged-out viewers see counts only.
 * - Loading, pending, and error states are all explicit — no dead buttons.
 */
export function FollowButton({ username }: { username: string }) {
  const { data: session, status } = useSession();
  const [state, setState] = useState<FollowState | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const viewerUsername = session?.user?.username || session?.user?.name;
  const isOwnProfile =
    !!viewerUsername &&
    viewerUsername.toLowerCase() === username.toLowerCase();
  const canToggle = status === "authenticated" && !isOwnProfile;
  const [openList, setOpenList] = useState<FollowListType | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/users/${encodeURIComponent(username)}/follow`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        throw new Error(
          res.status === 404 ? "User not found" : "Failed to load follow info",
        );
      }
      const data = await res.json();
      setState({
        followersCount: data.followersCount ?? 0,
        followingCount: data.followingCount ?? 0,
        isFollowing: !!data.isFollowing,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load follow info");
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async () => {
    if (!state || pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/users/${encodeURIComponent(username)}/follow`,
        { method: state.isFollowing ? "DELETE" : "POST" },
      );
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        throw new Error("Too many requests. Please try again later.");
      }
      if (!res.ok) {
        throw new Error(data?.error || "Failed to update follow status");
      }
      setState({
        followersCount: data.followersCount ?? state.followersCount,
        followingCount: data.followingCount ?? state.followingCount,
        isFollowing: !!data.following,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update follow status");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {loading || !state ? (
        <div
          aria-label="Loading follow info"
          className="flex items-center gap-x-4 gap-y-2 animate-pulse"
        >
          <div className="h-4 w-24 bg-gray-200 dark:bg-gray-800 rounded" />
          {canToggle && (
            <div className="h-8 w-28 bg-gray-200 dark:bg-gray-800 rounded-full" />
          )}
        </div>
      ) : (
        <>
          <p
            className="text-sm text-gray-500 dark:text-gray-400"
            aria-live="polite"
          >
            <button
              type="button"
              onClick={() => setOpenList("followers")}
              aria-label={`Show followers of ${username}`}
              className="hover:text-purple-600 dark:hover:text-purple-300 hover:underline underline-offset-2"
            >
              <span className="font-semibold text-gray-900 dark:text-gray-100 tabular-nums">
                {state.followersCount}
              </span>{" "}
              {state.followersCount === 1 ? "Follower" : "Followers"}
            </button>
            <span className="mx-1.5 text-gray-300 dark:text-gray-400">·</span>
            <button
              type="button"
              onClick={() => setOpenList("following")}
              aria-label={`Show accounts ${username} follows`}
              className="hover:text-purple-600 dark:hover:text-purple-300 hover:underline underline-offset-2"
            >
              <span className="font-semibold text-gray-900 dark:text-gray-100 tabular-nums">
                {state.followingCount}
              </span>{" "}
              Following
            </button>
          </p>
          {canToggle && (
            <button
              type="button"
              onClick={toggle}
              disabled={pending}
              aria-pressed={state.isFollowing}
              aria-label={
                state.isFollowing
                  ? `Unfollow ${username}`
                  : `Follow ${username}`
              }
              className={`inline-flex items-center justify-center min-w-[120px] px-5 py-1.5 rounded-full text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-wait ${
                state.isFollowing
                  ? "border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-red-400 hover:text-red-500"
                  : "bg-purple-600 text-white hover:bg-purple-700"
              }`}
            >
              {pending ? "Saving…" : state.isFollowing ? "Following" : "Follow"}
            </button>
          )}
        </>
      )}
      {error && (
        <p className="text-xs text-red-600 dark:text-red-400 w-full">
          {error}{" "}
          <button
            type="button"
            onClick={load}
            className="underline hover:no-underline"
          >
            Retry
          </button>
        </p>
      )}
      {openList && (
        <FollowListModal
          username={username}
          type={openList}
          onClose={() => setOpenList(null)}
        />
      )}
    </div>
  );
}

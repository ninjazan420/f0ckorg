"use client";
import Link from "next/link";
import { useEffect, useState, useRef, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useShuffleMode } from "@/hooks/useShuffleMode";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";

function isUserTypingInInput(): boolean {
  const activeElement = document.activeElement;
  const isInputField =
    activeElement instanceof HTMLInputElement ||
    activeElement instanceof HTMLTextAreaElement ||
    activeElement instanceof HTMLSelectElement ||
    activeElement?.getAttribute("contenteditable") === "true";
  return !!isInputField;
}

/** `{ id } | null` neighbour node of the navigation payload. */
function toNeighbourId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const id = (value as { id?: unknown }).id;
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

interface FetchedNeighbours {
  prev: string | null;
  next: string | null;
}

interface PostNavigationProps {
  currentId: string;
  nextPostId?: string | null;
  previousPostId?: string | null;
}

export function PostNavigation({
  currentId,
  nextPostId,
  previousPostId,
}: PostNavigationProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Shuffle mode: the top arrows must land on random posts too, not on the
  // chronological neighbours the server rendered.
  const { shuffle, ready: shuffleReady, seed } = useShuffleMode();
  const { ratings, ready: ratingsReady } = useContentRatingFilter();
  const ratingKey = ratings.join(",");

  // The ratings the server used for the SSR neighbours (`?ratings=` in the
  // current URL). When they match the visitor's filter, the server ids are
  // already filtered and can be shown immediately.
  const urlRatings = searchParams?.get("ratings") ?? "";
  const ssrMatchesFilter = urlRatings === ratingKey;

  const [fetchedFor, setFetchedFor] = useState<
    (FetchedNeighbours & { key: string }) | null
  >(null);
  // A neighbour pair belongs to one post + filter + seed. Keying it (instead of
  // resetting it in an effect) means the previous post's ids are never applied
  // to the next one.
  const neighboursKey = `${currentId}:${ratingKey}:${seed}:${shuffle ? "s" : "c"}`;

  useEffect(() => {
    // Wait until both device-local values are known; otherwise the request
    // would be sent with the defaults and cache a wrong pair.
    if (!shuffleReady || !ratingsReady) return;

    let cancelled = false;
    const params = new URLSearchParams();
    if (shuffle) params.set("shuffle", "1");
    if (ratingKey) params.set("ratings", ratingKey);

    fetch(
      `/api/posts/${encodeURIComponent(currentId)}/navigation?${params.toString()}`,
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setFetchedFor({
          key: neighboursKey,
          prev: toNeighbourId(data.previous),
          next: toNeighbourId(data.next),
        });
      })
      .catch(() => {
        // Keep the server-rendered ids as the fallback.
      });

    return () => {
      cancelled = true;
    };
  }, [currentId, neighboursKey, ratingKey, seed, shuffle, shuffleReady, ratingsReady]);

  const fetched = fetchedFor?.key === neighboursKey ? fetchedFor : null;

  // Filtered neighbours are never offered: without a filtered answer we only
  // fall back to the SSR ids when the server already used the same filter.
  const canUseSsr = ssrMatchesFilter && (shuffleReady ? !shuffle : false);
  const effectivePreviousId = fetched
    ? fetched.prev
    : canUseSsr
      ? previousPostId ?? null
      : null;
  const effectiveNextId = fetched
    ? fetched.next
    : canUseSsr
      ? nextPostId ?? null
      : null;

  const hrefFor = (id: string) => {
    const params = new URLSearchParams();
    if (ratingKey) params.set("ratings", ratingKey);
    const query = params.toString();
    return `/post/${id}${query ? `?${query}` : ""}`;
  };

  const prevHref = effectivePreviousId ? hrefFor(effectivePreviousId) : undefined;
  const nextHref = effectiveNextId ? hrefFor(effectiveNextId) : undefined;

  const [swipeOffset, setSwipeOffset] = useState(0);
  const [swipeDirection, setSwipeDirection] = useState<"left" | "right" | null>(null);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const isSwiping = useRef(false);

  const handleTouchStart = useCallback((e: TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
    isSwiping.current = false;
  }, []);

  const handleTouchMove = useCallback(
    (e: TouchEvent) => {
      const dx = e.touches[0].clientX - touchStartX.current;
      const dy = e.touches[0].clientY - touchStartY.current;

      if (!isSwiping.current) {
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 10) {
          isSwiping.current = true;
        } else if (Math.abs(dy) > 10) {
          return;
        }
      }

      if (!isSwiping.current) return;

      e.preventDefault();

      const clamped = Math.max(-120, Math.min(120, dx));
      setSwipeOffset(clamped);
      setSwipeDirection(dx > 0 ? "right" : "left");
    },
    [],
  );

  const handleTouchEnd = useCallback(() => {
    const threshold = 80;

    if (Math.abs(swipeOffset) >= threshold) {
      const target = swipeOffset > 0 ? prevHref : nextHref;
      if (target) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(target);
      }
    }

    setSwipeOffset(0);
    setSwipeDirection(null);
    isSwiping.current = false;
  }, [swipeOffset, prevHref, nextHref, router]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(pointer: coarse)");
    if (!mediaQuery.matches) return;

    document.addEventListener("touchstart", handleTouchStart, { passive: true });
    document.addEventListener("touchmove", handleTouchMove, { passive: false });
    document.addEventListener("touchend", handleTouchEnd, { passive: true });

    return () => {
      document.removeEventListener("touchstart", handleTouchStart);
      document.removeEventListener("touchmove", handleTouchMove);
      document.removeEventListener("touchend", handleTouchEnd);
    };
  }, [handleTouchStart, handleTouchMove, handleTouchEnd]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (isUserTypingInInput()) {
        return;
      }

      if (
        (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") &&
        prevHref
      ) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(prevHref);
      } else if (
        (e.key === "ArrowRight" || e.key === "d" || e.key === "D") &&
        nextHref
      ) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(nextHref);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentId, previousPostId, nextPostId, router, prevHref, nextHref]);

  const showLeftArrow = swipeOffset > 20 && !!prevHref;
  const showRightArrow = swipeOffset < -20 && !!nextHref;

  return (
    <div className="relative">
      <div
        className="flex items-center justify-between"
        style={{
          transform: `translateX(${swipeOffset * 0.3}px)`,
          transition: swipeOffset === 0 ? "transform 0.2s ease-out" : "none",
        }}
      >
        {prevHref ? (
          <Link
            href={prevHref}
            onClick={() => window.scrollTo({ top: 0, behavior: "instant" })}
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
          >
            ← Previous
          </Link>
        ) : (
          <div className="p-2 invisible">← Previous</div>
        )}

        <Link
          href="/posts"
          onClick={() => window.scrollTo({ top: 0, behavior: "instant" })}
          className="text-gray-600 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400"
        >
          Back to Posts
        </Link>

        {nextHref ? (
          <Link
            href={nextHref}
            onClick={() => window.scrollTo({ top: 0, behavior: "instant" })}
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
          >
            Next →
          </Link>
        ) : (
          <div className="p-2 invisible">Next →</div>
        )}
      </div>

      {showLeftArrow && (
        <div className="absolute left-4 top-1/2 -translate-y-1/2 text-white/80 text-3xl pointer-events-none select-none drop-shadow-lg">
          ←
        </div>
      )}

      {showRightArrow && (
        <div className="absolute right-4 top-1/2 -translate-y-1/2 text-white/80 text-3xl pointer-events-none select-none drop-shadow-lg">
          →
        </div>
      )}
    </div>
  );
}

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

interface RandomNeighbours {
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
  // Shuffle mode: the top arrows must land on random posts too, not on the
  // chronological neighbours the server rendered. The random pair is fetched on
  // mount / post change; the server ids stay the fallback until it arrives.
  const { shuffle, ready: shuffleReady, seed } = useShuffleMode();
  const { ratings } = useContentRatingFilter();
  const [randomFor, setRandomFor] = useState<
    (RandomNeighbours & { key: string }) | null
  >(null);
  const ratingKey = ratings.join(",");
  // A random pair belongs to one post + filter + seed. Keying it (instead of
  // resetting it in an effect) means the previous post's random ids are never
  // applied to the next one.
  const randomKey = `${currentId}:${ratingKey}:${seed}`;

  useEffect(() => {
    if (!shuffleReady || !shuffle) return;

    let cancelled = false;
    const params = new URLSearchParams({ shuffle: "1" });
    if (ratingKey) params.set("ratings", ratingKey);

    fetch(
      `/api/posts/${encodeURIComponent(currentId)}/navigation?${params.toString()}`,
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setRandomFor({
          key: randomKey,
          prev: toNeighbourId(data.previous),
          next: toNeighbourId(data.next),
        });
      })
      .catch(() => {
        // Keep the server-rendered (chronological) ids as the fallback.
      });

    return () => {
      cancelled = true;
    };
  }, [currentId, randomKey, ratingKey, seed, shuffle, shuffleReady]);

  const randomNeighbours =
    shuffleReady && shuffle && randomFor?.key === randomKey ? randomFor : null;
  const shuffleActive = randomNeighbours !== null;
  const effectivePreviousId = shuffleActive
    ? randomNeighbours?.prev ?? null
    : previousPostId ?? null;
  const effectiveNextId = shuffleActive
    ? randomNeighbours?.next ?? null
    : nextPostId ?? null;

  const prevHref = effectivePreviousId ? `/post/${effectivePreviousId}` : undefined;
  const nextHref = effectiveNextId ? `/post/${effectiveNextId}` : undefined;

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
        {effectivePreviousId ? (
          <Link
            href={prevHref!}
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

        {effectiveNextId ? (
          <Link
            href={nextHref!}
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

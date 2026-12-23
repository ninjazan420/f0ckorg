"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { deriveIsAnimated } from "@/lib/media-utils";
import { VideoPlayer } from "@/components/VideoPlayer";
import { GifImage } from "@/components/GifImage";
import { useSettings } from "@/hooks/useSettings";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { useShuffleMode } from "@/hooks/useShuffleMode";
import { useSession } from "next-auth/react";

interface LightboxPost {
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl?: string;
  isVideo?: boolean;
  isAnimated?: boolean;
  contentRating?: string;
  author?: {
    username: string;
  };
  tags?: Array<{ name: string } | string>;
}

interface PostLightboxProps {
  posts: LightboxPost[];
  initialIndex: number;
  onClose: () => void;
  /**
   * Optional neighbouring post ids (e.g. the adjacent posts of the post page).
   * They seed the first hop only; every further hop is learned from
   * `/api/posts/<id>/navigation` so navigation keeps working indefinitely.
   */
  prevPostId?: string | null;
  nextPostId?: string | null;
}

/** Neighbour ids of one post as reported by the navigation endpoint. */
interface NeighbourIds {
  prev: string | null;
  next: string | null;
}

const NO_NEIGHBOURS: NeighbourIds = { prev: null, next: null };

// A click on the media itself toggles zoom — but only when the gesture was a
// genuine tap: minimal movement (no drag) and a short hold time (no long-press).
// Anything else must not toggle zoom.
const TAP_MAX_MOVEMENT_PX = 10;
const TAP_MAX_DURATION_MS = 600;

/**
 * Single source of truth for "was this gesture a tap?" (pure, tested).
 * Drags exceed the movement budget and long-presses exceed the time budget;
 * both must never trigger the tap-only behavior.
 */
export interface TapGesture {
  deltaX: number;
  deltaY: number;
  durationMs: number;
}

export function isTapGesture({
  deltaX,
  deltaY,
  durationMs,
}: TapGesture): boolean {
  if (
    !Number.isFinite(deltaX) ||
    !Number.isFinite(deltaY) ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  ) {
    return false;
  }
  if (durationMs > TAP_MAX_DURATION_MS) return false;
  // Track the full diagonal — a mostly-vertical drag is not a tap either.
  return Math.hypot(deltaX, deltaY) <= TAP_MAX_MOVEMENT_PX;
}

function resolveMediaUrl(post: LightboxPost): string {
  return getImageUrlWithCacheBuster(post.imageUrl);
}

/** Subscribe to `prefers-reduced-motion: reduce` (animations are optional). */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * Map the `/api/feed/<id>` payload to the lightbox display model.
 * Returns null for payloads without a usable id or media URL.
 */
function toLightboxPost(raw: unknown): LightboxPost | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as {
    id?: unknown;
    _id?: unknown;
    title?: unknown;
    imageUrl?: unknown;
    thumbnailUrl?: unknown;
    isAnimated?: unknown;
    contentRating?: unknown;
    meta?: { isVideo?: unknown } | null;
    uploader?: { name?: unknown } | null;
    author?: { username?: unknown } | null;
    tags?: unknown;
  };

  const id =
    typeof data.id === "string" || typeof data.id === "number"
      ? String(data.id)
      : typeof data._id === "string"
        ? data._id
        : "";
  const imageUrl = typeof data.imageUrl === "string" ? data.imageUrl : "";
  if (!id || !imageUrl) return null;

  const authorName =
    typeof data.uploader?.name === "string"
      ? data.uploader.name
      : typeof data.author?.username === "string"
        ? data.author.username
        : null;

  return {
    id,
    title: typeof data.title === "string" ? data.title : "",
    imageUrl,
    thumbnailUrl:
      typeof data.thumbnailUrl === "string" ? data.thumbnailUrl : undefined,
    isVideo: data.meta?.isVideo === true,
    isAnimated: data.isAnimated === true,
    contentRating:
      typeof data.contentRating === "string" ? data.contentRating : undefined,
    author: authorName ? { username: authorName } : undefined,
    tags: Array.isArray(data.tags)
      ? (data.tags as LightboxPost["tags"])
      : undefined,
  };
}

/** One `{ id } | null` neighbour node of the navigation payload. */
function toNeighbourId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const id = (value as { id?: unknown }).id;
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

export function PostLightbox({
  posts,
  initialIndex,
  onClose,
  prevPostId = null,
  nextPostId = null,
}: PostLightboxProps) {
  // The gallery starts from the caller's list and grows with every neighbour
  // that gets loaded (the post page passes a single post plus neighbour ids).
  const [items, setItems] = useState<LightboxPost[]>(posts);
  const itemsRef = useRef<LightboxPost[]>(posts);
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  // Neighbour ids keyed by post id. Seeded from the caller's adjacent ids, so
  // the first hop never needs a request; afterwards every newly shown post
  // learns its own neighbours from `/api/posts/<id>/navigation`. Keeping this
  // per post (instead of two global "next/prev" slots) is what keeps repeated
  // navigation working: the ids can never go stale.
  const [neighbourIds, setNeighbourIds] = useState<
    Record<string, NeighbourIds>
  >(() => {
    const initialPost = posts[initialIndex];
    return initialPost
      ? { [initialPost.id]: { prev: prevPostId, next: nextPostId } }
      : {};
  });
  const neighbourIdsRef = useRef<Record<string, NeighbourIds>>(neighbourIds);
  const [loadingDirection, setLoadingDirection] = useState<
    "prev" | "next" | null
  >(null);
  const [zoom, setZoom] = useState<{
    originX: number;
    originY: number;
  } | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Pointer-down origin of the latest gesture on the media area. Lets the
  // click handler tell a tap (→ zoom) from a drag.
  const mediaGestureRef = useRef<{ x: number; y: number; time: number } | null>(
    null,
  );
  // Restore focus to the element that opened the gallery when it closes.
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  // One in-flight neighbour request at a time (state updates are async).
  const loadingRef = useRef(false);
  const neighborCache = useRef(new Map<string, LightboxPost>());
  // Dedupe in-flight navigation lookups per post id.
  const pendingNeighbours = useRef(new Map<string, Promise<NeighbourIds>>());
  // Bumped whenever the neighbour cache is dropped (mode/filter change), so a
  // request that was already in flight cannot write a stale neighbour pair back
  // into the fresh cache.
  const navGenerationRef = useRef(0);
  // Before the early return (Rules of Hooks): settings for video/GIF autoplay.
  const { settings } = useSettings();
  const { data: session } = useSession();
  const prefersReducedMotion = usePrefersReducedMotion();
  // Site-wide content-rating filter. Until the stored selection is known every
  // post counts as restricted, so excluded media is never rendered sharp for
  // even one frame.
  const {
    ratings: contentRatings,
    ready: ratingsReady,
    isVisible: isRatingSelected,
    isHidden: isRatingFilteredOut,
    isBlurred: isRatingBlurredBySetting,
    blurRestricted,
  } = useContentRatingFilter();
  // Shuffle mode is shared with the /posts listing: while it is on the pager
  // asks the navigation endpoint for random neighbours instead of the
  // chronological ones.
  const { shuffle, ready: shuffleReady, seed } = useShuffleMode();
  // The one reveal the visitor made, keyed by post + filter + blur policy.
  // Keying it means a navigation, a filter change or a blur toggle can never
  // carry a reveal over to the next render.
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const currentPost = items[currentIndex];
  const currentPostId = currentPost?.id ?? null;
  // Two independent reasons put a cover on the media:
  //   1. the rating is filtered out (hidden) — before `ratingsReady` we assume
  //      the worst case;
  //   2. the rating is still selected but "Blur NSFW content" is on.
  // The old code only tested #1 through `isBlurred()`, and `isBlurred()` is
  // *false* for a hidden rating — so a filtered-out post rendered SHARP.
  const ratingFilteredOut =
    !ratingsReady || isRatingFilteredOut(currentPost?.contentRating);
  const ratingBlurredBySetting =
    ratingsReady && isRatingBlurredBySetting(currentPost?.contentRating);
  const ratingRestricted = ratingFilteredOut || ratingBlurredBySetting;
  // A restricted post is only shown after a click on its cover - never on
  // hover, never automatically after mount or navigation. The media element is
  // not rendered at all while covered (no CSS-blur bypass). Anonymous visitors
  // can never reveal sketchy/unsafe media before signing in.
  const revealKey = `${currentPostId ?? ""}:${contentRatings.join(",")}:${
    blurRestricted ? "blur" : "plain"
  }`;
  const anonymousRestricted =
    !session?.user &&
    !!currentPost?.contentRating &&
    currentPost.contentRating !== "safe";
  const mediaHidden =
    ratingRestricted && (revealedKey !== revealKey || anonymousRestricted);
  // A gallery that was opened with neighbour ids (the post page) continues
  // beyond its own list; a self-contained gallery (e.g. a pool) never leaves
  // its own items.
  const chainEnabled = prevPostId !== null || nextPostId !== null;
  // `undefined` means "not known yet" → keep the button available while the
  // lookup runs; `null` means "known to be absent" → hide it.
  const neighbours = currentPostId ? neighbourIds[currentPostId] : undefined;
  const hasPrev =
    currentIndex > 0 || (chainEnabled && neighbours?.prev !== null);
  const hasNext =
    currentIndex < items.length - 1 ||
    (chainEnabled && neighbours?.next !== null);

  /** Swap the loaded list while keeping the imperative ref in sync. */
  const replaceItems = useCallback((next: LightboxPost[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  /** Store the neighbour ids of one post (ref first: callbacks read it). */
  const rememberNeighbours = useCallback(
    (id: string, ids: NeighbourIds) => {
      neighbourIdsRef.current = { ...neighbourIdsRef.current, [id]: ids };
      setNeighbourIds(neighbourIdsRef.current);
    },
    [],
  );

  /**
   * Learn the neighbours of `id` from `/api/posts/<id>/navigation`.
   * Known posts resolve from the map; concurrent callers share one request.
   * A failure is NOT cached (an empty result would end the gallery).
   *
   * The request carries the visitor's selected ratings and - while shuffle
   * mode is on - `shuffle=1`, so the server answers within the readable ∩
   * selected set and picks random posts instead of chronological ones.
   */
  const ensureNeighbours = useCallback(
    async (id: string): Promise<NeighbourIds> => {
      const known = neighbourIdsRef.current[id];
      if (known) return known;

      const pending = pendingNeighbours.current.get(id);
      if (pending) return pending;

      const request = (async (): Promise<NeighbourIds> => {
        const generation = navGenerationRef.current;
        try {
          const params = new URLSearchParams();
          if (shuffle) params.set("shuffle", "1");
          const selectedRatings = contentRatings.join(",");
          if (selectedRatings) params.set("ratings", selectedRatings);
          const query = params.toString();
          const response = await fetch(
            `/api/posts/${encodeURIComponent(id)}/navigation${
              query ? `?${query}` : ""
            }`,
          );
          if (!response.ok) return NO_NEIGHBOURS;
          const data = (await response.json()) as {
            previous?: unknown;
            next?: unknown;
          };
          const ids: NeighbourIds = {
            prev: toNeighbourId(data?.previous),
            next: toNeighbourId(data?.next),
          };
          if (generation === navGenerationRef.current) {
            rememberNeighbours(id, ids);
          }
          return ids;
        } catch (error) {
          console.warn("Failed to load post neighbours:", error);
          return NO_NEIGHBOURS;
        } finally {
          pendingNeighbours.current.delete(id);
        }
      })();

      pendingNeighbours.current.set(id, request);
      return request;
    },
    [contentRatings, rememberNeighbours, shuffle],
  );

  /** Fetch a post once; repeated visits come from the cache. */
  const loadNeighbor = useCallback(
    async (id: string): Promise<LightboxPost | null> => {
      const cached = neighborCache.current.get(id);
      if (cached) return cached;
      try {
        const response = await fetch(`/api/feed/${encodeURIComponent(id)}`);
        if (!response.ok) return null;
        const post = toLightboxPost(await response.json());
        if (post) neighborCache.current.set(id, post);
        return post;
      } catch (error) {
        console.warn("Failed to load neighbouring post:", error);
        return null;
      }
    },
    [],
  );

  /** Stop any playing video before the media changes. */
  const pauseCurrentVideo = useCallback(() => {
    dialogRef.current?.querySelectorAll("video").forEach((video) => {
      video.pause();
    });
  }, []);

  /** Show an already loaded post by id (no request needed). */
  const focusLoadedPost = useCallback((id: string): boolean => {
    const index = itemsRef.current.findIndex((item) => item.id === id);
    if (index < 0) return false;
    setCurrentIndex(index);
    return true;
  }, []);

  /**
   * Move one post in `direction`. Inside the loaded list this is a pure index
   * move; at an edge it resolves the neighbour id of the current post (seeded
   * from the caller's ids on the first hop, learned from
   * `/api/posts/<id>/navigation` afterwards), loads that post and appends /
   * prepends it.
   */
  const goToNeighbour = useCallback(
    async (direction: "prev" | "next") => {
      pauseCurrentVideo();
      setZoom(null);

      const step = direction === "next" ? 1 : -1;
      const list = itemsRef.current;
      // Walk past posts the visitor's rating filter excludes. Landing on one
      // anyway (edge of a self-contained gallery) keeps it blurred, so nothing
      // excluded is ever handed over sharp.
      let targetIndex = currentIndex + step;
      while (
        targetIndex >= 0 &&
        targetIndex < list.length &&
        !isRatingSelected(list[targetIndex]?.contentRating)
      ) {
        targetIndex += step;
      }
      if (targetIndex >= 0 && targetIndex < list.length) {
        setCurrentIndex(targetIndex);
        return;
      }

      // Only filtered posts are left in this direction.
      if (!chainEnabled) {
        const adjacent = currentIndex + step;
        if (adjacent >= 0 && adjacent < list.length) setCurrentIndex(adjacent);
        return;
      }

      const fromId = itemsRef.current[currentIndex]?.id;
      if (!fromId || loadingRef.current) return;
      loadingRef.current = true;
      setLoadingDirection(direction);
      try {
        const ids = await ensureNeighbours(fromId);
        const targetId = direction === "next" ? ids.next : ids.prev;
        if (!targetId) return;

        // Already in the list: just move the index.
        if (focusLoadedPost(targetId)) return;

        const neighbour = await loadNeighbor(targetId);
        if (!neighbour) return;
        // The list may have grown while the request was in flight.
        if (focusLoadedPost(neighbour.id)) return;

        replaceItems(
          direction === "next"
            ? [...itemsRef.current, neighbour]
            : [neighbour, ...itemsRef.current],
        );
        setCurrentIndex(
          direction === "next" ? itemsRef.current.length - 1 : 0,
        );
        // Learn the neighbours of the newly loaded post so the next hop of the
        // same dimension keeps working (instead of leaving a stale id behind).
        void ensureNeighbours(neighbour.id);
      } finally {
        loadingRef.current = false;
        setLoadingDirection(null);
      }
    },
    [
      chainEnabled,
      currentIndex,
      ensureNeighbours,
      focusLoadedPost,
      isRatingSelected,
      loadNeighbor,
      pauseCurrentVideo,
      replaceItems,
    ],
  );

  const goNext = useCallback(() => goToNeighbour("next"), [goToNeighbour]);
  const goPrev = useCallback(() => goToNeighbour("prev"), [goToNeighbour]);

  // Cached neighbour ids are only valid for the mode and filter they were
  // fetched in: the ids the caller passes in are chronological, and a rating
  // change can invalidate every cached pair. Dropping the cache forces the next
  // hop to ask `/navigation` again — with `?shuffle=1&ratings=…` when needed.
  const modeKey = `${shuffle ? "shuffle" : "chronological"}:${
    shuffle ? seed : ""
  }:${contentRatings.join(",")}`;
  const lastModeKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!shuffleReady) return;
    const firstRun = lastModeKeyRef.current === null;
    if (!firstRun && lastModeKeyRef.current === modeKey) return;
    lastModeKeyRef.current = modeKey;
    // A page that loads with shuffle already active must not start from the
    // chronological ids the server rendered into it - only a mode/filter change
    // and the very first shuffle-on observation drop them.
    if (firstRun && !shuffle) return;
    navGenerationRef.current += 1;
    neighbourIdsRef.current = {};
    setNeighbourIds({});
    pendingNeighbours.current.clear();
  }, [modeKey, shuffle, shuffleReady]);

  // Keep the current post's neighbours known at all times — including when the
  // user moved onto an already loaded post instead of fetching a new one.
  useEffect(() => {
    if (!chainEnabled) return;
    if (!currentPostId) return;
    if (neighbourIdsRef.current[currentPostId]) return;
    void ensureNeighbours(currentPostId);
  }, [chainEnabled, currentPostId, ensureNeighbours]);

  // Focus contract (mount/unmount only): remember the trigger, move focus into
  // the dialog, and hand it back when the gallery closes. Kept separate from
  // the key handler below because callers often pass an inline `onClose`
  // arrow — re-running this on every parent render would re-steal focus from
  // whatever control the user had tabbed to and break the focus restore.
  useEffect(() => {
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    // Move focus into the dialog for keyboard users.
    dialogRef.current?.focus();

    return () => {
      // Give focus back to whatever opened the gallery.
      previouslyFocusedRef.current?.focus();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      // Never steal browser/OS shortcuts (Ctrl+A, Cmd+W, ...).
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // Arrow/WASD keys also drive the post page navigation behind the
      // gallery (PostNavigation listens on window). Swallow them at the
      // document level so the page behind never navigates (which would
      // unmount the lightbox) while it is open.
      if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        key === "a" ||
        key === "w" ||
        key === "d" ||
        key === "s"
      ) {
        e.stopPropagation();
      }
      // Leave typing and native video controls alone.
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.closest("input, textarea, select, [contenteditable='true']") ||
          target.closest("video"))
      ) {
        return;
      }
      // WASD and arrows: left/A/W = previous, right/D/S = next. These are the
      // only navigation triggers (scrolling never navigates).
      if (e.key === "ArrowLeft" || e.key === "a" || e.key === "w") {
        e.preventDefault();
        void goPrev();
        return;
      }
      if (e.key === "ArrowRight" || e.key === "d" || e.key === "s") {
        e.preventDefault();
        void goNext();
        return;
      }
      // Focus trap: Tab cycles inside the dialog only.
      if (e.key === "Tab" && dialogRef.current) {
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
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [onClose, goNext, goPrev]);

  // Preload neighbor images so prev/next feels instant. Videos and covered
  // posts (filtered out, or blurred by the blur-NSFW setting) are skipped - the
  // gallery must not download media it is not going to render.
  useEffect(() => {
    const isCovered = (post: LightboxPost) =>
      !ratingsReady ||
      isRatingFilteredOut(post.contentRating) ||
      isRatingBlurredBySetting(post.contentRating);
    const neighbors = [items[currentIndex - 1], items[currentIndex + 1]].filter(
      (post): post is LightboxPost =>
        Boolean(post) && !post.isVideo && !isCovered(post),
    );
    neighbors.forEach((post) => {
      const img = new window.Image();
      img.decoding = "async";
      img.src = resolveMediaUrl(post);
    });
  }, [
    currentIndex,
    items,
    ratingsReady,
    isRatingFilteredOut,
    isRatingBlurredBySetting,
  ]);

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === overlayRef.current) onClose();
  };

  const handleMediaPointerDown = useCallback((e: React.PointerEvent) => {
    mediaGestureRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
  }, []);

  // Click/tap on the image toggles zoom. Drags and long-presses do not.
  // Videos are excluded: clicking toggles native playback.
  const handleMediaClick = useCallback(
    (e: React.MouseEvent) => {
      if (currentPost?.isVideo) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest("button, a, input, select, textarea, [role='button']")
      ) {
        return;
      }
      const gesture = mediaGestureRef.current;
      mediaGestureRef.current = null;
      if (
        gesture &&
        !isTapGesture({
          deltaX: e.clientX - gesture.x,
          deltaY: e.clientY - gesture.y,
          durationMs: Date.now() - gesture.time,
        })
      ) {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      setZoom((previous) =>
        previous
          ? null
          : {
              originX:
                rect.width > 0
                  ? ((e.clientX - rect.left) / rect.width) * 100
                  : 50,
              originY:
                rect.height > 0
                  ? ((e.clientY - rect.top) / rect.height) * 100
                  : 50,
            },
      );
    },
    [currentPost?.isVideo],
  );

  if (!currentPost) return null;

  const displayName = currentPost.title || `Post #${currentPost.id}`;
  const displayUrl = resolveMediaUrl(currentPost);
  const isVideo = currentPost.isVideo;
  const isAnimated = deriveIsAnimated(currentPost);

  const mediaTransform = zoom ? "scale(2)" : undefined;

  const renderMedia = () => {
    // Covered post: the media element is never created. The previous markup
    // rendered it anyway and relied on a CSS blur + a dark overlay, so
    // "inspect element", saving the image or a screenshot handed it over sharp.
    if (mediaHidden) {
      return (
        <div className="relative flex h-[38vh] w-full max-w-xl items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/15 bg-white/5 sm:h-[46vh]">
          {currentPost.id && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/preview/${encodeURIComponent(String(currentPost.id))}`}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-70 blur-xl"
            />
          )}
          <span className="relative z-10 text-[11px] uppercase tracking-[0.2em] text-white/60">
            Blurred preview
          </span>
        </div>
      );
    }
    if (isVideo) {
      return (
        <VideoPlayer
          src={currentPost.imageUrl}
          thumbnailSrc={currentPost.thumbnailUrl}
          width="100%"
          height="auto"
          controls
          // Unreachable while covered: a covered post returns above and never
          // creates the player at all.
          autoPlay={settings.autoplayVideos ?? true}
          muted={settings.muteAutoplay ?? true}
          loop
          className="max-h-[62vh] w-auto sm:max-h-[78vh]"
        />
      );
    }
    if (isAnimated) {
      return (
        <GifImage
          src={displayUrl}
          staticSrc={
            currentPost.thumbnailUrl
              ? getImageUrlWithCacheBuster(currentPost.thumbnailUrl)
              : undefined
          }
          alt={displayName}
          eager
          imgClassName="max-h-[62vh] sm:max-h-[78vh] max-w-full object-contain"
        />
      );
    }
    return (
      <Image
        key={currentPost.id}
        src={displayUrl}
        alt={displayName}
        width={1920}
        height={1080}
        className="max-h-[62vh] max-w-full object-contain sm:max-h-[78vh]"
        unoptimized
        draggable={false}
        priority
      />
    );
  };

  // Big circular arrow buttons over the media. Kept on every screen size:
  // the media area reserves horizontal padding (px-14 / sm:px-20) so the
  // buttons never sit on top of the image itself.
  const navButtonClass =
    "absolute top-1/2 z-10 flex size-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-all hover:bg-white/20 disabled:cursor-wait disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:size-14";

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex flex-col bg-black/95 backdrop-blur-sm"
      onClick={handleOverlayClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Gallery view: ${displayName} (${currentIndex + 1} of ${items.length})`}
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white/70"
        // Scrolling inside the gallery must never navigate or scroll the page
        // behind it: the wheel event stops here (buttons/keys are the only
        // navigation triggers).
        onWheel={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex shrink-0 items-center justify-between px-4 py-3">
          {items.length > 1 ? (
            <div
              className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-sm text-white backdrop-blur-md"
              role="status"
              aria-live="polite"
            >
              <span className="sr-only">Post </span>
              {currentIndex + 1} / {items.length}
            </div>
          ) : (
            <div aria-hidden="true" />
          )}
          <button
            onClick={onClose}
            className="flex size-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            aria-label="Close gallery (Esc)"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        {/* Main content area */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          {/* Prev button */}
          {hasPrev && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void goPrev();
              }}
              disabled={loadingDirection !== null}
              aria-busy={loadingDirection === "prev"}
              className={`${navButtonClass} left-2 sm:left-4`}
              aria-label="Previous post"
              title="Previous post (Left arrow, A or W)"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
          )}

          {/* Media */}
          <div
            className={`relative flex h-full w-full select-none items-center justify-center px-14 py-2 sm:px-20 ${
              isVideo
                ? ""
                : mediaHidden
                  ? ""
                  : zoom
                    ? "cursor-zoom-out"
                    : "cursor-zoom-in"
            }`}
            title={
              isVideo || mediaHidden
                ? undefined
                : zoom
                  ? "Click image to reset zoom"
                  : "Click image to zoom"
            }
            onPointerDown={handleMediaPointerDown}
            onClick={handleMediaClick}
          >
            <div
              className={`${
                prefersReducedMotion
                  ? ""
                  : "transition-transform duration-150 ease-out"
              }`.trim()}
              style={
                mediaTransform
                  ? {
                      transform: mediaTransform,
                      transformOrigin: zoom
                        ? `${zoom.originX}% ${zoom.originY}%`
                        : undefined,
                    }
                  : undefined
              }
            >
              {renderMedia()}
            </div>

            {/* Rating cover: a post outside the visitor's filter - or one the
                "blur NSFW content" setting covers - stays covered until it is
                explicitly revealed. The cover explains the reason and offers
                the setting (or the sign-in) instead of a bare click target. */}
            {mediaHidden && (
              <div className="absolute inset-0 z-[5] flex select-none flex-col items-center justify-center gap-3 bg-black/55 px-6 text-center backdrop-blur-sm">
                <span className="rounded-full border border-white/15 bg-black/70 px-4 py-2 text-sm font-medium text-white">
                  {currentPost.contentRating
                    ? `${currentPost.contentRating.toUpperCase()} `
                    : ""}
                  {!session?.user
                    ? "is blurred until you sign in"
                    : ratingFilteredOut
                      ? "is hidden by your content filter"
                      : "is blurred by your blur-NSFW setting"}
                </span>
                <p className="max-w-xs text-xs leading-relaxed text-white/75">
                  {!session?.user
                    ? "Sketchy and unsafe media is blurred for anonymous visitors. Sign in to view this post."
                    : ratingFilteredOut
                      ? "This rating is switched off in your content settings."
                      : "“Blur NSFW content” is on. Reveal this one post, or change the setting."}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {session?.user && (
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRevealedKey(revealKey);
                      }}
                      className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      aria-label={`Show ${displayName} despite the content rating filter`}
                    >
                      Show post
                    </button>
                  )}
                  <Link
                    href={
                      session
                        ? "/settings#section-content-filters"
                        : `/login?callbackUrl=${encodeURIComponent(
                            `/post/${currentPost.id}`,
                          )}`
                    }
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    className="rounded-lg border border-white/25 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10"
                  >
                    {session ? "Content settings" : "Sign in to view"}
                  </Link>
                </div>
                {!session?.user && (
                  <p className="text-[11px] text-white/60">
                    New to f0ck?{" "}
                    <Link
                      href="/register"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="underline hover:text-white"
                    >
                      Create an account
                    </Link>
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Next button */}
          {hasNext && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void goNext();
              }}
              disabled={loadingDirection !== null}
              aria-busy={loadingDirection === "next"}
              className={`${navButtonClass} right-2 sm:right-4`}
              aria-label="Next post"
              title="Next post (Right arrow, D or S)"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          )}
        </div>

        {/* Bottom info bar */}
        <div className="shrink-0 border-t border-white/10 bg-black/60 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="mx-auto max-w-3xl">
            <div className="flex items-center justify-between gap-3">
              <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-white sm:text-base">
                {displayName}
              </h2>
              <Link
                href={`/post/${currentPost.id}`}
                onClick={(e) => e.stopPropagation()}
                className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white/80 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                aria-label={`Open post page for ${displayName}`}
              >
                Open post
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 7h10v10" />
                  <path d="M7 17 17 7" />
                </svg>
              </Link>
            </div>
            <div className="mt-1 flex items-center gap-3 text-xs text-white/80">
              {currentPost.author && (
                <span className="truncate">{currentPost.author.username}</span>
              )}
              {currentPost.contentRating && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    currentPost.contentRating === "safe"
                      ? "bg-green-500/30 text-green-300"
                      : currentPost.contentRating === "sketchy"
                        ? "bg-yellow-500/30 text-yellow-300"
                        : "bg-red-500/30 text-red-300"
                  }`}
                >
                  {currentPost.contentRating.toUpperCase()}
                </span>
              )}
            </div>
            {currentPost.tags && currentPost.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {currentPost.tags.slice(0, 8).map((tag, i) => {
                  const name = typeof tag === "string" ? tag : tag.name;
                  return (
                    <span
                      key={i}
                      className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/80"
                    >
                      {name}
                    </span>
                  );
                })}
                {currentPost.tags.length > 8 && (
                  <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-white/80">
                    +{currentPost.tags.length - 8}
                  </span>
                )}
              </div>
            )}
            <p className="mt-2 hidden text-[10px] text-white/50 sm:block">
              ← / A / W previous · → / D / S next · Esc close · click image to
              zoom
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Applies the visitor's content-rating filter to a block of *server-rendered*
 * post cards.
 *
 * The related-posts box is a Server Component (its loader also serves the
 * `/api/posts/[id]/related` route), so it cannot read the device-local filter
 * itself. It ships the unfiltered default - crawlers get every card - and tags
 * each card with `data-content-rating` / `data-content-media`. This wrapper
 * then hides the cards the filter excludes and blurs media that may only be
 * shown covered, right after mount.
 *
 * Keeping the cards server-rendered (instead of re-rendering them client-side)
 * is what keeps the crawlable HTML byte-identical for every visitor.
 *
 * Blur rule: `blurNsfw && rating !== "safe" && isVisible(rating)` — the same
 * rule as `PostGrid.shouldBlur`. The previous implementation asked
 * `isRatingBlurred()` (which means "hidden by the filter"), so allowed
 * `sketchy`/`unsafe` thumbnails rendered SHARP even with "Blur NSFW content"
 * enabled.
 */
export function ContentRatingGate({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { ratings, ready, isVisible, isBlurred } = useContentRatingFilter();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    root.querySelectorAll<HTMLElement>("[data-content-rating]").forEach((card) => {
      const rating = card.getAttribute("data-content-rating");
      // Before the stored filter is known the server HTML stays untouched.
      const visible = !ready || isVisible(rating);

      // `hidden` loses against Tailwind's display utilities, so hide via style.
      card.style.display = visible ? "" : "none";
      if (visible) {
        card.removeAttribute("aria-hidden");
        card.removeAttribute("data-rating-hidden");
      } else {
        card.setAttribute("aria-hidden", "true");
        card.setAttribute("data-rating-hidden", "true");
      }

      // Allowed but NSFW: covered while "blur NSFW content" is on.
      const blurred = ready && isBlurred(rating);
      card
        .querySelectorAll<HTMLElement>("[data-content-media]")
        .forEach((media) => media.classList.toggle("blur-md", blurred));
    });
  }, [ratings, ready, isVisible, isBlurred, children]);

  return (
    <div ref={rootRef} className={className}>
      {children}
    </div>
  );
}

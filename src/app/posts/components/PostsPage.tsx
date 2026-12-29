"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { Footer } from "@/components/Footer";
import { PostFilter } from "./PostFilter";
import { PostGrid, POSTS_PER_PAGE, type ModPostOverride } from "./PostGrid";
import { useSearchParams } from "next/navigation";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { filterHidden } from "@/lib/tag-blacklist";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { useShuffleMode } from "@/hooks/useShuffleMode";
import { useSession } from "next-auth/react";
import { ModerationSelectionBadge } from "@/components/ModerationSelectionBadge";
import {
  PostModerationBar,
  type PostModerationAction,
  type PostModerationRating,
} from "@/components/PostModerationBar";
import {
  DEFAULT_CONTENT_FILTER,
  normalizeRatings,
} from "@/lib/content-filter";
import {
  isSearchModeActive,
  parsePostsSearchParams,
  serializePostsSearchParams,
  type PostsMediaType,
} from "@/lib/posts-search-ui";

export type ContentRating = "safe" | "sketchy" | "unsafe";

const dedupeTags = (tags: string[]) => [...new Set(tags.filter(Boolean))];

/** A post as prepared by the server component in `app/posts/page.tsx`. */
export interface InitialPost {
  id: string;
  title: string;
  thumbnail: string;
  imageUrl: string;
  contentRating: ContentRating;
  likes: number;
  comments: number;
  favorites: number;
  mediaType: "image" | "gif" | "video";
  isPinned?: boolean;
  /** Sponsored tile: links through `adUrl` and shows an AD badge. */
  isAd?: boolean;
  adUrl?: string;
  tags: string[];
}

/**
 * Plain-HTML grid for the server-rendered first page of `/posts`.
 *
 * It is rendered on the server (both as real HTML and as the Suspense
 * fallback of the interactive list), which means crawlers and visitors get the
 * exact same markup: a real `<h1>`-anchored page with `<a href="/post/{id}">`
 * tiles and `<img>` thumbnails. No user-agent branching and no hidden text.
 */
export function InitialPostsGrid({
  posts,
  blurRestricted = true,
  modMode = false,
  selectedIds,
  onToggleSelect,
  onVisiblePostIdsChange,
}: {
  posts: InitialPost[];
  /**
   * True for anonymous visitors (and crawlers): restricted ratings are shown
   * as a pixel-blurred preview until sign-in, with no raw media URL in the
   * server-rendered markup. Defaults to true (fail closed - a missing prop
   * must never render restricted media sharp).
   */
  blurRestricted?: boolean;
  modMode?: boolean;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onVisiblePostIdsChange?: (ids: string[]) => void;
}) {
  const visiblePostIdsKey = (posts ?? [])
    .map((post) => String(post.id))
    .join(",");

  useEffect(() => {
    if (!onVisiblePostIdsChange) return;
    onVisiblePostIdsChange(visiblePostIdsKey ? visiblePostIdsKey.split(",") : []);
  }, [visiblePostIdsKey, onVisiblePostIdsChange]);

  if (!posts || posts.length === 0) return null;

  return (
    <div
      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 auto-rows-fr gap-2"
      data-posts-grid="initial"
    >
      {posts.map((post) => {
        const restricted = post.contentRating !== "safe";
        const blurred = blurRestricted && restricted;
        const thumbnailSrc = blurred
          ? `/api/preview/${encodeURIComponent(String(post.id))}`
          : post.thumbnail || post.imageUrl;
        const postId = String(post.id);
        const selected = !!modMode && !!selectedIds?.has(postId);
        const postHref = post.isAd && post.adUrl ? post.adUrl : `/post/${post.id}`;
        return (
          <div key={post.id} data-post-id={post.id}>
            <a
              href={postHref}
              onClick={
                modMode
                  ? (event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onToggleSelect?.(postId);
                    }
                  : undefined
              }
              aria-label={
                modMode
                  ? `${selected ? "Deselect" : "Select"} post: ${post.title}`
                  : undefined
              }
              className={`group relative aspect-square rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
                selected ? "ring-4 ring-red-500 ring-inset" : ""
              }`}
            >
              {modMode && <ModerationSelectionBadge selected={selected} />}
              <span className="relative w-full h-full flex items-center justify-center">
                {thumbnailSrc ? (
                  // Plain <img> on purpose: the server-rendered grid must ship a
                  // crawlable, lazy-loaded thumbnail without next/image markup.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumbnailSrc}
                    alt={post.title}
                    loading="lazy"
                    decoding="async"
                    width={200}
                    height={200}
                    className={`object-contain w-full h-full group-hover:opacity-75 transition-opacity${
                      blurred ? " blur-md scale-105" : ""
                    }`}
                  />
                ) : (
                  <span className="px-2 text-center text-xs text-gray-600 dark:text-gray-400">
                    {post.title}
                  </span>
                )}
                {blurred && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                    <span className="rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-white uppercase">
                      {post.contentRating} · sign in to view
                    </span>
                  </span>
                )}
                <span className="sr-only">{`Open post: ${post.title}`}</span>
              </span>

              {/* Top badge row: pinned flag + content rating */}
              <span className="absolute top-1 sm:top-2 left-1 sm:left-2 right-1 sm:right-2 flex justify-between items-start">
                <span className="flex flex-col gap-0.5 sm:gap-1">
                  {post.isPinned && (
                    <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-amber-500/40 text-white border border-amber-500/50">
                      📌 PINNED
                    </span>
                  )}
                </span>
                {post.isAd ? (
                  <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-blue-400 text-white border border-purple-500/50">
                    AD
                  </span>
                ) : (
                  <span
                    className={`px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium ${
                      post.contentRating === "safe"
                        ? "bg-green-500/40 text-white border border-green-500/50"
                        : post.contentRating === "sketchy"
                          ? "bg-yellow-500/40 text-white border border-yellow-500/50"
                          : "bg-red-500/40 text-white border border-red-500/50"
                    }`}
                  >
                    {post.contentRating.toUpperCase()}
                  </span>
                )}
              </span>

              {/* Bottom info bar: tags, stats, media kind */}
              <span className="absolute bottom-0 left-0 right-0 p-1 sm:p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
                <span className="block space-y-0.5 sm:space-y-1">
                  {post.tags.length > 0 && (
                    <span className="flex flex-wrap gap-0.5">
                      {post.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="px-1 py-0.5 rounded text-[6px] sm:text-[8px] leading-2 sm:leading-3 bg-purple-500/40 text-purple-200 border border-purple-500/30 truncate max-w-[60px] sm:max-w-[80px]"
                        >
                          {tag}
                        </span>
                      ))}
                      {post.tags.length > 3 && (
                        <span className="px-1 py-0.5 rounded text-[6px] sm:text-[8px] leading-2 sm:leading-3 bg-gray-500/40 text-gray-300">
                          +{post.tags.length - 3}
                        </span>
                      )}
                    </span>
                  )}
                  <span className="flex items-center justify-between text-gray-300 text-[8px] sm:text-[10px]">
                    <span className="flex items-center gap-1 sm:gap-2">
                      <span className="flex items-center gap-0.5">
                        <span className="opacity-60">👍</span>
                        <span data-like-count={post.id}>{post.likes}</span>
                      </span>
                      <span className="flex items-center gap-0.5">
                        <span className="opacity-60">❤️</span>
                        <span data-favorite-count={post.id}>
                          {post.favorites}
                        </span>
                      </span>
                      <span className="flex items-center gap-0.5">
                        <span className="opacity-60">💬</span>
                        <span data-comment-count={post.id}>
                          {post.comments}
                        </span>
                      </span>
                    </span>
                    <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-gray-500/40 text-white border border-gray-500/50">
                      {post.mediaType === "gif"
                        ? "🎞️ GIF"
                        : post.mediaType === "video"
                          ? "🎬 VID"
                          : "🖼️ PIC"}
                    </span>
                  </span>
                </span>
              </span>
            </a>
          </div>
        );
      })}
    </div>
  );
}

interface PostsPageProps {
  /**
   * Posts for the page the server rendered. Page 1 for `/posts`, page N for
   * `/posts?page=N`.
   */
  initialPosts?: InitialPost[];
  /** Page number the server-rendered posts belong to (defaults to 1). */
  initialPage?: number;
  /** Total page count for the unfiltered list (server-side count). */
  initialTotalPages?: number;
  /** Server-resolved auth state for the server-rendered grid. */
  viewerAuthenticated?: boolean;
}

export function PostsPage({
  initialPosts = [],
  initialPage = 1,
  initialTotalPages = 1,
  viewerAuthenticated = false,
}: PostsPageProps = {}) {
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const isStaff =
    !!session?.user?.role &&
    ["moderator", "admin"].includes(session.user.role);
  // Staff-only bulk moderation mode (toggle tiles, then delete or move rating).
  const [modMode, setModMode] = useState(false);
  const [selectedPostIds, setSelectedPostIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [visiblePostIds, setVisiblePostIds] = useState<string[]>([]);
  const [modOverrides, setModOverrides] = useState<
    Record<string, ModPostOverride>
  >({});
  const [modAction, setModAction] =
    useState<PostModerationAction>("delete");
  const [modRating, setModRating] =
    useState<PostModerationRating>("safe");
  const [modReason, setModReason] = useState(
    "Bulk moderation from posts page",
  );
  const [modBusy, setModBusy] = useState(false);
  const [modResult, setModResult] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  // The ONE site-wide content-rating filter (shared with the pools page).
  // Local rating storage is gone: this hook owns the value, the toggles and
  // the cross-tab sync.
  const {
    ratings: contentRatings,
    ready: contentRatingsReady,
    setRatings: setContentRatings,
  } = useContentRatingFilter();
  // Personal tag blacklist (localStorage on the client, account when signed in).
  const { hiddenTags } = useTagBlacklist();
  // Site-wide shuffle mode. Persisted in localStorage only - deliberately no
  // URL parameter, so the canonical for /posts stays /posts.
  const {
    shuffle,
    ready: shuffleReady,
    seed: shuffleSeed,
    toggle: toggleShuffle,
  } = useShuffleMode();
  // The blacklist is only known on the client. Keep the first client render
  // identical to the server HTML, then filter the static grid.
  const [blacklistReady, setBlacklistReady] = useState(false);
  useEffect(() => {
    setBlacklistReady(true);
  }, []);
  const [infiniteScroll, setInfiniteScroll] = useState(false);
  const [loading] = useState(false);
  const [totalPages, setTotalPages] = useState(
    Math.max(1, initialTotalPages),
  );

  /**
   * True while the server-rendered page is still an accurate view of what the
   * visitor should see (the page the server rendered, no filters, "safe"
   * ratings). Hydration starts on `true`, which keeps the SSR grid identical to
   * the server HTML; every interaction that invalidates it switches to the
   * fetching `PostGrid` instead of blanking the list.
   */
  const [initialViewActive, setInitialViewActive] = useState(true);
  const [showFeedback, setShowFeedback] = useState<{
    message: string;
    type: "success" | "info";
  } | null>(null);

  // Derive initial page from URL once on mount (`?page=N`, legacy `?offset=N`)
  const [currentPage, setCurrentPage] = useState(() => {
    const pageParam = searchParams?.get("page");
    if (pageParam) {
      const parsedPage = Number.parseInt(pageParam, 10);
      if (Number.isFinite(parsedPage) && parsedPage >= 1) return parsedPage;
    }

    const offsetParam = searchParams?.get("offset");
    if (offsetParam) {
      return Math.floor(parseInt(offsetParam || "0", 10) / POSTS_PER_PAGE) + 1;
    }

    return Math.max(1, initialPage);
  });

  const [filters, setFilters] = useState({
    searchText: "",
    tags: [] as string[],
    uploader: "",
    commenter: "",
    minLikes: 0,
    dateFrom: "",
    dateTo: "",
    sortBy: "newest" as "newest" | "oldest" | "most_liked" | "most_commented",
    author: "",
    likedBy: "",
    favoritedBy: "",
    dislikedBy: "",
    // Media-type + semantic filter. Both are part of the search-mode switch:
    // as soon as one is set, the grid reads `/api/search` instead of `/api/feed`.
    mediaType: "all" as PostsMediaType,
    semantic: false,
    following: false,
  });

  // Track whether initial URL params have been consumed
  const initialUrlParamsConsumed = useRef(false);
  // False until the URL has been read into `filters`. Child effects (e.g. the
  // filter bar's `?uploader=` sync) run before this component's effects, so any
  // URL write before this flips would strip a deep-linked `?search=...`.
  const urlHydrated = useRef(false);
  // Track whether a filter change was user-initiated (to reset page)
  const userFilterChange = useRef(false);
  // Track the last URL offset we synced to, to prevent loops
  const lastSyncedOffset = useRef<number | null>(null);
  // Signature of the ratings the current view was built for. It starts at the
  // anonymous default (= what the server rendered), so the first `ready` pass
  // with the default selection keeps the static grid; any other selection
  // (stored, toggled here or on the pools page) drops it.
  const appliedRatingsRef = useRef(DEFAULT_CONTENT_FILTER.join(","));

  useEffect(() => {
    if (!contentRatingsReady) return;
    const signature = contentRatings.join(",");
    if (appliedRatingsRef.current === signature) return;
    appliedRatingsRef.current = signature;
    // The server-rendered page no longer matches the filter, and results shift
    // between pages, so restart at page 1 and let the fetching grid answer.
    setInitialViewActive(false);
    setCurrentPage(1);
    lastSyncedOffset.current = 0;
  }, [contentRatings, contentRatingsReady]);

  /**
   * Shuffle mode lives in localStorage, so it only becomes known after mount.
   * The server-rendered grid is never shuffled: a restored or newly toggled
   * shuffle drops it and lets the fetching grid answer with the seeded order.
   * Enabling starts at page 1 (the shuffled order has no relation to the
   * current page position), disabling keeps the page the visitor is on and
   * shows that page of the normal order again.
   */
  const appliedShuffleRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!shuffleReady) return;

    if (appliedShuffleRef.current === null) {
      // First read of the stored value: no page reset, only drop the static
      // grid when shuffle was already on.
      appliedShuffleRef.current = shuffle;
      if (shuffle) setInitialViewActive(false);
      return;
    }

    if (appliedShuffleRef.current === shuffle) return;
    appliedShuffleRef.current = shuffle;
    setInitialViewActive(false);

    if (shuffle) {
      setCurrentPage(1);
      lastSyncedOffset.current = 0;
    }
  }, [shuffle, shuffleReady]);

  // Legacy deep links may still carry `?contentRating=...`. Apply them to the
  // shared filter exactly once, then strip the parameter (it must never stay
  // in the URL - the filter lives in the shared storage, not the address).
  const legacyRatingUrlConsumed = useRef(false);
  useEffect(() => {
    if (!contentRatingsReady || legacyRatingUrlConsumed.current) return;
    legacyRatingUrlConsumed.current = true;

    const params = new URLSearchParams(window.location.search);
    const requested = params.getAll("contentRating");
    if (requested.length === 0) return;

    params.delete("contentRating");
    const cleanUrl = `${window.location.pathname}${params.toString() ? "?" + params.toString() : ""}`;
    window.history.replaceState({ path: cleanUrl }, "", cleanUrl);

    const validRatings = normalizeRatings(requested);
    if (
      validRatings.length > 0 &&
      validRatings.join(",") !== contentRatings.join(",")
    ) {
      setContentRatings(validRatings);
    }
  }, [contentRatings, contentRatingsReady, setContentRatings]);

  // Consume URL query parameters once on mount
  useEffect(() => {
    if (!searchParams) return;
    if (initialUrlParamsConsumed.current) return;
    initialUrlParamsConsumed.current = true;

    const authorParam = searchParams.get("author") || "";
    const likedByParam =
      searchParams.get("liked_by") || searchParams.get("liked") || "";
    const favoritedByParam =
      searchParams.get("favorited_by") || searchParams.get("favorited") || "";
    const dislikedByParam =
      searchParams.get("disliked_by") || searchParams.get("disliked") || "";
    // `?search=`, `?type=`, `?semantic=1` and repeated `?tag=` are the search
    // contract; the same parser is used for back/forward and for writing the
    // URL back, so all three paths agree.
    const urlSearch = parsePostsSearchParams(searchParams);
    const followingParam = searchParams.get("following") === "1";

    setFilters((prev) => ({
      ...prev,
      author: authorParam,
      likedBy: likedByParam,
      favoritedBy: favoritedByParam,
      dislikedBy: dislikedByParam,
      searchText: urlSearch.searchText,
      mediaType: urlSearch.mediaType,
      semantic: urlSearch.semantic,
      following: followingParam,
      tags: urlSearch.tags.length > 0 ? urlSearch.tags : prev.tags,
    }));

    // A URL that already carries a filter no longer matches the unfiltered
    // first page from the server.
    if (
      authorParam ||
      likedByParam ||
      favoritedByParam ||
      dislikedByParam ||
      urlSearch.tags.length > 0 ||
      followingParam ||
      isSearchModeActive(urlSearch)
    ) {
      setInitialViewActive(false);
    }

    // From here on the controls may write the URL back.
    urlHydrated.current = true;
  }, [searchParams]);

  // Update URL when page changes (pagination without infinite scroll)
  useEffect(() => {
    if (typeof window === "undefined" || infiniteScroll) return;

    const newOffset = (currentPage - 1) * POSTS_PER_PAGE;

    // Skip if we already synced this exact offset
    if (lastSyncedOffset.current === newOffset) return;
    lastSyncedOffset.current = newOffset;

    const params = new URLSearchParams(window.location.search);

    // `/posts?page=N` is the canonical pagination URL the metadata advertises,
    // so pagination writes it (and drops the legacy `offset`, which the initial
    // page state still reads for old links). Otherwise an offset URL would
    // canonicalise back to `/posts` and stay unindexable.
    if (currentPage <= 1) {
      params.delete("page");
    } else {
      params.set("page", currentPage.toString());
    }
    params.delete("offset");

    const newUrl = `${window.location.pathname}${params.toString() ? "?" + params.toString() : ""}`;
    window.history.replaceState({ path: newUrl }, "", newUrl);
  }, [currentPage, infiniteScroll]);

  // Handle browser back/forward navigation
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const pageParam = params.get("page");
      const offsetParam = params.get("offset");
      const parsedPage = pageParam ? Number.parseInt(pageParam, 10) : NaN;
      const newPage =
        Number.isFinite(parsedPage) && parsedPage >= 1
          ? parsedPage
          : offsetParam
            ? Math.floor(parseInt(offsetParam || "0", 10) / POSTS_PER_PAGE) + 1
            : 1;

      lastSyncedOffset.current = (newPage - 1) * POSTS_PER_PAGE;
      setCurrentPage(newPage);
      // Back/forward can change tags, the search controls and the page: drop
      // the static server-rendered page and let the fetching grid answer.
      setInitialViewActive(false);

      const urlSearch = parsePostsSearchParams(params);
      setFilters((prev) => ({
        ...prev,
        searchText: urlSearch.searchText,
        mediaType: urlSearch.mediaType,
        semantic: urlSearch.semantic,
        following: params.get("following") === "1",
        tags: urlSearch.tags,
      }));
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Load saved preferences on mount
  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        const savedInfiniteScroll = localStorage.getItem(
          "infiniteScrollPreference",
        );
        if (savedInfiniteScroll !== null) {
          setInfiniteScroll(savedInfiniteScroll === "true");
        }
      }
    } catch (error) {
      console.error("Error loading stored settings:", error);
    }
  }, []);

  /**
   * Writes the search controls back into the address bar (replace, no history
   * entries). Called from the change handlers only, never on mount, so the
   * first render can never strip a deep-linked `?search=...`.
   */
  const syncSearchUrl = (next: {
    searchText: string;
    mediaType: PostsMediaType;
    semantic: boolean;
    tags: string[];
    following?: boolean;
  }) => {
    if (typeof window === "undefined") return;
    // Never write before the initial URL has been read into `filters`.
    if (!urlHydrated.current) return;

    const currentQuery = window.location.search.replace(/^\?/, "");
    const base = new URLSearchParams(currentQuery);
    // Every filter change restarts at page 1, so the page (and the legacy
    // offset) must not survive as a stale parameter in the shared URL.
    base.delete("page");
    base.delete("offset");
    if (next.following) {
      base.set("following", "1");
    } else {
      base.delete("following");
    }

    const nextQuery = serializePostsSearchParams(next, base).replace(
      /^\?/,
      "",
    );

    if (nextQuery === currentQuery) return;

    const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`;
    window.history.replaceState(
      { path: nextUrl },
      "",
      nextUrl,
    );
  };

  const handleFilterChange = (newFilters: typeof filters) => {
    const filtersChanged =
      JSON.stringify(newFilters) !== JSON.stringify(filters);

    const nextFilters = {
      ...newFilters,
      tags: dedupeTags(newFilters.tags),
    };

    setFilters(nextFilters);

    if (filtersChanged) {
      userFilterChange.current = true;
      setCurrentPage(1);
      lastSyncedOffset.current = 0;
      setSelectedPostIds(new Set());
      setModResult(null);
      // Any filter interaction invalidates the server-rendered first page.
      setInitialViewActive(false);
      syncSearchUrl(nextFilters);
    }
  };

  const handleInfiniteScrollToggle = (value: boolean) => {
    setInfiniteScroll(value);

    setShowFeedback({
      message: value
        ? "Infinite scroll activated"
        : "Infinite scroll deactivated",
      type: value ? "success" : "info",
    });

    setTimeout(() => {
      setShowFeedback(null);
    }, 2000);

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("infiniteScrollPreference", value.toString());
      } catch (error) {
        console.error("Error saving infinite scroll setting:", error);
      }
    }
  };

  const handleShuffleToggle = () => {
    const next = !shuffle;
    toggleShuffle();

    setShowFeedback({
      message: next
        ? "Shuffle mode on - pages keep one random order"
        : "Shuffle mode off - normal order restored",
      type: next ? "success" : "info",
    });

    setTimeout(() => {
      setShowFeedback(null);
    }, 2000);
  };

  // TRUE as soon as the visitor searches instead of browsing. It switches the
  // grid to `/api/search`, locks the shuffle button and invalidates the
  // server-rendered feed (which is never a search result page).
  const searchModeActive = isSearchModeActive(filters);

  const handleVisiblePostIdsChange = useCallback((ids: string[]) => {
    setVisiblePostIds((previous) =>
      previous.length === ids.length &&
      previous.every((value, index) => value === ids[index])
        ? previous
        : ids,
    );
  }, []);

  const togglePostSelection = useCallback((id: string) => {
    setSelectedPostIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleModMode = () => {
    if (!isStaff) return;
    if (modMode) {
      setModMode(false);
      setSelectedPostIds(new Set());
      setModResult(null);
    } else {
      setModMode(true);
      setModResult(null);
    }
  };

  const exitModSelection = () => {
    setModMode(false);
    setSelectedPostIds(new Set());
    setModResult(null);
  };

  useEffect(() => {
    if (!isStaff && modMode) {
      setModMode(false);
      setSelectedPostIds(new Set());
      setModResult(null);
    }
  }, [isStaff, modMode]);

  useEffect(() => {
    setSelectedPostIds(new Set());
    setModResult(null);
  }, [currentPage]);

  const selectAllVisiblePosts = () => {
    setSelectedPostIds((previous) => {
      const next = new Set(previous);
      for (const id of visiblePostIds) next.add(id);
      return next;
    });
  };

  const clearSelectedPosts = () => {
    setSelectedPostIds(new Set());
  };

  const applyBulkPostModeration = async () => {
    const ids = [...selectedPostIds];
    if (ids.length === 0 || modBusy) return;
    const reason = modReason.trim() || "Bulk moderation from posts page";
    if (
      modAction === "delete" &&
      !window.confirm(
        `Delete ${ids.length} post${ids.length === 1 ? "" : "s"} and their media files, comments and references? This cannot be undone.`,
      )
    ) {
      return;
    }

    setModBusy(true);
    setModResult(null);
    try {
      const response = await fetch("/api/moderation/posts/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: modAction,
          postIds: ids,
          ...(modAction === "setRating" ? { rating: modRating } : {}),
          reason,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || `Request failed (${response.status})`);
      }

      const results: Array<{
        ok?: boolean;
        target?: string;
        id?: string;
        rating?: string;
        error?: string;
      }> = Array.isArray(data?.results) ? data.results : [];
      const succeededKeys = new Set<string>();
      const failedMessages: string[] = [];
      const overrides: Record<string, ModPostOverride> = {};
      for (const result of results) {
        if (result?.ok) {
          for (const key of [result.target, result.id]) {
            if (!key) continue;
            succeededKeys.add(String(key));
            const nextOverride: ModPostOverride =
              modAction === "delete"
                ? { removed: true }
                : {
                    contentRating:
                      (result.rating as PostModerationRating | undefined) ??
                      modRating,
                  };
            overrides[String(key)] = nextOverride;
          }
        } else {
          failedMessages.push(
            `${result?.target ?? "unknown"}: ${result?.error ?? "failed"}`,
          );
        }
      }

      if (Object.keys(overrides).length > 0) {
        setModOverrides((previous) => ({ ...previous, ...overrides }));
      }
      setSelectedPostIds((previous) => {
        const next = new Set(previous);
        for (const key of succeededKeys) next.delete(key);
        return next;
      });

      const successCount = results.filter((result) => result?.ok).length;
      const failedCount = results.length - successCount;
      if (failedCount > 0) {
        setModResult({
          type: "error",
          text: `${successCount} succeeded, ${failedCount} failed${
            failedMessages.length > 0
              ? ` — ${failedMessages.slice(0, 2).join("; ")}`
              : ""
          }`,
        });
      } else {
        const message =
          modAction === "delete"
            ? `${successCount} post${successCount === 1 ? "" : "s"} deleted`
            : `${successCount} post${successCount === 1 ? "" : "s"} moved to ${modRating}`;
        setModResult({ type: "success", text: message });
        setShowFeedback({ message, type: "success" });
        setTimeout(() => setShowFeedback(null), 2500);
      }
    } catch (error) {
      setModResult({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Bulk moderation failed",
      });
    } finally {
      setModBusy(false);
    }
  };

  // The server-rendered posts are shown as-is until something invalidates them
  // (filter, page change, infinite scroll, restricted ratings, URL filters).
  const showsInitialPosts =
    initialViewActive &&
    initialPosts.length > 0 &&
    currentPage === Math.max(1, initialPage) &&
    !infiniteScroll &&
    !shuffle &&
    !searchModeActive;

  // Render-time mute filter + local bulk-moderation overrides for the
  // server-rendered grid. Counts and the display decision stay untouched.
  const baseInitialPosts = blacklistReady
    ? filterHidden(initialPosts, (post) => post.tags, hiddenTags)
    : initialPosts;
  const visibleInitialPosts = baseInitialPosts
    .map((post) => {
      const override = modOverrides[String(post.id)];
      if (override?.removed) return null;
      if (
        override?.contentRating &&
        override.contentRating !== post.contentRating
      ) {
        return { ...post, contentRating: override.contentRating };
      }
      return post;
    })
    .filter((post): post is InitialPost => post !== null);

  return (
    <div className="min-h-screen flex flex-col">
      {showFeedback && (
        <div
          className={`
            fixed inset-x-0 top-16 pointer-events-none z-50
            flex items-center justify-center
          `}
        >
          <div
            role="status"
            aria-live="polite"
            className={`
            px-4 py-2 rounded-lg text-sm font-medium
            shadow-lg backdrop-blur-sm
            animate-fade-in-out
            ${
              showFeedback.type === "success"
                ? "bg-green-100/95 text-green-800 dark:bg-green-900/95 dark:text-green-200"
                : "bg-blue-100/95 text-blue-800 dark:bg-blue-900/95 dark:text-blue-200"
            }
          `}
          >
            {showFeedback.message}
          </div>
        </div>
      )}

      <div className="container mx-auto px-4 flex-grow space-y-4 pb-4">
        <PostFilter
          filters={filters}
          onFilterChange={handleFilterChange}
          infiniteScroll={infiniteScroll}
          onToggleInfiniteScroll={handleInfiniteScrollToggle}
          shuffle={shuffle}
          shuffleReady={shuffleReady}
          onToggleShuffle={handleShuffleToggle}
          modMode={modMode}
          onToggleModMode={isStaff ? handleToggleModMode : undefined}
          modSelectedCount={selectedPostIds.size}
          searchModeActive={searchModeActive}
        />

        {modMode && isStaff && (
          <PostModerationBar
            selectedCount={selectedPostIds.size}
            visibleCount={visiblePostIds.length}
            action={modAction}
            rating={modRating}
            reason={modReason}
            busy={modBusy}
            result={modResult}
            onActionChange={setModAction}
            onRatingChange={setModRating}
            onReasonChange={setModReason}
            onSelectVisible={selectAllVisiblePosts}
            onClearSelection={clearSelectedPosts}
            onApply={applyBulkPostModeration}
            onExit={exitModSelection}
          />
        )}

        {showsInitialPosts ? (
          <InitialPostsGrid
            posts={visibleInitialPosts}
            blurRestricted={!viewerAuthenticated}
            modMode={modMode && isStaff}
            selectedIds={selectedPostIds}
            onToggleSelect={togglePostSelection}
            onVisiblePostIdsChange={handleVisiblePostIdsChange}
          />
        ) : (
          <PostGrid
            loading={loading}
            filters={filters}
            infiniteScroll={infiniteScroll}
            page={currentPage}
            onTotalPagesChange={setTotalPages}
            shuffle={shuffle}
            shuffleSeed={shuffleSeed}
            modMode={modMode && isStaff}
            selectedIds={selectedPostIds}
            onToggleSelect={togglePostSelection}
            onVisiblePostIdsChange={handleVisiblePostIdsChange}
            modOverrides={modOverrides}
            initialPosts={
              currentPage === Math.max(1, initialPage)
                ? visibleInitialPosts.map((post) => ({
                    ...post,
                    url: post.imageUrl,
                    hasAudio: false,
                    author: { username: "unknown", avatar: null },
                  }))
                : undefined
            }
          />
        )}

        {!infiniteScroll && (
          <div className="flex justify-center items-center gap-2 pt-4">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              aria-label="Go to previous page"
              className="px-3 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 disabled:opacity-50 text-sm"
            >
              ← Previous
            </button>

            <nav className="flex items-center gap-1" aria-label="Pagination">
              {currentPage > 3 && (
                <>
                  <button
                    onClick={() => setCurrentPage(1)}
                    aria-label="Go to page 1"
                    className="w-8 h-8 rounded-lg text-sm bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-purple-100 dark:hover:bg-purple-900/30"
                  >
                    1
                  </button>
                  {currentPage > 4 && (
                    <span className="text-gray-500" aria-hidden="true">...</span>
                  )}
                </>
              )}

              {Array.from(
                { length: Math.max(1, Math.min(5, totalPages)) },
                (_, i) => {
                  let pageNum;
                  const safeTotalPages = Math.max(1, totalPages);
                  if (safeTotalPages <= 5 || currentPage <= 3) {
                    pageNum = i + 1;
                  } else if (currentPage >= safeTotalPages - 2) {
                    pageNum = safeTotalPages - 4 + i;
                  } else {
                    pageNum = currentPage - 2 + i;
                  }

                  if (pageNum < 1 || pageNum > safeTotalPages) return null;

                  return (
                    <button
                      key={pageNum}
                      onClick={() => setCurrentPage(pageNum)}
                      aria-label={`Go to page ${pageNum}`}
                      aria-current={currentPage === pageNum ? "page" : undefined}
                      className={`w-8 h-8 rounded-lg text-sm ${
                        currentPage === pageNum
                          ? "bg-purple-600 text-white"
                          : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-purple-100 dark:hover:bg-purple-900/30"
                      }`}
                    >
                      {pageNum}
                    </button>
                  );
                },
              ).filter(Boolean)}

              {currentPage < totalPages - 2 && (
                <>
                  {currentPage < totalPages - 3 && (
                    <span className="text-gray-500" aria-hidden="true">...</span>
                  )}
                  <button
                    onClick={() => setCurrentPage(totalPages)}
                    aria-label={`Go to page ${totalPages}`}
                    className="w-8 h-8 rounded-lg text-sm bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-purple-100 dark:hover:bg-purple-900/30"
                  >
                    {totalPages}
                  </button>
                </>
              )}
            </nav>

            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              aria-label="Go to next page"
              className="px-3 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 disabled:opacity-50 text-sm"
            >
              Next →
            </button>
          </div>
        )}
      </div>

      <Footer />
    </div>
  );
}

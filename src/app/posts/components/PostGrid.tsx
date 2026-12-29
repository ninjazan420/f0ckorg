"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSession } from "next-auth/react";
import { ContentRating } from "./PostsPage";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { useSettings } from "@/hooks/useSettings";
import { usePremiumSettings } from "@/hooks/usePremiumSettings";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { filterHidden } from "@/lib/tag-blacklist";
import { viewerHidesAds } from "@/lib/premium-limits";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { ModerationSelectionBadge } from "@/components/ModerationSelectionBadge";
import {
  buildPostsSearchParams,
  isSearchModeActive,
  mapPostsPayload,
  readPostsTotal,
  type GridPost,
} from "@/lib/posts-search-ui";

/**
 * The rendered post. Both `/api/feed` and `/api/search` are mapped onto this
 * one shape by `mapPostsPayload`.
 */
type Post = GridPost;

export interface ModPostOverride {
  removed?: boolean;
  contentRating?: ContentRating;
}

interface PostGridProps {
  loading?: boolean;
  filters?: {
    searchText?: string;
    tags?: string[];
    uploader?: string;
    commenter?: string;
    minLikes?: number;
    dateFrom?: string;
    dateTo?: string;
    sortBy?: string;
    author?: string;
    likedBy?: string;
    favoritedBy?: string;
    dislikedBy?: string;
    /** Media-type filter (search mode). */
    mediaType?: string;
    /** Semantic ranking toggle (search mode). */
    semantic?: boolean;
    /** Follow feed (browse mode): only followed users/tags. */
    following?: boolean;
  };
  infiniteScroll?: boolean;
  page?: number;
  poolId?: string;
  onTotalPagesChange?: (totalPages: number) => void;
  /** Deterministic shuffle mode: same seed on every page of the session. */
  shuffle?: boolean;
  shuffleSeed?: number;
  /**
   * Server-rendered first page to show while the client fetch runs. Seeding
   * the state with it avoids the skeleton flash (and the "page loaded twice"
   * impression) when the interactive grid takes over from the SSR grid.
   */
  initialPosts?: Post[];
  /** Staff multi-select mode (toggle tiles instead of opening them). */
  modMode?: boolean;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onVisiblePostIdsChange?: (ids: string[]) => void;
  modOverrides?: Record<string, ModPostOverride>;
}

// Number of posts per page
export const POSTS_PER_PAGE = 28;

export function PostGrid({
  loading = false,
  filters = {},
  page = 1,
  infiniteScroll = false,
  poolId,
  onTotalPagesChange,
  shuffle = false,
  shuffleSeed,
  initialPosts,
  modMode = false,
  selectedIds,
  onToggleSelect,
  onVisiblePostIdsChange,
  modOverrides,
}: PostGridProps) {
  // Get settings to check if NSFW blur is enabled
  const { settings } = useSettings();
  // The ONE site-wide content-rating filter (shared with the pools page). It
  // drives both the API request and the render-time visibility below.
  const { ratings, ready: ratingFilterReady, isVisible, blurRestricted } =
    useContentRatingFilter();
  const { data: session } = useSession();
  const premiumSettings = usePremiumSettings();
  // Personal tag blacklist - render-time only, never touches fetching,
  // pagination or the API results.
  const { hiddenTags } = useTagBlacklist();
  // Premium "Hide Advertisements" — client-side backstop so ad posts never
  // render in the grid/lightbox for perked viewers (e.g. cached responses,
  // pool endpoints). The feed API already excludes them server-side.
  const viewerPremium =
    premiumSettings.isPremium ??
    ["premium", "admin", "moderator"].includes(session?.user?.role || "");
  const hideAdsForViewer = viewerHidesAds(
    viewerPremium,
    premiumSettings.hideAds,
  );
  const [posts, setPosts] = useState<Post[]>(() => initialPosts ?? []);
  const [isLoading, setIsLoading] = useState(loading);
  const [loadedPages, setLoadedPages] = useState<number[]>([1]); // Track which pages are loaded
  const [totalPosts, setTotalPosts] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);

  /**
   * Search mode: a text query, a media-type filter or the semantic toggle.
   * It switches the data source from `/api/feed` (browse order, ads, shuffle)
   * to `/api/search` (relevance/recentness, no ads, no shuffle seed).
   * Pool listings never use the search API.
   */
  const searchModeActive = isSearchModeActive({
    searchText: filters.searchText,
    mediaType: filters.mediaType,
    semantic: filters.semantic,
  });

  // Calculate total pages based on total posts
  const totalPages = Math.max(1, Math.ceil(totalPosts / POSTS_PER_PAGE));

  // Update parent component when total pages change
  useEffect(() => {
    if (onTotalPagesChange) {
      onTotalPagesChange(totalPages);
    }
  }, [totalPages, onTotalPagesChange]);

  // Follow-feed "new since your last visit" marker, frozen once per mount via
  // a state initializer (never mutated during render): page 2+ of the same
  // mount keeps the same lower bound even after page 1 writes a fresh marker.
  const [followingSince] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem("f0ck_following_last_seen");
    } catch {
      return null;
    }
  });
  const [followingRequiresAuth, setFollowingRequiresAuth] = useState(false);

  // Function to fetch a specific page
  const fetchPage = useCallback(
    async (pageNum: number) => {
      try {
        console.log(`fetchPage called for page ${pageNum}`);

        // Three data sources: pool listing, search, browse feed. Search wins
        // over the feed as soon as the visitor filters by text/media/semantic.
        const useSearchApi = !poolId && searchModeActive;
        const queryParams = new URLSearchParams();
        const offset = (pageNum - 1) * POSTS_PER_PAGE;

        if (useSearchApi) {
          // q, type, tag*, rating*, sort, dateFrom, dateTo, page, limit=28.
          // No shuffleSeed and no ads: search results are content.
          const searchQuery = buildPostsSearchParams({
            searchText: filters.searchText,
            mediaType: filters.mediaType,
            tags: filters.tags,
            sortBy: filters.sortBy,
            ratings,
            dateFrom: filters.dateFrom,
            dateTo: filters.dateTo,
            page: pageNum,
            limit: POSTS_PER_PAGE,
          });
          searchQuery.forEach((value, key) => queryParams.append(key, value));
        } else {
          // Build query parameters
          queryParams.append("offset", offset.toString());
          queryParams.append("limit", POSTS_PER_PAGE.toString());

          console.log(
            `API request will use offset=${offset}, limit=${POSTS_PER_PAGE}`,
          );

          // Add filters to query parameters
          if (filters.searchText)
            queryParams.append("search", filters.searchText);
          if (filters.uploader) queryParams.append("uploader", filters.uploader);
          if (filters.commenter)
            queryParams.append("commenter", filters.commenter);
          if (filters.minLikes)
            queryParams.append("minLikes", filters.minLikes.toString());
          if (filters.dateFrom) queryParams.append("dateFrom", filters.dateFrom);
          if (filters.dateTo) queryParams.append("dateTo", filters.dateTo);
          if (filters.sortBy) queryParams.append("sortBy", filters.sortBy);
          if (filters.author) queryParams.append("author", filters.author);
          if (filters.likedBy) queryParams.append("liked_by", filters.likedBy);
          if (filters.favoritedBy)
            queryParams.append("favorited_by", filters.favoritedBy);
          if (filters.dislikedBy)
            queryParams.append("disliked_by", filters.dislikedBy);
          if (filters.following) {
            queryParams.append("following", "1");
            if (followingSince) {
              queryParams.append("since", followingSince);
            }
          }

          // Improved tag filter: Save current tag in sessionStorage
          if (filters.tags?.length) {
            console.log("Adding tags to API request:", filters.tags);
            filters.tags.forEach((tag) => {
              queryParams.append("tag", tag);
            });

            // Save in case of accidental reset
            if (typeof window !== "undefined" && filters.tags.length === 1) {
              sessionStorage.setItem("active_tag_filter", filters.tags[0]);
            }
          } else {
            // Check if a tag in session storage should be applied
            if (typeof window !== "undefined") {
              const savedTag = sessionStorage.getItem("active_tag_filter");
              if (savedTag && window.location.href.includes("tag=")) {
                console.log("Restoring tag from sessionStorage:", savedTag);
                queryParams.append("tag", savedTag);
              }
            }
          }

          // Site-wide content-rating filter (shared with the pools page).
          ratings.forEach((rating) => {
            queryParams.append("contentRating", rating);
          });

          // Deterministic shuffle: the seed rides along on every page request,
          // so page N is always page N of the SAME random order. That is what
          // keeps infinite scroll append-only instead of dropping posts. Pool
          // endpoints have no shuffled feed, so they never get the parameter.
          if (shuffle && !poolId && shuffleSeed !== undefined) {
            queryParams.append("shuffleSeed", shuffleSeed.toString());
          }

          // Add a cache buster to ensure we get fresh data
          queryParams.append("_ts", Date.now().toString());
        }

        console.log(
          `Fetching page ${pageNum} with params:`,
          queryParams.toString(),
        );

        const endpoint = poolId
          ? `/api/pools/${poolId}/posts`
          : useSearchApi
            ? "/api/search"
            : "/api/feed";
        const response = await fetch(`${endpoint}?${queryParams.toString()}`);
        if (!response.ok) {
          console.error(
            `API request failed with status ${response.status}: ${response.statusText}`,
          );
          throw new Error(
            `Failed to fetch posts: ${response.status} ${response.statusText}`,
          );
        }

        const data = await response.json();


        // Check if response has expected structure
        if (!data || !Array.isArray(data.posts)) {
          console.error("Invalid API response format:", data);
          throw new Error("Invalid API response format");
        }

        setFollowingRequiresAuth(
          Boolean(
            (data as { followingFeed?: { requiresAuth?: boolean } })
              .followingFeed?.requiresAuth,
          ),
        );

        // Remember this visit for the NEXT mount only after the payload
        // shape was validated (page 1 of the follow feed).
        if (filters.following && pageNum === 1 && typeof window !== "undefined") {
          try {
            window.localStorage.setItem(
              "f0ck_following_last_seen",
              new Date().toISOString(),
            );
          } catch {
            // Storage may be unavailable; the feed still works without it.
          }
        }

        // Update total posts count if available in response
        // (`totalPosts` on /api/feed, `total` on /api/search).
        const reportedTotal = readPostsTotal(data);
        if (reportedTotal !== null) {
          setTotalPosts(reportedTotal);
          setHasMore(pageNum * POSTS_PER_PAGE < reportedTotal);
        } else {
          // If server doesn't return total, estimate based on whether we got a full page
          setHasMore(data.posts.length === POSTS_PER_PAGE);
        }

        // One mapper for both endpoints: normalises ids/tags/rating/media type,
        // drops unusable entries and applies the premium hide-ads backstop
        // (the lightbox renders from this same list, so it stays ad-free too).
        return mapPostsPayload(data, { hideAds: hideAdsForViewer });
      } catch (error) {
        console.error("Error fetching posts:", error);
        // Signal a request failure (as opposed to a confirmed empty result) so
        // callers keep the server-rendered grid / current page instead of
        // rendering an empty "soft 404" shell for crawlers and visitors.
        return null;
      }
    },
    [
      filters,
      poolId,
      hideAdsForViewer,
      ratings,
      shuffle,
      shuffleSeed,
      searchModeActive,
    ],
  );

  // Fetch initial page or when filters change - simplified and with debounce
  useEffect(() => {
    // Wait until the shared rating filter has been read from storage. Fetching
    // earlier would query with the SSR default and immediately again with the
    // stored value.
    if (!ratingFilterReady) return;

    // Use reference to store current timer
    const timerRef = { current: null as any };

    const fetchInitialPosts = async () => {
      // Set debounce timer to avoid multiple rapid changes
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }

      timerRef.current = setTimeout(async () => {
        setIsLoading(true);
        try {
          console.log(`Fetching posts for page ${page} with filters:`, filters);

          // Important: Ensure we load correct data for current page
          const offset = (page - 1) * POSTS_PER_PAGE;
          console.log(`Loading posts with offset ${offset} (page ${page})`);

          const newPosts = await fetchPage(page);
          console.log(`Received ${newPosts?.length ?? 0} posts for page ${page}`);

          // On a network/API failure keep the server-rendered/previous grid
          // instead of wiping it with an empty state.
          if (newPosts !== null) {
            setPosts(newPosts);
            setLoadedPages([page]);
          }
        } catch (error) {
          console.error("Error in fetchInitialPosts:", error);
          // Do not clear already-rendered posts.
        } finally {
          setIsLoading(false);
        }
      }, searchModeActive ? 300 : 100); // Short delay to avoid multiple requests
    };

    // Call function
    fetchInitialPosts();

    // Cleanup function
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [page, filters, poolId, fetchPage, ratingFilterReady, searchModeActive]);

  // Handle infinite scroll using IntersectionObserver
  useEffect(() => {
    if (!infiniteScroll || !hasMore) return;

    const loadNextPage = async () => {
      if (loadingMoreRef.current) return;
      const nextPage = Math.max(...loadedPages) + 1;
      if (nextPage > totalPages && totalPages > 0) return;

      loadingMoreRef.current = true;
      try {
        const newPosts = await fetchPage(nextPage);
        if (newPosts && newPosts.length > 0) {
          setPosts((prev) => [...prev, ...newPosts]);
          setLoadedPages((prev) => [...prev, nextPage]);
        }
      } finally {
        loadingMoreRef.current = false;
      }
    };

    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !loadingMoreRef.current) {
          loadNextPage();
        }
      },
      { rootMargin: "400px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [infiniteScroll, loadedPages, hasMore, totalPages, fetchPage]);

  // Remove additional filter effect as it causes too many requests
  // Filter logic is already handled in the main effect

  // Apply bulk-moderation overrides (removed or changed rating) before the
  // regular visibility + tag-blacklist filters run.
  const getVisiblePosts = () => {
    const mapped = posts
      .map((post) => {
        const override = modOverrides?.[String(post.id)];
        if (override?.removed) return null;
        if (
          override?.contentRating &&
          override.contentRating !== post.contentRating
        ) {
          return { ...post, contentRating: override.contentRating };
        }
        return post;
      })
      .filter((post): post is Post => post !== null);

    // Hide posts whose rating the viewer filtered out. Ad mixing is handled on
    // the server-side for consistency across pagination.
    const filteredPosts = mapped.filter((post) => isVisible(post.contentRating));

    // Drop posts carrying a muted tag. Pagination counts stay as delivered
    // by the API - only the rendered list changes.
    return filterHidden(filteredPosts, (post) => post.tags, hiddenTags);
  };

  const visiblePosts = getVisiblePosts();
  const visiblePostIdsKey = visiblePosts.map((post) => String(post.id)).join(",");

  useEffect(() => {
    if (!onVisiblePostIdsChange) return;
    onVisiblePostIdsChange(visiblePostIdsKey ? visiblePostIdsKey.split(",") : []);
  }, [visiblePostIdsKey, onVisiblePostIdsChange]);

  if (isLoading && posts.length === 0) {
    return (
      <div
        className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 auto-rows-fr gap-4"
        role="status"
        aria-busy="true"
        aria-label="Loading posts"
      >
        <span className="sr-only">Loading posts…</span>
        {Array.from({ length: POSTS_PER_PAGE }).map((_, i) => (
          <div
            key={i}
            className="aspect-square rounded-xl bg-gray-200 dark:bg-gray-800 animate-pulse"
          />
        ))}
      </div>
    );
  }

  // A visible post can still be blurred: anonymous visitors always see
  // sketchy/unsafe blurred, signed-in viewers follow their blur setting.
  const shouldBlur = (rating: string) =>
    blurRestricted && rating !== "safe" && isVisible(rating);

  // Group posts by page for infinite scroll
  const postsByPage = infiniteScroll
    ? visiblePosts.reduce(
        (acc, post, index) => {
          const pageNum = Math.floor(index / POSTS_PER_PAGE);
          if (!acc[pageNum]) acc[pageNum] = [];
          acc[pageNum].push(post);
          return acc;
        },
        {} as Record<number, typeof visiblePosts>,
      )
    : { 0: visiblePosts };

  return (
    <div>
      {infiniteScroll ? (
        Object.entries(postsByPage).map(([pageNum, pagePosts], pageIndex) => (
          <div key={`page-${pageNum}`}>
            {/* Page separator (only show after first page) */}
            {pageIndex > 0 && (
              <div className="w-full my-6 flex items-center justify-center">
                <div className="w-1/3 h-px bg-gray-300 dark:bg-gray-700"></div>
                <div className="px-4 text-sm text-gray-500">
                  Page {parseInt(pageNum) + 1} of {totalPages || "?"}
                </div>
                <div className="w-1/3 h-px bg-gray-300 dark:bg-gray-700"></div>
              </div>
            )}

            {/* Grid for this page */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 auto-rows-fr gap-2">
              {pagePosts.map((post) => {
                const postHref = post.isAd && post.adUrl ? post.adUrl : `/post/${post.id}`;
                const postId = String(post.id);
                const selected = !!modMode && !!selectedIds?.has(postId);
                return (
                <div key={post.id} data-post-id={post.id}>
                  <Link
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
                    <div className="relative w-full h-full flex items-center justify-center">
                      <div className="relative">
                        <Image
                          src={getImageUrlWithCacheBuster(post.thumbnail)}
                          alt={post.title}
                          width={200}
                          height={200}
                          className={`object-contain w-full h-full group-hover:opacity-75 transition-opacity ${
                            shouldBlur(post.contentRating) ? "blur-md" : ""
                          }`}
                          unoptimized={true}
                        />
                        {shouldBlur(post.contentRating) && (
                          <div className="absolute inset-0 flex items-center justify-center">
                            <span
                              className={`px-2 py-1 rounded text-sm font-bold ${
                                post.contentRating === "unsafe"
                                  ? "bg-red-500/70"
                                  : "bg-yellow-500/70"
                              } text-white`}
                            >
                              {post.contentRating.toUpperCase()}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Top Badge Row */}
                    <div className="absolute top-1 sm:top-2 left-1 sm:left-2 right-1 sm:right-2 flex justify-between items-start">
                      {/* Left Badges */}
                      <div className="flex flex-col gap-0.5 sm:gap-1">
                        {post.isPinned && (
                          <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-amber-500/40 text-white border border-amber-500/50">
                            📌 PINNED
                          </span>
                        )}
                        {post.isAd && (
                          <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-blue-400 text-white border border-purple-500/50">
                            💎 AD
                          </span>
                        )}
                      </div>

                      {/* Right Badge (Rating) - only show if not an ad */}
                      {!post.isAd && (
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
                    </div>

                    {/* Bottom Info Bar */}
                    <div className="absolute bottom-0 left-0 right-0 p-1 sm:p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
                      <div className="space-y-0.5 sm:space-y-1">
                        {/* Tags */}
                        {post.tags && post.tags.length > 0 && (
                          <div className="flex flex-wrap gap-0.5">
                            {post.tags.slice(0, 3).map((tag: string) => (
                              <span
                                key={String(tag)}
                                className="px-1 py-0.5 rounded text-[6px] sm:text-[8px] leading-2 sm:leading-3 bg-purple-500/40 text-purple-200 border border-purple-500/30 truncate max-w-[60px] sm:max-w-[80px]"
                              >
                                {typeof tag === "string" ? tag : (tag as any)?.name ?? String(tag)}
                              </span>
                            ))}
                            {post.tags.length > 3 && (
                              <span className="px-1 py-0.5 rounded text-[6px] sm:text-[8px] leading-2 sm:leading-3 bg-gray-500/40 text-gray-300">
                                +{post.tags.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                        {/* Stats and Media Type */}
                        <div className="flex items-center justify-between text-gray-300 text-[8px] sm:text-[10px]">
                          <div className="flex items-center gap-1 sm:gap-2">
                            <span className="flex items-center gap-0.5">
                              <span className="opacity-60">👍</span>
                              <span data-like-count={post.id}>
                                {post.likes}
                              </span>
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
                          </div>
                          <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-gray-500/40 text-white border border-gray-500/50">
                            {post.mediaType === "gif"
                              ? "🎞️ GIF"
                              : post.mediaType === "video"
                                ? "🎬 VID"
                                : "🖼️ PIC"}
                            {post.mediaType === "video" &&
                              post.hasAudio &&
                              " 🔊"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </Link>
                </div>
              );
              })}
            </div>
          </div>
        ))
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-7 auto-rows-fr gap-2">
          {visiblePosts.map((post) => {
            const postHref = post.isAd && post.adUrl ? post.adUrl : `/post/${post.id}`;
            const postId = String(post.id);
            const selected = !!modMode && !!selectedIds?.has(postId);
            return (
            <div key={post.id} data-post-id={post.id}>
              <Link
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
                <div className="relative w-full h-full flex items-center justify-center">
                  <div className="relative">
                    <Image
                      src={getImageUrlWithCacheBuster(post.thumbnail)}
                      alt={post.title}
                      width={200}
                      height={200}
                      className={`object-contain w-full h-full group-hover:opacity-75 transition-opacity ${
                        shouldBlur(post.contentRating) ? "blur-md" : ""
                      }`}
                      unoptimized={true}
                    />
                    <span className="sr-only">{`Open post: ${post.title}`}</span>
                    {shouldBlur(post.contentRating) && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span
                          className={`px-2 py-1 rounded text-sm font-bold ${
                            post.contentRating === "unsafe"
                              ? "bg-red-500/70"
                              : "bg-yellow-500/70"
                          } text-white`}
                        >
                          {post.contentRating.toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Top Badge Row */}
                <div className="absolute top-1 sm:top-2 left-1 sm:left-2 right-1 sm:right-2 flex justify-between items-start">
                  {/* Left Badges */}
                  <div className="flex flex-col gap-0.5 sm:gap-1">
                    {post.isPinned && (
                      <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-amber-500/40 text-white border border-amber-500/50">
                        📌 PINNED
                      </span>
                    )}
                    {post.isAd && (
                      <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-blue-400 text-white border border-purple-500/50">
                        💎 AD
                      </span>
                    )}
                  </div>

                  {/* Right Badge (Rating) - only show if not an ad */}
                  {!post.isAd && (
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
                </div>

                {/* Bottom Info Bar */}
                <div className="absolute bottom-0 left-0 right-0 p-1 sm:p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
                  <div className="space-y-0.5 sm:space-y-1">
                    {/* Tags */}
                    {post.tags && post.tags.length > 0 && (
                      <div className="flex flex-wrap gap-0.5">
                        {post.tags.slice(0, 3).map((tag: string) => (
                          <span
                            key={String(tag)}
                            className="px-1 py-0.5 rounded text-[6px] sm:text-[8px] leading-2 sm:leading-3 bg-purple-500/40 text-purple-200 border border-purple-500/30 truncate max-w-[60px] sm:max-w-[80px]"
                          >
                            {typeof tag === "string" ? tag : (tag as any)?.name ?? String(tag)}
                          </span>
                        ))}
                        {post.tags.length > 3 && (
                          <span className="px-1 py-0.5 rounded text-[6px] sm:text-[8px] leading-2 sm:leading-3 bg-gray-500/40 text-gray-300">
                            +{post.tags.length - 3}
                          </span>
                        )}
                      </div>
                    )}
                    {/* Stats and Media Type */}
                    <div className="flex items-center justify-between text-gray-300 text-[8px] sm:text-[10px]">
                      <div className="flex items-center gap-1 sm:gap-2">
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
                      </div>
                      <span className="px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium bg-gray-500/40 text-white border border-gray-500/50">
                        {post.mediaType === "gif"
                          ? "🎞️ GIF"
                          : post.mediaType === "video"
                            ? "🎬 VID"
                            : "🖼️ PIC"}
                        {post.mediaType === "video" && post.hasAudio && " 🔊"}
                      </span>
                    </div>
                  </div>
                </div>
              </Link>
            </div>
          );
          })}
        </div>
      )}

      {/* Search mode can legitimately return nothing: say so instead of
          leaving an empty page under the filter bar. */}
      {searchModeActive && !isLoading && visiblePosts.length === 0 && (
        <p
          role="status"
          className="py-10 text-center text-sm text-gray-600 dark:text-gray-400"
        >
          No posts match this search. Try a different term or clear the media
          filter.
        </p>
      )}

      {/* Follow feed asked for signed-in data without a session (deep link or
          expired session): explain instead of showing a blank grid. */}
      {filters.following && followingRequiresAuth && (
        <div
          role="status"
          className="mx-auto my-8 max-w-lg rounded-2xl border border-zinc-200 bg-white/60 p-6 text-center backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/60"
        >
          <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
            The follow feed needs an account
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Sign in to see posts from the users and tags you follow.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Link
              href="/login"
              className="inline-flex items-center rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-purple-500"
            >
              Sign in
            </Link>
            <Link
              href="/settings#section-content-filters"
              className="inline-flex items-center rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:border-purple-500 hover:text-purple-600 dark:border-zinc-600 dark:text-zinc-300 dark:hover:text-purple-300"
            >
              Content settings
            </Link>
          </div>
        </div>
      )}

      {/* The content filter hid everything on this page - or the server
          returned nothing because the only selected rating is unreadable for
          an anonymous visitor. Without this message the feed is simply blank. */}
      {!searchModeActive &&
        !isLoading &&
        visiblePosts.length === 0 &&
        (posts.length > 0 ||
          (!ratings.includes("safe") && !ratings.includes("sketchy"))) && (
        <div
          role="status"
          className="mx-auto my-8 max-w-lg rounded-2xl border border-zinc-200 bg-white/60 p-6 text-center backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/60"
        >
          <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
            Nothing to show with your current content filter
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            {!session ? (
              <>
                Anonymous visitors can only read <strong>safe</strong> posts.
                Sketchy and unsafe posts need an account - sign in or register
                to unlock them.
              </>
            ) : (
              <>
                Every post on this page is hidden by your rating selection.
                Enable more ratings in your content settings.
              </>
            )}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Link
              href="/settings#section-content-filters"
              className="inline-flex items-center rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:border-purple-500 hover:text-purple-600 dark:border-zinc-600 dark:text-zinc-300 dark:hover:text-purple-300"
            >
              Content settings
            </Link>
            {!session && (
              <Link
                href="/register"
                className="inline-flex items-center rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-purple-500"
              >
                Create an account
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Loading indicator and sentinel for infinite scroll */}
      {infiniteScroll && (
        <div className="mt-6">
          {isLoading && posts.length > 0 && (
            <div className="flex justify-center mb-4" role="status" aria-label="Loading more posts">
              <span className="sr-only">Loading more posts…</span>
              <div className="w-10 h-10 border-4 border-gray-300 border-t-purple-600 rounded-full animate-spin" />
            </div>
          )}
          {hasMore && (
            <div ref={sentinelRef} className="h-4" aria-hidden="true" />
          )}
          {infiniteScroll && !hasMore && posts.length > 0 && (
            <div className="text-center text-sm text-gray-600 dark:text-gray-400 py-4" role="status">
              All posts loaded
            </div>
          )}
        </div>
      )}
    </div>
  );
}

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

interface Post {
  id: string;
  title: string;
  thumbnail: string;
  url: string;
  likes: number;
  comments: number;
  favorites: number;
  contentRating: "safe" | "sketchy" | "unsafe";
  mediaType: "image" | "gif" | "video";
  hasAudio: boolean;
  isPinned?: boolean;
  isAd?: boolean;
  adUrl?: string;
  author: {
    username: string;
    avatar: string | null;
    premium?: boolean;
    member?: boolean;
    admin?: boolean;
    moderator?: boolean;
  };
  tags?: string[];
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
  };
  infiniteScroll?: boolean;
  page?: number;
  poolId?: string;
  onTotalPagesChange?: (totalPages: number) => void;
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
}: PostGridProps) {
  // Get settings to check if NSFW blur is enabled
  const { settings } = useSettings();
  // The ONE site-wide content-rating filter (shared with the pools page). It
  // drives both the API request and the render-time visibility below.
  const { ratings, ready: ratingFilterReady, isVisible } =
    useContentRatingFilter();
  const { data: session } = useSession();
  const premiumSettings = usePremiumSettings();
  // Personal tag blacklist - render-time only, never touches fetching,
  // pagination or the API results.
  const { hiddenTags } = useTagBlacklist();
  // Premium "Hide Advertisements" — client-side backstop so ad posts never
  // render in the grid/lightbox for perked viewers (e.g. cached responses,
  // pool endpoints). The feed API already excludes them server-side.
  const hideAdsForViewer = viewerHidesAds(
    session?.user?.role,
    premiumSettings.hideAds,
  );
  const [posts, setPosts] = useState<Post[]>([]);
  const [isLoading, setIsLoading] = useState(loading);
  const [loadedPages, setLoadedPages] = useState<number[]>([1]); // Track which pages are loaded
  const [totalPosts, setTotalPosts] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);

  // Calculate total pages based on total posts
  const totalPages = Math.max(1, Math.ceil(totalPosts / POSTS_PER_PAGE));

  // Update parent component when total pages change
  useEffect(() => {
    if (onTotalPagesChange) {
      onTotalPagesChange(totalPages);
    }
  }, [totalPages, onTotalPagesChange]);

  // Function to fetch a specific page
  const fetchPage = useCallback(
    async (pageNum: number) => {
      try {
        console.log(`fetchPage called for page ${pageNum}`);

        // Build query parameters
        const queryParams = new URLSearchParams();
        const offset = (pageNum - 1) * POSTS_PER_PAGE;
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

        // Add a cache buster to ensure we get fresh data
        queryParams.append("_ts", Date.now().toString());

        console.log(
          `Fetching page ${pageNum} with params:`,
          queryParams.toString(),
        );

        const endpoint = poolId ? `/api/pools/${poolId}/posts` : "/api/feed";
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

        console.log("API response for posts:", data); // Debugging log

        // Check if response has expected structure
        if (!data || !Array.isArray(data.posts)) {
          console.error("Invalid API response format:", data);
          throw new Error("Invalid API response format");
        }

        // Update total posts count if available in response
        const reportedTotal = data.totalPosts ?? data.pagination?.total;
        if (reportedTotal !== undefined) {
          setTotalPosts(reportedTotal);
          setHasMore(pageNum * POSTS_PER_PAGE < reportedTotal);
        } else {
          // If server doesn't return total, estimate based on whether we got a full page
          setHasMore(data.posts?.length === POSTS_PER_PAGE);
        }

        const formattedPosts = data.posts
          .map((post: any) => {
            // Check if post has required fields
            if (!post || !post.id) {
              console.warn("Invalid post data:", post);
              return null;
            }

            console.log("Processing post:", post); // Log each post
            return {
              id: post.id,
              title: post.title || "Untitled",
              thumbnail:
                post.thumbnailUrl || post.thumbnail || "/placeholder.jpg",
              url: post.imageUrl || "",
              likes: post.stats?.likes || 0,
              comments: post.stats?.comments || 0,
              favorites: post.stats?.favorites || 0,
              contentRating: post.contentRating || "safe",
              mediaType: post.mediaType || "image",
              hasAudio: post.hasAudio || false,
              isPinned: post.isPinned || false,
              isAd: post.isAd || false,
              adUrl: post.adUrl || undefined,
              author: post.author || { username: "unknown", role: "user" },
              tags: post.tags || [],
            };
          })
          // Remove null values + hide ad posts for premium hide-ads viewers
          // (Lightbox renders from this same list, so it stays ad-free too).
          .filter(
            (p: { isAd?: boolean } | null) =>
              !!p && !(hideAdsForViewer && p.isAd),
          );

        console.log("Formatted posts:", formattedPosts); // Check result

        return formattedPosts;
      } catch (error) {
        console.error("Error fetching posts:", error);
        // Return empty array instead of forwarding error
        return [];
      }
    },
    [filters, poolId, hideAdsForViewer, ratings],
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
          console.log(`Received ${newPosts.length} posts for page ${page}`);

          // Set posts and update loaded pages
          setPosts(newPosts);
          setLoadedPages([page]);
        } catch (error) {
          console.error("Error in fetchInitialPosts:", error);
          // Set empty posts to avoid errors
          setPosts([]);
        } finally {
          setIsLoading(false);
        }
      }, 100); // Short delay to avoid multiple requests
    };

    // Call function
    fetchInitialPosts();

    // Cleanup function
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [page, filters, poolId, fetchPage, ratingFilterReady]);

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
        if (newPosts.length > 0) {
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

  // Simplified method for displaying posts - ads are now mixed on server-side
  const getVisiblePosts = () => {
    // Hide posts whose rating the viewer filtered out. Ad mixing is handled on
    // the server-side for consistency across pagination.
    const filteredPosts = posts.filter((post) => isVisible(post.contentRating));

    // Drop posts carrying a muted tag. Pagination counts stay as delivered
    // by the API - only the rendered list changes.
    return filterHidden(filteredPosts, (post) => post.tags, hiddenTags);
  };

  // A visible post can still be blurred by the "blur NSFW" setting; `safe` is
  // never blurred, and a filtered-out rating is hidden instead of blurred.
  const shouldBlur = (rating: string) =>
    settings.blurNsfw && rating !== "safe" && isVisible(rating);

  const visiblePosts = getVisiblePosts();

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
                return (
                <div key={post.id} data-post-id={post.id}>
                  <Link
                    href={postHref}
                    className="group relative aspect-square rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
                  >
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
            return (
            <div key={post.id} data-post-id={post.id}>
              <Link
                href={postHref}
                className="group relative aspect-square rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
              >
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

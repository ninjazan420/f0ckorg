"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { PoolContentRating, SortBy } from "./PoolsPage";
import Link from "next/link";
import Image from "next/image";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import {
  Eye,
  FolderOpen,
  Globe,
  Images,
  Lock,
  Plus,
  RotateCcw,
  Users,
  X,
} from "lucide-react";
import { PoolCollage } from "./PoolCollage";
import { useSettings } from "@/hooks/useSettings";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";

/**
 * A pool as returned by `GET /api/pools` — and as prepared by the server
 * component in `app/pools/page.tsx` for the first page.
 */
export interface PoolListItem {
  id: string;
  name: string;
  description: string;
  thumbnail: string;
  thumbnails: string[];
  itemCount: number;
  viewCount: number;
  contentRating: PoolContentRating;
  isPublic?: boolean;
  creator: {
    name: string;
    isPremium: boolean;
  };
  createdAt: string;
  updatedAt: string;
  lastItemAddedAt: string;
  newItemsToday: number;
  newItemsThisWeek: number;
  contributors: number;
}

interface PoolListProps {
  filters: {
    search: string;
    creator: string;
    contributor: string;
    minItems: number;
    sortBy: SortBy;
    timeRange: string;
  };
  page: number;
  totalPages: number;
  /**
   * Server-rendered first page. Used as the initial state so the hydrated list
   * shows the same pools as the SSR HTML instead of an empty grid.
   */
  initialPools?: PoolListItem[];
  onPageChange: (page: number) => void;
  onTotalPagesChange: (total: number) => void;
  onPoolCreated?: () => void;
  onClearFilters?: () => void;
}

const RATING_BADGE: Record<PoolContentRating, string> = {
  safe: "bg-emerald-500/25 text-emerald-200 border-emerald-400/30",
  sketchy: "bg-amber-500/25 text-amber-200 border-amber-400/30",
  unsafe: "bg-rose-500/25 text-rose-200 border-rose-400/30",
};

/**
 * Pools per page. Kept in sync with `INITIAL_POOLS_LIMIT` in
 * `app/pools/page.tsx` so the server-rendered first page and the first client
 * fetch cover exactly the same slice (no duplicated cards on page 1).
 */
export const POOLS_PER_PAGE = 24;

function pageWindow(current: number, total: number, size = 5): number[] {
  const half = Math.floor(size / 2);
  let start = Math.max(1, Math.min(current - half, total - size + 1));
  const pages: number[] = [];
  for (let i = start; i < start + Math.min(size, total); i++) pages.push(i);
  return pages;
}

export function PoolList({
  filters,
  page,
  totalPages,
  initialPools = [],
  onPageChange,
  onTotalPagesChange,
  onPoolCreated,
  onClearFilters,
}: PoolListProps) {
  const { data: session } = useSession();
  const { settings } = useSettings();
  // The ONE site-wide content-rating filter, shared with the posts page.
  const { ratings, ready: ratingFilterReady, isVisible, blurRestricted } =
    useContentRatingFilter();
  const [pools, setPools] = useState<PoolListItem[]>(initialPools);
  const [loading, setLoading] = useState(initialPools.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newPoolName, setNewPoolName] = useState("");
  const [newPoolDescription, setNewPoolDescription] = useState("");
  const [newPoolRating, setNewPoolRating] = useState<"safe" | "sketchy" | "unsafe">("safe");
  const [newPoolPublic, setNewPoolPublic] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  /** Query string of the last successful fetch (merge vs. replace decision). */
  const lastQueryKeyRef = useRef<string | null>(null);

  const fetchPools = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("page", page.toString());
      params.set("limit", POOLS_PER_PAGE.toString());

      if (filters.search) params.set("search", filters.search);
      if (filters.creator) params.set("creator", filters.creator);
      if (filters.contributor) params.set("contributor", filters.contributor);
      if (filters.timeRange && filters.timeRange !== "all") params.set("time", filters.timeRange);
      // Site-wide rating filter (shared with the posts page).
      ratings.forEach((rating) => params.append("contentRating", rating));
      params.set("sortBy", filters.sortBy);

      const queryKey = params.toString();
      const response = await fetch(`/api/pools?${queryKey}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to load pools");
      }

      if (data.pools) {
        const fetched: PoolListItem[] = data.pools;
        // Refresh of the same view (e.g. after creating a pool): merge so the
        // server-rendered cards stay on screen. A *different* query (filter,
        // sort, page) replaces the list — keeping stale cards there would show
        // pools that no longer match the active filters.
        const isSameView = lastQueryKeyRef.current === queryKey;
        lastQueryKeyRef.current = queryKey;
        setPools((prev) => {
          if (page !== 1 || !isSameView) return fetched;
          const fetchedIds = new Set(fetched.map((pool) => pool.id));
          const kept = prev.filter((pool) => !fetchedIds.has(pool.id));
          return [...fetched, ...kept];
        });
        if (data.pagination && onTotalPagesChange) {
          onTotalPagesChange(data.pagination.totalPages);
        }
      }
    } catch (err) {
      console.error("Error fetching pools:", err);
      setError(err instanceof Error ? err.message : "Failed to load pools");
    } finally {
      setLoading(false);
    }
  }, [page, filters, ratings, onTotalPagesChange]);

  useEffect(() => {
    // Wait until the shared rating filter has been read from storage, so the
    // list does not fetch with the SSR default and again with the stored value.
    if (!ratingFilterReady) return;
    fetchPools();
  }, [fetchPools, ratingFilterReady]);

  const handleCreatePool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.user || !newPoolName.trim()) return;

    setIsCreating(true);
    setCreateError(null);
    try {
      const response = await fetch("/api/pools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newPoolName.trim(),
          description: newPoolDescription.trim(),
          contentRating: newPoolRating,
          isPublic: newPoolPublic,
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to create pool");

      toast.success("Pool created successfully!");
      setShowCreateForm(false);
      setNewPoolName("");
      setNewPoolDescription("");
      setNewPoolRating("safe");
      setNewPoolPublic(true);

      if (onPoolCreated) onPoolCreated();
      else fetchPools();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create pool";
      setCreateError(message);
      toast.error(message);
    } finally {
      setIsCreating(false);
    }
  };

  const filteredPools = pools.filter(
    (pool) =>
      // Hidden, not blurred, when the viewer filtered this rating out.
      isVisible(pool.contentRating) &&
      (filters.search === "" || pool.name.toLowerCase().includes(filters.search.toLowerCase())) &&
      (filters.creator === "" || pool.creator.name.toLowerCase().includes(filters.creator.toLowerCase())) &&
      pool.itemCount >= filters.minItems,
  );

  // A pool the filter allows can still be blurred (anonymous visitors always
  // see restricted pools blurred until sign-in); `safe` is never blurred.
  const shouldBlurCover = (rating: PoolContentRating) =>
    blurRestricted && rating !== "safe" && isVisible(rating);

  const hasActiveFilters =
    filters.search !== "" ||
    filters.creator !== "" ||
    filters.contributor !== "" ||
    filters.minItems > 0;

  const inputClass = "w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500/50 transition-all text-sm dark:[&>option]:bg-zinc-900 dark:[&>option]:text-white";

  // Only show skeletons when there is nothing to display yet — a background
  // refresh (or a failed filter request) must never wipe the server-rendered
  // pools out of the hydrated view.
  if (loading && pools.length === 0) {
    return (
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
        role="status"
        aria-label="Loading pools"
      >
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl overflow-hidden bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 animate-pulse"
          >
            <div className="aspect-[16/9] bg-gray-200 dark:bg-white/10" />
            <div className="p-4 space-y-2">
              <div className="h-4 bg-gray-200 dark:bg-white/10 rounded-lg w-3/4" />
              <div className="h-3 bg-gray-200 dark:bg-white/10 rounded-lg w-1/2" />
            </div>
          </div>
        ))}
        <span className="sr-only">Loading pools…</span>
      </div>
    );
  }

  if (error && pools.length === 0) {
    return (
      <div
        className="p-8 rounded-2xl bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 backdrop-blur-sm text-center"
        role="alert"
      >
        <div className="w-12 h-12 mx-auto mb-3 rounded-xl bg-rose-500/10 flex items-center justify-center">
          <Images className="w-6 h-6 text-rose-400" aria-hidden="true" />
        </div>
        <h3 className="font-semibold text-gray-900 dark:text-white">
          Could not load pools
        </h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1 max-w-md mx-auto">
          {error}
        </p>
        <button
          onClick={fetchPools}
          className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all shadow-lg shadow-purple-500/25"
        >
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {session?.user && (
        <div className="flex justify-end">
          {!showCreateForm ? (
            <button
              onClick={() => setShowCreateForm(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all duration-200 shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              Create pool
            </button>
          ) : (
            <button
              onClick={() => {
                setShowCreateForm(false);
                setCreateError(null);
              }}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-white/15 font-medium text-sm transition-all"
            >
              <X className="w-4 h-4" aria-hidden="true" />
              Cancel
            </button>
          )}
        </div>
      )}

      {showCreateForm && session?.user && (
        <section
          aria-label="Create new pool"
          className="p-5 rounded-2xl bg-white/60 dark:bg-white/5 backdrop-blur-sm border border-gray-200/60 dark:border-white/10"
        >
          <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-1 font-[family-name:var(--font-space-grotesk)]">
            Create new pool
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            Group related posts into a curated collection.
          </p>
          <form onSubmit={handleCreatePool} className="space-y-4">
            <div>
              <label htmlFor="pool-name" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
                Name
              </label>
              <input
                id="pool-name"
                type="text"
                value={newPoolName}
                onChange={(e) => setNewPoolName(e.target.value)}
                maxLength={100}
                className={inputClass}
                placeholder="Pool name *"
                required
              />
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-400 text-right" aria-live="polite">
                {newPoolName.length}/100
              </p>
            </div>
            <div>
              <label htmlFor="pool-description" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
                Description
              </label>
              <textarea
                id="pool-description"
                value={newPoolDescription}
                onChange={(e) => setNewPoolDescription(e.target.value)}
                maxLength={500}
                rows={2}
                className={`${inputClass} resize-none`}
                placeholder="Description (optional)"
              />
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-400 text-right" aria-live="polite">
                {newPoolDescription.length}/500
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pool-rating" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
                  Rating
                </label>
                <select
                  id="pool-rating"
                  value={newPoolRating}
                  onChange={(e) => setNewPoolRating(e.target.value as "safe" | "sketchy" | "unsafe")}
                  className={`${inputClass} cursor-pointer`}
                >
                  <option value="safe">Safe</option>
                  <option value="sketchy">Sketchy</option>
                  <option value="unsafe">Unsafe</option>
                </select>
              </div>
              <div>
                <label htmlFor="pool-visibility" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
                  Visibility
                </label>
                <select
                  id="pool-visibility"
                  value={newPoolPublic ? "public" : "private"}
                  onChange={(e) => setNewPoolPublic(e.target.value === "public")}
                  className={`${inputClass} cursor-pointer`}
                >
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
              </div>
            </div>
            {createError && (
              <p className="text-sm text-rose-500" role="alert">{createError}</p>
            )}
            <button
              type="submit"
              disabled={isCreating || !newPoolName.trim()}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all duration-200 shadow-lg shadow-purple-500/25 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
            >
              {isCreating ? "Creating…" : "Create pool"}
            </button>
          </form>
        </section>
      )}

      {error && pools.length > 0 && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-sm text-rose-600 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {pools.length === 0 ? (
        <div className="text-center py-16 rounded-2xl bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-purple-500/10 flex items-center justify-center">
            <FolderOpen className="w-7 h-7 text-purple-400" aria-hidden="true" />
          </div>
          <h3 className="text-gray-900 dark:text-white font-semibold">No pools yet</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            {session?.user
              ? "Be the first to create a pool!"
              : "Be the first to create a pool — log in to get started."}
          </p>
          {!session?.user && (
            <Link
              href="/login"
              className="mt-4 inline-block px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 text-white font-semibold text-sm shadow-lg shadow-purple-500/25"
            >
              Log in
            </Link>
          )}
        </div>
      ) : filteredPools.length === 0 ? (
        <div className="text-center py-16 rounded-2xl bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-purple-500/10 flex items-center justify-center">
            <FolderOpen className="w-7 h-7 text-purple-400" aria-hidden="true" />
          </div>
          <h3 className="text-gray-900 dark:text-white font-semibold">No pools match your filters</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Try a different search term or clear the filters.
          </p>
          {onClearFilters && (
            <button
              onClick={onClearFilters}
              className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-white/15 font-medium text-sm transition-all"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredPools.map((pool) => (
            <article
              key={pool.id}
              className="rounded-2xl overflow-hidden bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 hover:border-purple-500/30 hover:shadow-lg hover:shadow-purple-500/10 transition-all duration-300 group flex flex-col"
            >
              <Link href={`/pool/${pool.id}`} className="block relative aspect-[16/9]" aria-label={`Open pool ${pool.name}`}>
                {pool.thumbnail ? (
                  <Image
                    src={pool.thumbnail}
                    alt={`${pool.name} cover`}
                    width={640}
                    height={360}
                    className={`object-cover w-full h-full group-hover:scale-[1.03] transition-transform duration-500 ${
                      shouldBlurCover(pool.contentRating) ? "blur-md" : ""
                    }`}
                    unoptimized
                  />
                ) : pool.thumbnails?.length > 0 ? (
                  <PoolCollage
                    thumbnails={pool.thumbnails}
                    className={`w-full h-full group-hover:scale-[1.03] transition-transform duration-500 ${
                      shouldBlurCover(pool.contentRating) ? "blur-md" : ""
                    }`}
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-purple-500/15 to-pink-500/15 flex items-center justify-center">
                    <Images className="w-8 h-8 text-purple-400/50" aria-hidden="true" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent pointer-events-none">
                  <div className="absolute bottom-0 left-0 right-0 p-3">
                    <h3 className="text-white text-sm font-bold line-clamp-1">
                      {pool.name}
                    </h3>
                    {pool.description && (
                      <p className="text-white/70 text-xs line-clamp-1 mt-0.5">
                        {pool.description}
                      </p>
                    )}
                  </div>
                </div>
                <div className="absolute top-2 right-2 flex gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider backdrop-blur-sm border ${RATING_BADGE[pool.contentRating]}`}
                  >
                    {pool.contentRating}
                  </span>
                </div>
                <div className="absolute top-2 left-2 flex gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-black/40 text-white/90 border border-white/20 backdrop-blur-sm"
                    title={pool.isPublic !== false ? "Public pool" : "Private pool"}
                  >
                    {pool.isPublic !== false ? (
                      <Globe className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <Lock className="w-3 h-3" aria-hidden="true" />
                    )}
                    {pool.isPublic !== false ? "Public" : "Private"}
                  </span>
                  {pool.newItemsToday > 0 && (
                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-purple-500/40 text-purple-100 border border-purple-400/30 backdrop-blur-sm">
                      +{pool.newItemsToday} new
                    </span>
                  )}
                </div>
              </Link>

              <div className="p-3.5 space-y-2 flex-grow">
                <div className="flex items-center gap-4 text-xs text-gray-500 dark:text-gray-400">
                  <span className="inline-flex items-center gap-1.5" title={`${pool.itemCount} posts`}>
                    <FolderOpen className="w-3.5 h-3.5 text-purple-400" aria-hidden="true" />
                    {pool.itemCount}
                    <span className="sr-only"> posts</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5" title={`${pool.viewCount} views`}>
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    {pool.viewCount.toLocaleString("en-US")}
                    <span className="sr-only"> views</span>
                  </span>
                  <span
                    className="inline-flex items-center gap-1.5"
                    title={pool.contributors === 1 ? "1 contributor" : `${pool.contributors} contributors`}
                  >
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    {pool.contributors}
                    <span className="sr-only">
                      {pool.contributors === 1 ? " contributor" : " contributors"}
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-gray-400">by</span>
                  <Link
                    href={`/user/${pool.creator.name.toLowerCase()}`}
                    className={`font-medium hover:underline ${
                      pool.creator.isPremium
                        ? "bg-gradient-to-r from-purple-400 to-pink-600 bg-clip-text text-transparent"
                        : "text-purple-600 dark:text-purple-400"
                    }`}
                  >
                    {pool.creator.name}
                  </Link>
                  {pool.contributors > 1 && (
                    <span
                      className="inline-flex items-center gap-1 text-gray-400"
                      title={`${pool.contributors - 1} more contributor${pool.contributors - 1 === 1 ? "" : "s"}`}
                    >
                      <Users className="w-3 h-3" aria-hidden="true" />+{pool.contributors - 1}
                    </span>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <nav className="flex items-center justify-center gap-2" aria-label="Pool pages">
          <button
            onClick={() => page > 1 && onPageChange(page - 1)}
            disabled={page === 1}
            className="px-4 py-2 rounded-xl text-sm font-medium transition-all text-gray-600 dark:text-gray-400 hover:bg-purple-500/10 hover:text-purple-500 disabled:pointer-events-none disabled:opacity-30"
          >
            Previous
          </button>
          <div className="flex items-center gap-1">
            {pageWindow(page, totalPages).map((pageNum) => (
              <button
                key={pageNum}
                onClick={() => onPageChange(pageNum)}
                aria-current={pageNum === page ? "page" : undefined}
                className={`w-9 h-9 rounded-xl text-sm font-medium transition-all ${
                  pageNum === page
                    ? "bg-gradient-to-r from-purple-600 to-pink-600 text-white shadow-lg shadow-purple-500/25"
                    : "text-gray-600 dark:text-gray-400 hover:bg-purple-500/10"
                }`}
              >
                {pageNum}
              </button>
            ))}
          </div>
          <button
            onClick={() => page < totalPages && onPageChange(page + 1)}
            disabled={page === totalPages}
            className="px-4 py-2 rounded-xl text-sm font-medium transition-all text-gray-600 dark:text-gray-400 hover:bg-purple-500/10 hover:text-purple-500 disabled:pointer-events-none disabled:opacity-30"
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}

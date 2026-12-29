"use client";
import { useState, useEffect, useRef } from "react";
import { Dices, Shield } from "lucide-react";
import { ContentRating } from "./PostsPage";
import { useSearchParams } from "next/navigation";
import { ModernSearchInput } from "@/components/ui/ModernSearchInput";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { useSession } from "next-auth/react";
import { useSemanticSearchAvailability } from "@/hooks/useSemanticSearchAvailability";
import type { PostsMediaType } from "@/lib/posts-search-ui";

const SORT_OPTIONS = {
  newest: "🆕 Newest First",
  oldest: "📅 Oldest First",
  most_liked: "❤️ Most Liked",
  most_commented: "💬 Most Commented",
} as const;

/** Media-type segmented control (uiverse-style pills, site palette). */
const MEDIA_TYPE_OPTIONS: ReadonlyArray<{
  value: PostsMediaType;
  label: string;
  title: string;
}> = [
  { value: "all", label: "All", title: "Every media type" },
  { value: "image", label: "Images", title: "Still images only" },
  { value: "gif", label: "GIFs", title: "Animated GIFs only" },
  { value: "video", label: "Videos", title: "Video posts only" },
];

interface FilterState {
  searchText: string;
  tags: string[];
  uploader: string;
  commenter: string;
  sortBy: keyof typeof SORT_OPTIONS;
  minLikes: number;
  dateFrom: string;
  dateTo: string;
  author: string;
  likedBy: string;
  favoritedBy: string;
  dislikedBy: string;
  /** Media-type filter; part of the search-mode switch. */
  mediaType: PostsMediaType;
  /** Semantic (CLIP + Qdrant) ranking; only offered when the API reports it. */
  semantic: boolean;
  /** Follow feed: posts by followed users/tags (browse mode only). */
  following: boolean;
}

interface PostFilterProps {
  filters: FilterState;
  onFilterChange: (filters: FilterState) => void;
  infiniteScroll: boolean;
  onToggleInfiniteScroll: (enabled: boolean) => void;
  /** Site-wide shuffle mode (persisted in localStorage, not in the URL). */
  shuffle: boolean;
  /** False until the stored shuffle state has been read on the client. */
  shuffleReady: boolean;
  onToggleShuffle: () => void;
  /** Staff-only multi-select moderation mode on the posts grid. */
  modMode?: boolean;
  onToggleModMode?: () => void;
  modSelectedCount?: number;
  /**
   * TRUE while a text/media-type/semantic filter is active. Shuffle is a
   * browsing mode, so the button locks (with an explanation) instead of
   * silently seeding an order the search results do not use.
   */
  searchModeActive: boolean;
}

export function PostFilter({
  filters,
  onFilterChange,
  infiniteScroll,
  onToggleInfiniteScroll,
  shuffle,
  shuffleReady,
  onToggleShuffle,
  modMode = false,
  onToggleModMode,
  modSelectedCount = 0,
  searchModeActive,
}: PostFilterProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const { data: session, status } = useSession();
  const isAuthenticated = status === "authenticated" && !!session;
  const isStaff =
    status === "authenticated" &&
    !!session?.user?.role &&
    ["moderator", "admin"].includes(session.user.role);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const searchParams = useSearchParams();
  // Probes `/api/search` once per session; hidden when the deployment has no
  // semantic backend, so this never promises something the server cannot do.
  const { available: semanticAvailable } = useSemanticSearchAvailability();
  // Content ratings are the site-wide filter, shared with the pools page.
  // This component only consumes and toggles it, never stores it locally.
  const { ratings: contentRatings, toggle: toggleContentRating } =
    useContentRatingFilter();

  const filtersRef = useRef(filters);
  const onFilterChangeRef = useRef(onFilterChange);

  // Sync refs after every render
  useEffect(() => {
    filtersRef.current = filters;
    onFilterChangeRef.current = onFilterChange;
  });

  useEffect(() => {
    const author = searchParams?.get("uploader");
    const currentFilters = filtersRef.current;
    if (author && currentFilters.uploader !== author) {
      onFilterChangeRef.current({ ...currentFilters, uploader: author });
    }
  }, [searchParams]);

  // Check if advanced filters are active
  const hasAdvancedFilters =
    filters.uploader ||
    filters.commenter ||
    filters.minLikes > 0 ||
    filters.dateFrom ||
    filters.dateTo ||
    filters.author ||
    filters.likedBy ||
    filters.favoritedBy ||
    filters.dislikedBy;

  const ratingColors = {
    safe: {
      bg: "bg-emerald-500",
      light: "bg-emerald-100",
      text: "text-emerald-800",
    },
    sketchy: {
      bg: "bg-amber-500",
      light: "bg-amber-100",
      text: "text-amber-800",
    },
    unsafe: { bg: "bg-red-500", light: "bg-red-100", text: "text-red-800" },
  };

  return (
    <div className="p-4 rounded-xl bg-white/80 dark:bg-gray-900/80 backdrop-blur-md border border-white/20 dark:border-gray-600/30 shadow-lg transition-all">
      {/* Main Filter Row */}
      <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 mb-3">
        <ModernSearchInput
          placeholder="🔍 Search posts, tags, descriptions..."
          value={filters.searchText}
          onChange={(value) =>
            onFilterChange({ ...filters, searchText: value })
          }
          maxWidth="300px"
        />

        <select
          className="px-3.5 py-2 border-none rounded-xl bg-gray-100/80 dark:bg-gray-700/80 text-sm font-medium cursor-pointer transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 min-w-[160px] focus-visible:ring-2 focus-visible:ring-purple-500"
          value={filters.sortBy}
          onChange={(e) =>
            onFilterChange({
              ...filters,
              sortBy: e.target.value as keyof typeof SORT_OPTIONS,
            })
          }
          aria-label="Sort posts"
        >
          {Object.entries(SORT_OPTIONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

        <button
          className={`flex-shrink-0 px-3.5 py-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap bg-gradient-to-r from-indigo-600 to-purple-700 text-white hover:shadow-lg relative overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-300`}
          onClick={() => setShowAdvanced(!showAdvanced)}
          aria-expanded={showAdvanced}
          aria-controls="advanced-filters"
        >
          {hasAdvancedFilters ? "⚙️ Filters" : "⚙️ More"}
        </button>
      </div>

      {/* Media type + content rating row */}
      <div className="flex flex-wrap gap-2 items-center mb-3 pb-3 border-b border-gray-200/50 dark:border-gray-600/50">
        {/* Media type: compact segmented control */}
        <div
          role="group"
          aria-label="Filter by media type"
          className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-gray-100/80 dark:bg-gray-700/60"
        >
          {MEDIA_TYPE_OPTIONS.map((option) => {
            const isActive = filters.mediaType === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isActive}
                title={option.title}
                onClick={() =>
                  onFilterChange({ ...filters, mediaType: option.value })
                }
                className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium cursor-pointer transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
                  isActive
                    ? "bg-white dark:bg-gray-900 text-purple-700 dark:text-purple-300 shadow-sm"
                    : "text-gray-600 dark:text-gray-300 hover:text-purple-700 dark:hover:text-purple-300"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {semanticAvailable && (
          <button
            type="button"
            aria-pressed={filters.semantic}
            title={
              filters.semantic
                ? "Semantic search is on: results are ranked by meaning, not just keywords. Click to turn it off."
                : "Rank results by meaning (CLIP embeddings) instead of keywords alone."
            }
            onClick={() =>
              onFilterChange({ ...filters, semantic: !filters.semantic })
            }
            className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium cursor-pointer transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
              filters.semantic
                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300 hover:bg-gray-200/80 dark:hover:bg-gray-700"
            }`}
          >
            ✨ Semantic
          </button>
        )}

        {(["safe", "sketchy", "unsafe"] as ContentRating[]).map((rating) => {
          const colors = ratingColors[rating];
          const isActive = contentRatings.includes(rating);
          return (
            <button
              key={rating}
              type="button"
              aria-pressed={isActive}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium cursor-pointer transition-all relative overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
                isActive
                   ? `${colors.bg} text-white`
                   : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300"
               }`}
              onClick={() => toggleContentRating(rating)}
            >
              {rating === "safe"
                ? "✅ Safe"
                : rating === "sketchy"
                  ? "⚠️ Sketchy"
                  : "🔞 Unsafe"}
            </button>
          );
        })}

          <button
            type="button"
            aria-pressed={filters.following && !searchModeActive}
            aria-disabled={!isAuthenticated || searchModeActive || undefined}
            title={
              !isAuthenticated
                ? "Sign in to see posts from users and tags you follow."
                : searchModeActive
                ? "The follow feed is a browsing mode and pauses while a search filter is active."
                : filters.following
                  ? "Following feed on: posts from users and tags you follow. Click to show everything."
                  : "Show only posts from users and tags you follow."
            }
            onClick={() => {
              if (!isAuthenticated || searchModeActive) return;
              onFilterChange({ ...filters, following: !filters.following });
            }}
            className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium cursor-pointer transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
              filters.following && !searchModeActive
                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                : "bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300 hover:bg-gray-200/80 dark:hover:bg-gray-700"
            }`}
          >
            Following
          </button>

        <button
          onClick={() => onToggleInfiniteScroll(!infiniteScroll)}
          type="button"
          aria-pressed={infiniteScroll}
          className={`px-4 py-2 text-sm font-normal rounded-lg transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
            infiniteScroll
              ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
              : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700"
          }`}
        >
          ♾️ Infinite Scroll
        </button>

        <button
          onClick={() => {
            // Locked while searching: browsing order only. The click is
            // ignored instead of the button being natively disabled so the
            // explanation in `title` stays reachable (a disabled button
            // swallows pointer events in some browsers).
            if (searchModeActive) return;
            onToggleShuffle();
          }}
          type="button"
          aria-pressed={shuffle && !searchModeActive}
          aria-disabled={searchModeActive || undefined}
          title={
            searchModeActive
              ? "Shuffle is for browsing, not search. Clear the search text and the media/semantic filters to shuffle again."
              : shuffle
                ? "Shuffle is active: every page keeps the same random order. Click to go back to the normal order."
                : "Shuffle the listing. While it is active, pages stay in one fixed random order."
          }
          disabled={!shuffleReady}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-normal rounded-lg transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 disabled:opacity-50 disabled:cursor-not-allowed ${
            searchModeActive
              ? "bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-500 cursor-not-allowed"
              : shuffle
                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700"
          }`}
        >
          <Dices className="w-4 h-4" aria-hidden="true" />
          {shuffle && !searchModeActive ? "Unshuffle" : "Shuffle"}
        </button>

        {isStaff && onToggleModMode && (
          <button
            type="button"
            onClick={onToggleModMode}
            aria-pressed={modMode}
            title={
              modMode
                ? "Moderation selection is active: click tiles to select them. Click to exit."
                : "Select multiple posts on this page to delete them or change their content rating."
            }
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500 ${
              modMode
                ? "bg-red-600 text-white shadow-sm hover:bg-red-700"
                : "bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 dark:bg-red-900/20 dark:text-red-300 dark:border-red-500/30 dark:hover:bg-red-900/30"
            }`}
          >
            <Shield className="w-4 h-4" aria-hidden="true" />
            {modMode
              ? modSelectedCount > 0
                ? `Exit Mod (${modSelectedCount})`
                : "Exit Mod"
              : "Mod"}
          </button>
        )}
      </div>

      {/* Advanced Filters */}
      <div
        id="advanced-filters"
        className={`overflow-hidden transition-all ${showAdvanced ? "max-h-[500px] opacity-100" : "max-h-0 opacity-0"}`}
        inert={!showAdvanced}
        aria-hidden={!showAdvanced}
      >
        {searchModeActive && (
          <p className="pt-3 text-[11px] leading-snug text-amber-600 dark:text-amber-400">
            Uploader, commenter and vote filters only apply in browse mode.
            Search supports text, media type, rating, tags, date and sort.
          </p>
        )}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2 pt-3 border-t border-gray-200/50 dark:border-gray-600/50">
          <input
            type="text"
            placeholder="👤 Uploader"
            value={filters.uploader}
            onChange={(e) =>
              onFilterChange({ ...filters, uploader: e.target.value })
            }
            aria-label="Filter by uploader"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <input
            type="text"
            placeholder="💬 Commenter"
            value={filters.commenter}
            onChange={(e) =>
              onFilterChange({ ...filters, commenter: e.target.value })
            }
            aria-label="Filter by commenter"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <input
            type="number"
            min="0"
            placeholder="❤️ Min likes"
            value={filters.minLikes || ""}
            onChange={(e) =>
              onFilterChange({
                ...filters,
                minLikes: parseInt(e.target.value) || 0,
              })
            }
            aria-label="Minimum likes"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <input
            type="text"
            placeholder="👤 Author"
            value={filters.author}
            onChange={(e) =>
              onFilterChange({ ...filters, author: e.target.value })
            }
            aria-label="Filter by author"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <input
            type="text"
            placeholder="❤️ Liked by"
            value={filters.likedBy}
            onChange={(e) =>
              onFilterChange({ ...filters, likedBy: e.target.value })
            }
            aria-label="Liked by user"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <input
            type="text"
            placeholder="⭐ Favorited by"
            value={filters.favoritedBy}
            onChange={(e) =>
              onFilterChange({ ...filters, favoritedBy: e.target.value })
            }
            aria-label="Favorited by user"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <input
            type="text"
            placeholder="👎 Disliked by"
            value={filters.dislikedBy}
            onChange={(e) =>
              onFilterChange({ ...filters, dislikedBy: e.target.value })
            }
            aria-label="Disliked by user"
            className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 focus-visible:ring-2 focus-visible:ring-purple-500"
          />

          <button
            type="button"
            className={`px-3 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
              showDatePicker
                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                : ""
            }`}
            onClick={() => setShowDatePicker(!showDatePicker)}
            aria-expanded={showDatePicker}
            aria-controls="date-range-picker"
          >
            📅{" "}
            {filters.dateFrom || filters.dateTo
              ? "Date filtered"
              : "Date range"}
          </button>
        </div>

        {/* Date Picker Section */}
        <div
          id="date-range-picker"
          className={`overflow-hidden transition-all ${showDatePicker ? "max-h-[200px] opacity-100 mb-3" : "max-h-0 opacity-0 mb-0"}`}
          inert={!showDatePicker}
          aria-hidden={!showDatePicker}
        >
          <div className="flex items-center gap-2 p-3 bg-gray-100/50 dark:bg-gray-700/50 rounded-lg flex-wrap">
            <label
              htmlFor="post-date-from"
              className="text-sm text-gray-600 dark:text-gray-300"
            >
              From:
            </label>
            <input
              id="post-date-from"
              type="date"
              value={filters.dateFrom}
              onChange={(e) =>
                onFilterChange({ ...filters, dateFrom: e.target.value })
              }
              className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 min-w-[140px] focus-visible:ring-2 focus-visible:ring-purple-500"
            />
            <label
              htmlFor="post-date-to"
              className="text-sm text-gray-600 dark:text-gray-300"
            >
              To:
            </label>
            <input
              id="post-date-to"
              type="date"
              value={filters.dateTo}
              onChange={(e) =>
                onFilterChange({ ...filters, dateTo: e.target.value })
              }
              className="px-3 py-2 border-none rounded-lg bg-gray-100/80 dark:bg-gray-700/80 text-sm transition-all focus:outline-none focus:bg-white dark:focus:bg-gray-700 focus:ring-2 focus:ring-purple-300/50 min-w-[140px] focus-visible:ring-2 focus-visible:ring-purple-500"
            />
            <button
              type="button"
              className="px-3 py-2 rounded-lg text-sm font-medium transition-all bg-gray-100/80 dark:bg-gray-700/80 text-gray-600 dark:text-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
              onClick={() => {
                onFilterChange({ ...filters, dateFrom: "", dateTo: "" });
                setShowDatePicker(false);
              }}
            >
              Clear &amp; Close
            </button>
          </div>
        </div>
      </div>

      {/* Active Tag Filters Display */}
      {filters.tags && filters.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 pt-3 border-t border-gray-200/50">
          <span className="text-sm text-gray-600 dark:text-gray-300">
            Active Tags:
          </span>
          {filters.tags.map((tag, index) => (
            <div
              key={`${tag}-${index}`}
              className="flex items-center gap-1 px-2 py-1 bg-gradient-to-r from-indigo-600 to-purple-700 text-white rounded-full text-xs font-medium"
            >
              {tag}
              <button
                type="button"
                onClick={() => {
                  const currentTags = filtersRef.current.tags;
                  const newTags = currentTags.filter((_, i) => i !== index);
                  onFilterChangeRef.current({
                    ...filtersRef.current,
                    tags: newTags,
                  });

                  const url = new URL(window.location.href);
                  const params = new URLSearchParams(url.search);
                  params.delete("tag");
                  newTags.forEach((t) => params.append("tag", t));

                  // Replace, never push: toggling a filter must not create
                  // history entries (the parent keeps `?search/type/semantic`
                  // in sync the same way).
                  window.history.replaceState(
                    {},
                    "",
                    `${url.pathname}?${params.toString()}`,
                  );
                  sessionStorage.removeItem("active_tag_filter");
                  sessionStorage.removeItem("tag_filter_applied");
                }}
                className="ml-1 text-white hover:bg-white/25 rounded-full w-4 h-4 inline-flex items-center justify-center bg-none border-none cursor-pointer text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
                aria-label={`Remove tag filter ${tag}`}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

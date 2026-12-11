import { PoolContentRating, SortBy } from "./PoolsPage";
import { RotateCcw } from "lucide-react";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";

interface PoolFilterProps {
  filters: {
    search: string;
    creator: string;
    contributor: string;
    minItems: number;
    sortBy: SortBy;
    timeRange: "all" | "day" | "week" | "month" | "year";
  };
  onFilterChange: (filters: PoolFilterProps["filters"]) => void;
  onClearFilters?: () => void;
}

export function PoolFilter({ filters, onFilterChange, onClearFilters }: PoolFilterProps) {
  // Site-wide content-rating filter, shared with the posts page.
  const { ratings: contentRatings, toggle: toggleContentRating } =
    useContentRatingFilter();

  const handleRatingToggle = (rating: PoolContentRating) => {
    toggleContentRating(rating);
  };

  const hasActiveFilters =
    filters.search !== "" ||
    filters.creator !== "" ||
    filters.contributor !== "" ||
    filters.minItems > 0 ||
    filters.sortBy !== "newest" ||
    filters.timeRange !== "all";

  const inputClass = "w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500/50 transition-all text-sm dark:[&>option]:bg-zinc-900 dark:[&>option]:text-white";

  const pillClass = (active: boolean) =>
    `px-3.5 py-1.5 rounded-xl text-sm font-medium transition-all ${
      active
        ? "bg-purple-500/20 text-purple-600 dark:text-purple-300 border border-purple-500/30"
        : "bg-gray-100 dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-transparent hover:bg-gray-200 dark:hover:bg-white/10"
    }`;

  const ratingClass = (active: boolean, rating: PoolContentRating) =>
    `px-3.5 py-1.5 rounded-xl text-sm font-medium transition-all ${
      active
        ? rating === "safe"
          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30"
          : rating === "sketchy"
            ? "bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30"
            : "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30"
        : "bg-gray-100 dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-transparent hover:bg-gray-200 dark:hover:bg-white/10"
    }`;

  return (
    <section
      aria-label="Filter pools"
      className="p-5 rounded-2xl bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          Filter pools
        </h2>
        {hasActiveFilters && onClearFilters && (
          <button
            onClick={onClearFilters}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-purple-600 dark:text-purple-400 hover:underline"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Clear all
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-4">
          <div>
            <label htmlFor="pool-search" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
              Search
            </label>
            <input
              id="pool-search"
              type="search"
              value={filters.search}
              onChange={(e) => onFilterChange({ ...filters, search: e.target.value })}
              placeholder="Search pools by name or description…"
              className={inputClass}
            />
          </div>

          <fieldset>
            <legend className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
              Content rating
            </legend>
            <div className="flex flex-wrap gap-2">
              {(["safe", "sketchy", "unsafe"] as PoolContentRating[]).map((rating) => (
                <button
                  key={rating}
                  onClick={() => handleRatingToggle(rating)}
                  aria-pressed={contentRatings.includes(rating)}
                  className={ratingClass(contentRatings.includes(rating), rating)}
                >
                  {rating.charAt(0).toUpperCase() + rating.slice(1)}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
              Sort by
            </legend>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { value: "newest", label: "Newest" },
                  { value: "most_viewed", label: "Most viewed" },
                  { value: "most_items", label: "Most items" },
                  { value: "recently_updated", label: "Recently updated" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  onClick={() => onFilterChange({ ...filters, sortBy: option.value })}
                  aria-pressed={filters.sortBy === option.value}
                  className={pillClass(filters.sortBy === option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="pool-creator" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
                Created by
              </label>
              <input
                id="pool-creator"
                type="text"
                value={filters.creator}
                onChange={(e) => onFilterChange({ ...filters, creator: e.target.value })}
                placeholder="Creator name"
                className={inputClass}
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="pool-contributor" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
                Contributed to
              </label>
              <input
                id="pool-contributor"
                type="text"
                value={filters.contributor}
                onChange={(e) => onFilterChange({ ...filters, contributor: e.target.value })}
                placeholder="Contributor name"
                className={inputClass}
                autoComplete="off"
              />
            </div>
          </div>

          <fieldset>
            <legend className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1.5 uppercase tracking-wider">
              Time range
            </legend>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { value: "all", label: "All time" },
                  { value: "day", label: "Today" },
                  { value: "week", label: "This week" },
                  { value: "month", label: "This month" },
                  { value: "year", label: "This year" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  onClick={() => onFilterChange({ ...filters, timeRange: option.value })}
                  aria-pressed={filters.timeRange === option.value}
                  className={pillClass(filters.timeRange === option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="flex items-center gap-3">
            <label
              htmlFor="min-items"
              className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
            >
              Min. items
            </label>
            <select
              id="min-items"
              value={filters.minItems}
              onChange={(e) => onFilterChange({ ...filters, minItems: Number(e.target.value) })}
              className={`${inputClass} w-auto cursor-pointer`}
            >
              <option value="0">Any</option>
              <option value="5">5+</option>
              <option value="10">10+</option>
              <option value="25">25+</option>
              <option value="50">50+</option>
              <option value="100">100+</option>
            </select>
          </div>
        </div>
      </div>
    </section>
  );
}

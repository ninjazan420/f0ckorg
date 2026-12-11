"use client";
import { useRef, useState } from "react";
import type { SortBy, Filters } from "./TagsPage";

const tagTypeOptions = [
  { value: "", label: "All types" },
  { value: "character", label: "Character" },
  { value: "copyright", label: "Series" },
  { value: "artist", label: "Artist" },
  { value: "meta", label: "Meta" },
] as const;

interface TagFilterProps {
  filters: Filters;
  onFilterChange: (filters: Filters) => void;
}

const controlClass =
  "rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-sm font-medium text-gray-800 transition-all focus:outline-none focus:ring-2 focus:ring-purple-400/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

/**
 * Search + filters for /tags. This sits directly under the page hero, so the
 * search input is the first interactive element on mobile; the plain
 * <form>/<input> is part of the server-rendered HTML (client components are
 * rendered on the server first) and only the live filtering runs in the browser.
 * Every control keeps driving the same `Filters` state as before.
 */
export function TagFilterModern({ filters, onFilterChange }: TagFilterProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const timeRangeOptions = [
    { value: "all", label: "All time" },
    { value: "day", label: "Today" },
    { value: "week", label: "This week" },
    { value: "month", label: "This month" },
    { value: "year", label: "This year" },
  ] as const;

  const sortOptions = [
    { value: "most_used", label: "Most used" },
    { value: "followers", label: "Most followed" },
    { value: "trending", label: "Activity" },
    { value: "newest", label: "Newest" },
    { value: "alphabetical", label: "A–Z" },
  ] as const;

  const hasAdvancedFilters =
    filters.creator || filters.usedBy || filters.minPosts > 0 || filters.tagType;

  const clearSearch = () => {
    onFilterChange({ ...filters, search: "" });
    searchRef.current?.focus();
  };

  return (
    <section
      aria-label="Search and filter tags"
      className="rounded-2xl border border-zinc-200 bg-white/50 p-4 shadow-sm backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <form
          role="search"
          aria-label="Search tags"
          onSubmit={(event) => event.preventDefault()}
          className="relative w-full sm:max-w-md"
        >
          <label htmlFor="tag-search" className="sr-only">
            Search tags
          </label>
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 fill-zinc-400 dark:fill-zinc-500"
          >
            <path d="M21.53 20.47l-3.66-3.66C19.195 15.24 20 13.214 20 11c0-4.97-4.03-9-9-9s-9 4.03-9 9 4.03 9 9 9c2.215 0 4.24-.804 5.808-2.13l3.66 3.66c.147.146.34.22.53.22s.385-.073.53-.22c.295-.293.295-.767.002-1.06zM3.5 11c0-4.135 3.365-7.5 7.5-7.5s7.5 3.365 7.5 7.5-3.365 7.5-7.5 7.5-7.5-3.365-7.5-7.5z" />
          </svg>
          <input
            ref={searchRef}
            id="tag-search"
            type="search"
            value={filters.search}
            onChange={(event) =>
              onFilterChange({ ...filters, search: event.target.value })
            }
            placeholder="Search tags…"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            className="h-11 w-full rounded-xl border border-zinc-200 bg-white/90 pl-10 pr-10 text-sm text-zinc-800 shadow-sm outline-none transition-colors placeholder:text-zinc-400 focus:border-purple-400 focus:ring-2 focus:ring-purple-400/40 dark:border-zinc-700 dark:bg-zinc-900/90 dark:text-zinc-100 dark:placeholder:text-zinc-500 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
          />
          {filters.search ? (
            <button
              type="button"
              aria-label="Clear tag search"
              onClick={clearSearch}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          ) : null}
        </form>

        <select
          aria-label="Sort tags"
          className={`min-w-[140px] cursor-pointer ${controlClass}`}
          value={filters.sortBy}
          onChange={(e) =>
            onFilterChange({ ...filters, sortBy: e.target.value as SortBy })
          }
        >
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          aria-expanded={showAdvanced}
          className="whitespace-nowrap rounded-xl bg-gradient-to-r from-indigo-600 to-purple-700 px-3.5 py-2 text-sm font-medium text-white transition-all hover:shadow-lg"
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          {hasAdvancedFilters ? "Filters • active" : showAdvanced ? "Fewer filters" : "More filters"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
          Time range
        </span>
        {timeRangeOptions.map((option) => {
          const isActive = filters.timeRange === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={isActive}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold uppercase tracking-wider transition-all ${
                isActive
                  ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
              }`}
              onClick={() =>
                onFilterChange({
                  ...filters,
                  timeRange: option.value as Filters["timeRange"],
                })
              }
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div
        className={`overflow-hidden transition-all ${showAdvanced ? "max-h-[500px] opacity-100" : "max-h-0 opacity-0"}`}
      >
        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2 border-t border-gray-200 pt-3 dark:border-zinc-800">
          <input
            type="text"
            placeholder="Creator"
            aria-label="Filter by creator"
            value={filters.creator}
            onChange={(e) =>
              onFilterChange({ ...filters, creator: e.target.value })
            }
            className={controlClass}
          />

          <input
            type="text"
            placeholder="Used by user"
            aria-label="Filter by user"
            value={filters.usedBy}
            onChange={(e) =>
              onFilterChange({ ...filters, usedBy: e.target.value })
            }
            className={controlClass}
          />

          <input
            type="number"
            min="0"
            placeholder="Min posts"
            aria-label="Minimum posts"
            value={filters.minPosts || ""}
            onChange={(e) =>
              onFilterChange({
                ...filters,
                minPosts: parseInt(e.target.value) || 0,
              })
            }
            className={controlClass}
          />

          <select
            aria-label="Filter by tag type"
            value={filters.tagType ?? ""}
            onChange={(e) =>
              onFilterChange({ ...filters, tagType: e.target.value as Filters["tagType"] })
            }
            className={controlClass}
          >
            {tagTypeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </section>
  );
}

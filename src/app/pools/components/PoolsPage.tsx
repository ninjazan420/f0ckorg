"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { PoolList, type PoolListItem } from "./PoolList";
import { PoolFilter } from "./PoolFilter";
import { Footer } from "@/components/Footer";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { DEFAULT_CONTENT_FILTER } from "@/lib/content-filter";

export type PoolContentRating = "safe" | "sketchy" | "unsafe";
export type SortBy = "newest" | "most_viewed" | "most_items" | "recently_updated";

interface Filters {
  search: string;
  creator: string;
  contributor: string;
  minItems: number;
  sortBy: SortBy;
  timeRange: "all" | "day" | "week" | "month" | "year";
}

interface PoolsPageProps {
  /**
   * First page of public pools, fetched and sanitized by the server component
   * in `app/pools/page.tsx`. Seeded into the list so the hydrated view never
   * blanks out the server-rendered content.
   */
  initialPools?: PoolListItem[];
  /** Total page count for the unfiltered list (server-side count). */
  initialTotalPages?: number;
}

export function PoolsPage({
  initialPools = [],
  initialTotalPages = 1,
}: PoolsPageProps = {}) {
  const router = useRouter();
  // The ONE site-wide content-rating filter, shared with the posts page. It is
  // deliberately not part of the pool filter state: it has no per-page storage
  // and never goes into the URL. PoolFilter renders it, PoolList fetches with it.
  const { ratings: contentRatings, ready: contentRatingsReady } =
    useContentRatingFilter();

  const [filters, setFilters] = useState<Filters>({
    search: "",
    creator: "",
    contributor: "",
    minItems: 0,
    sortBy: "newest",
    timeRange: "all",
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(Math.max(1, initialTotalPages));
  const [refreshKey, setRefreshKey] = useState(0);

  // Signature of the ratings the current page was built for. Starting at the
  // anonymous default (what the server rendered) keeps the hydrated view as-is
  // when the stored filter is the default too.
  const appliedRatingsRef = useRef(DEFAULT_CONTENT_FILTER.join(","));

  const syncToUrl = useCallback((newFilters: Filters, page: number) => {
    const params = new URLSearchParams();
    if (newFilters.search) params.set("search", newFilters.search);
    if (newFilters.creator) params.set("creator", newFilters.creator);
    if (newFilters.contributor) params.set("contributor", newFilters.contributor);
    if (newFilters.minItems > 0) params.set("minItems", String(newFilters.minItems));
    if (newFilters.sortBy !== "newest") params.set("sort", newFilters.sortBy);
    if (newFilters.timeRange !== "all") params.set("time", newFilters.timeRange);
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    router.replace(`/pools${qs ? "?" + qs : ""}`, { scroll: false });
  }, [router]);

  useEffect(() => {
    if (!contentRatingsReady) return;
    const signature = contentRatings.join(",");
    if (appliedRatingsRef.current === signature) return;
    appliedRatingsRef.current = signature;
    // A different rating selection changes the result set, so later pages may
    // no longer exist - restart at page 1. PoolList refetches by itself because
    // it consumes the same filter.
    setCurrentPage(1);
    syncToUrl(filters, 1);
  }, [contentRatings, contentRatingsReady, filters, syncToUrl]);

  const handleFilterChange = (newFilters: Filters) => {
    setFilters(newFilters);
    setCurrentPage(1);
    syncToUrl(newFilters, 1);
  };

  const handleClearFilters = () => {
    // Clears the pool-specific filters only. The content rating is a site-wide
    // preference (posts + pools) and is cleared from its own toggle.
    const cleared: Filters = {
      search: "",
      creator: "",
      contributor: "",
      minItems: 0,
      sortBy: "newest",
      timeRange: "all",
    };
    setFilters(cleared);
    setCurrentPage(1);
    syncToUrl(cleared, 1);
  };

  const handlePoolCreated = () => {
    setRefreshKey((prev) => prev + 1);
    setCurrentPage(1);
  };

  return (
    <div className="min-h-screen flex flex-col">
      <div className="container mx-auto px-4 flex-grow space-y-6 pb-6">
        <PoolFilter filters={filters} onFilterChange={handleFilterChange} onClearFilters={handleClearFilters} />
        <PoolList
          key={refreshKey}
          filters={filters}
          page={currentPage}
          totalPages={totalPages}
          initialPools={initialPools}
          onPageChange={(p) => { setCurrentPage(p); syncToUrl(filters, p); }}
          onTotalPagesChange={setTotalPages}
          onPoolCreated={handlePoolCreated}
          onClearFilters={handleClearFilters}
        />
      </div>
      <Footer />
    </div>
  );
}

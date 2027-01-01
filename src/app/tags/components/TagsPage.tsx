"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { TagList } from "./TagList";
import { TagFilterModern } from "./TagFilterModern";
import { Panel, SectionHeading, StatTile, StatsDisclosure, TagsStats } from "./TagsStats";
import { TopTagsLeaderboard } from "./TopTagsChart";
import { TagSizeChart } from "./TypeDistributionChart";
import { Footer } from "@/components/Footer";
import {
  formatCount,
  formatPercent,
  fractionOf,
  tagTypeBadgeClass,
  tagTypeLabel,
  type TagsOverviewData,
  type TagsRecentTag,
  type TopTagEntry,
} from "@/lib/tags-stats";

export type SortBy =
  | "most_used"
  | "newest"
  | "alphabetical"
  | "trending"
  | "followers";

export type TagType = "character" | "copyright" | "artist" | "meta" | null;

export interface Filters {
  search: string;
  minPosts: number;
  sortBy: SortBy;
  creator: string;
  usedBy: string;
  timeRange: "all" | "day" | "week" | "month" | "year";
  tagType: TagType | "";
}

interface Tag {
  id: string;
  name: string;
  type?: "character" | "copyright" | "artist" | "meta" | null;
  postsCount: number;
  followersCount?: number;
  newPostsToday: number;
  newPostsThisWeek: number;
  createdAt: string;
  updatedAt: string;
}

interface TagsPageProps {
  /** Server-rendered snapshot — real numbers in the HTML, not a skeleton. */
  overview: TagsOverviewData;
  /** Up to 120 tags, rendered as plain links for crawlers. */
  leaderboard: TopTagEntry[];
  recent: TagsRecentTag[];
}

const ITEMS_PER_PAGE = 20;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Deterministic on server and client (no locale/timezone drift). */
function formatAddedDate(iso?: string): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  const monthName = MONTHS[(month ?? 0) - 1];
  if (!year || !monthName || !day) return null;
  return `${monthName} ${day}, ${year}`;
}

function tagHref(name: string) {
  return `/tag/${encodeURIComponent(name)}`;
}

export function TagsPage({ overview, leaderboard, recent }: TagsPageProps) {
  const [filters, setFilters] = useState<Filters>({
    search: "",
    minPosts: 0,
    sortBy: "trending",
    creator: "",
    usedBy: "",
    timeRange: "all",
    tagType: "",
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [tags, setTags] = useState<Tag[]>([]);
  const [error, setError] = useState<string | null>(null);

  const fetchTags = useCallback(
    async (page: number) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (filters.search) params.append("search", filters.search);
        params.append("page", page.toString());
        params.append("limit", ITEMS_PER_PAGE.toString());
        params.append("sortBy", filters.sortBy);

        if (filters.creator) params.append("creator", filters.creator);
        if (filters.usedBy) params.append("usedBy", filters.usedBy);
        if (filters.timeRange !== "all")
          params.append("timeRange", filters.timeRange);
        if (filters.minPosts > 0)
          params.append("minPosts", filters.minPosts.toString());
        if (filters.tagType) params.append("tagType", filters.tagType);

        const response = await fetch(`/api/tags?${params.toString()}`);
        const data = await response.json();

        if (data.tags) {
          setTags(data.tags);
          setTotalPages(data.pagination.totalPages || 1);
        }
      } catch (error) {
        console.error("Error fetching tags:", error);
        setError("An error occurred while fetching tags.");
        setTags([]);
      } finally {
        setLoading(false);
      }
    },
    [filters],
  );

  useEffect(() => {
    setCurrentPage(1);
    fetchTags(1);
  }, [filters, fetchTags]);

  useEffect(() => {
    if (currentPage > 1) {
      fetchTags(currentPage);
    }
  }, [currentPage, fetchTags]);

  const coverage = [
    { label: "Top 10 tags", posts: overview.topTagCoverage.top10 },
    { label: "Top 50 tags", posts: overview.topTagCoverage.top50 },
    { label: "Top 100 tags", posts: overview.topTagCoverage.top100 },
  ];

  const resultStatus = loading
    ? "Loading tags…"
    : error
      ? "Tags could not be loaded."
      : tags.length === 0
        ? "No tags match these filters."
        : `${formatCount(tags.length)} ${tags.length === 1 ? "tag" : "tags"} shown${
            totalPages > 1 ? ` · page ${currentPage} of ${totalPages}` : ""
          }`;

  return (
    <div className="flex min-h-screen flex-col">
      <div className="mx-auto w-full max-w-6xl flex-grow px-4 py-8">
        <header className="mb-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-purple-600 dark:text-purple-400">
            Directory
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Tags
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-zinc-600 dark:text-zinc-400">
            Every tag on f0ck, measured by the public posts it actually carries.
            Pick a tag to open its page, or search the full directory below.
          </p>
        </header>

        {/*
         * Search first, directly under the hero: on mobile this input is the
         * first interactive element. The form/input markup is part of the
         * server-rendered HTML and only the filtering runs in the browser.
         */}
        <div className="mb-8">
          <TagFilterModern filters={filters} onFilterChange={setFilters} />
          <p
            className="mt-2 text-xs tabular-nums text-zinc-500 dark:text-zinc-400"
            aria-live="polite"
            aria-atomic="true"
          >
            {resultStatus}
          </p>
        </div>

        <div className="space-y-10">
          {/* 01 + 02 ─────────────────────────────────────────────────────── */}
          <StatsDisclosure title="Statistics" hint="Overview & activity">
            <section aria-labelledby="tags-overview-heading">
            <SectionHeading
              id="tags-overview-heading"
              ordinal="01"
              title="Overview"
              subtitle="Directory size in public posts. A post with five tags counts as five post–tag assignments."
            />

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <StatTile
                label="Tags"
                value={formatCount(overview.totalTags)}
                context="in the directory"
              />
              <StatTile
                label="Posts tagged"
                value={formatCount(overview.taggedPosts)}
                context="public posts with ≥1 tag"
              />
              <StatTile
                label="Assignments"
                value={formatCount(overview.totalPostTagAssignments)}
                context="post–tag pairs in total"
              />
              <StatTile
                label="Followers"
                value={formatCount(overview.totalFollowers)}
                context="tag favorites across users"
              />
              <StatTile
                label="Avg per tag"
                value={overview.avgAssignmentsPerTag.toFixed(2)}
                context="assignments ÷ tags"
              />
              <StatTile
                label="New this week"
                value={formatCount(overview.newTagsThisWeek)}
                context="tags created in 7 days"
              />
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
              <Panel title="How big are the tags?">
                <TagSizeChart
                  buckets={overview.tagSizeBuckets}
                  totalTags={overview.totalTags}
                />
              </Panel>

              <Panel title="Where the posts sit">
                {overview.totalPostTagAssignments > 0 ? (
                  <div className="space-y-3">
                    <ul className="space-y-2.5">
                      {coverage.map((row) => (
                        <li key={row.label}>
                          <div className="flex items-baseline justify-between gap-2 text-sm">
                            <span className="font-medium text-zinc-800 dark:text-zinc-100">
                              {row.label}
                            </span>
                            <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                              {formatCount(row.posts)}{" "}
                              <span className="text-zinc-400 dark:text-zinc-500">
                                ·{" "}
                                {formatPercent(
                                  row.posts,
                                  overview.totalPostTagAssignments,
                                )}
                              </span>
                            </span>
                          </div>
                          <span
                            className="mt-1 block h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
                            aria-hidden="true"
                          >
                            <span
                              className="block h-full rounded-full bg-gradient-to-r from-orange-400 to-purple-600"
                              style={{
                                width: `${Math.max(
                                  1,
                                  Math.round(
                                    fractionOf(
                                      row.posts,
                                      overview.totalPostTagAssignments,
                                    ) * 100,
                                  ),
                                )}%`,
                              }}
                            />
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Assignments held by the largest tags, out of{" "}
                      {formatCount(overview.totalPostTagAssignments)} in total.
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-zinc-500 dark:text-zinc-400">
                    No public posts carry tags yet.
                  </p>
                )}
              </Panel>
            </div>
            </section>

            <TagsStats />
          </StatsDisclosure>

          {/* 03 ─────────────────────────────────────────────────────────── */}
          <TopTagsLeaderboard
            tags={leaderboard}
            totalPostTagAssignments={overview.totalPostTagAssignments}
          />

          {/* 04 ─────────────────────────────────────────────────────────── */}
          <section aria-labelledby="tags-recent-heading">
            <SectionHeading
              id="tags-recent-heading"
              ordinal="04"
              title="Recently added"
              subtitle="The newest entries in the directory — some are still waiting for their first post."
            />

            {recent.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 px-6 py-8 text-center dark:border-zinc-700">
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  No tags have been created yet.
                </p>
              </div>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {recent.map((tag) => {
                  const badgeClass = tagTypeBadgeClass(tag.type);
                  const label = tagTypeLabel(tag.type);
                  const added = formatAddedDate(tag.createdAt);
                  const hasPosts = tag.postsCount > 0;
                  const content = (
                    <>
                      <span className="font-medium text-zinc-900 group-hover:text-purple-700 dark:text-zinc-100 dark:group-hover:text-purple-300">
                        #{tag.name}
                      </span>
                      {badgeClass && label ? (
                        <span
                          className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badgeClass}`}
                        >
                          {label}
                        </span>
                      ) : null}
                      <span className="text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {hasPosts
                          ? `${formatCount(tag.postsCount)} ${tag.postsCount === 1 ? "post" : "posts"}`
                          : "no posts yet"}
                      </span>
                      {added ? (
                        <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                          {added}
                        </span>
                      ) : null}
                    </>
                  );

                  return (
                    <li key={tag.name}>
                      {hasPosts ? (
                        <Link
                          href={tagHref(tag.name)}
                          className="group inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white/50 px-3 py-2 text-sm shadow-sm backdrop-blur-sm transition-colors hover:border-purple-300 hover:bg-white/80 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-purple-500/40"
                        >
                          {content}
                        </Link>
                      ) : (
                        <span className="group inline-flex items-center gap-2 rounded-xl border border-dashed border-zinc-200 bg-white/30 px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900/30">
                          {content}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 05 ─────────────────────────────────────────────────────────── */}
          <section aria-labelledby="tags-all-heading">
            <SectionHeading
              id="tags-all-heading"
              ordinal="05"
              title="All tags"
              subtitle="The full directory, narrowed by the search and filters at the top of the page."
            />

            <div>
              {loading ? (
                <div className="animate-pulse" aria-hidden="true">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {[...Array(ITEMS_PER_PAGE)].map((_, i) => (
                      <div
                        key={i}
                        className="h-28 rounded-2xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900"
                      />
                    ))}
                  </div>
                </div>
              ) : error ? (
                <div
                  className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                  role="alert"
                >
                  {error}
                </div>
              ) : tags.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-zinc-300 px-6 py-10 text-center dark:border-zinc-700">
                  <p className="text-sm text-zinc-600 dark:text-zinc-300">
                    No tags match these filters.
                  </p>
                </div>
              ) : (
                <>
                  <TagList tags={tags} />

                  <div className="mt-6 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentPage((prev) => Math.max(prev - 1, 1))
                      }
                      disabled={currentPage === 1 || loading}
                      className={`rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
                        currentPage === 1 || loading
                          ? "cursor-not-allowed bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500"
                          : "bg-zinc-200 text-zinc-800 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                      }`}
                    >
                      Previous
                    </button>

                    <span className="rounded-xl bg-purple-100 px-4 py-2 text-sm font-semibold tabular-nums text-purple-700 dark:bg-purple-500/15 dark:text-purple-300">
                      {currentPage} / {totalPages}
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setCurrentPage((prev) => Math.min(prev + 1, totalPages))
                      }
                      disabled={currentPage === totalPages || loading}
                      className={`rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
                        currentPage === totalPages || loading
                          ? "cursor-not-allowed bg-zinc-100 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500"
                          : "bg-zinc-200 text-zinc-800 hover:bg-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                      }`}
                    >
                      Next
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
      <Footer />
    </div>
  );
}

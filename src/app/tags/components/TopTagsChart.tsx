"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Panel, SectionHeading } from "./TagsStats";
import {
  formatCount,
  formatPercent,
  tagTypeBadgeClass,
  tagTypeLabel,
  type TopTagEntry,
} from "@/lib/tags-stats";

interface TopTagsLeaderboardProps {
  tags: TopTagEntry[];
  totalPostTagAssignments: number;
}

type SortKey = "posts" | "name";

/**
 * Section 03: the tag leaderboard.
 *
 * Rows are rendered in full (up to 120) by the server component, so the HTML
 * carries real `/tag/…` links for crawlers; search and sort only re-order that
 * same set on the client. Bars are scaled to the most-used tag, the percentage
 * next to them is the tag's share of all post→tag assignments.
 */
export function TopTagsLeaderboard({
  tags,
  totalPostTagAssignments,
}: TopTagsLeaderboardProps) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("posts");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? tags.filter((tag) => tag.name.toLowerCase().includes(needle))
      : tags;

    const sorted = [...filtered];
    if (sortKey === "name") {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      sorted.sort(
        (a, b) => b.postsCount - a.postsCount || a.name.localeCompare(b.name),
      );
    }
    return sorted;
  }, [tags, query, sortKey]);

  const maxPosts = Math.max(...tags.map((tag) => tag.postsCount), 1);

  return (
    <section aria-labelledby="tags-leaderboard-heading">
      <SectionHeading
        id="tags-leaderboard-heading"
        ordinal="03"
        title="Top tags"
        subtitle="Ranked by public posts carrying the tag. Bars are scaled to the most-used tag; the percentage is that tag's share of all post–tag assignments."
      />

      {tags.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 px-6 py-10 text-center dark:border-zinc-700">
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
            No tag has a public post yet
          </p>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            The leaderboard fills up as soon as posts are tagged.
          </p>
        </div>
      ) : (
        <Panel>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="relative sm:w-64">
              <span className="sr-only">Search tags in the leaderboard</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search tags…"
                className="w-full rounded-xl border border-zinc-200 bg-white/70 px-3 py-2 text-sm text-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-purple-400/60 dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-100"
              />
            </label>

            <div
              className="flex items-center gap-1 rounded-xl border border-zinc-200 bg-white/70 p-0.5 dark:border-zinc-700 dark:bg-zinc-900/70"
              role="group"
              aria-label="Sort leaderboard"
            >
              {(
                [
                  { key: "posts", label: "Posts" },
                  { key: "name", label: "A–Z" },
                ] as const
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={sortKey === option.key}
                  onClick={() => setSortKey(option.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold uppercase tracking-wider transition-colors ${
                    sortKey === option.key
                      ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <p
              className="text-xs tabular-nums text-zinc-500 sm:ml-auto dark:text-zinc-400"
              aria-live="polite"
            >
              {visible.length === tags.length
                ? `${formatCount(tags.length)} tags`
                : `${formatCount(visible.length)} of ${formatCount(tags.length)} tags`}
            </p>
          </div>

          <div className="hidden items-center gap-3 border-b border-zinc-200 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 sm:flex dark:border-zinc-800 dark:text-zinc-400">
            <span className="w-6 text-right">#</span>
            <span className="flex-1">Tag</span>
            <span className="w-16 text-right">Posts</span>
          </div>

          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
              No tag matches “{query.trim()}”.
            </p>
          ) : (
            <ol className="max-h-[30rem] divide-y divide-zinc-100 overflow-y-auto dark:divide-zinc-800">
              {visible.map((tag, index) => {
                const badgeClass = tagTypeBadgeClass(tag.type);
                const label = tagTypeLabel(tag.type);
                const width = Math.max(2, Math.round((tag.postsCount / maxPosts) * 100));

                return (
                  <li key={tag.name} className="flex items-center gap-3 py-2">
                    <span
                      className="w-6 shrink-0 text-right text-xs font-semibold tabular-nums text-zinc-400 dark:text-zinc-500"
                      aria-hidden="true"
                    >
                      {index + 1}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <Link
                          href={`/tag/${encodeURIComponent(tag.name)}`}
                          className="truncate text-sm font-medium text-zinc-900 hover:text-purple-700 hover:underline dark:text-zinc-100 dark:hover:text-purple-300"
                        >
                          #{tag.name}
                        </Link>
                        {badgeClass && label ? (
                          <span
                            className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badgeClass}`}
                          >
                            {label}
                          </span>
                        ) : null}
                        {(tag.followersCount ?? 0) > 0 ? (
                          <span className="hidden shrink-0 text-[10px] tabular-nums text-zinc-400 sm:inline dark:text-zinc-500">
                            {(tag.followersCount ?? 0).toLocaleString("en-US")}{" "}
                            followers
                          </span>
                        ) : null}
                        <span className="ml-auto shrink-0 text-sm font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                          {formatCount(tag.postsCount)}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center gap-2">
                        <span
                          className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
                          aria-hidden="true"
                        >
                          <span
                            className="block h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-600"
                            style={{ width: `${width}%` }}
                          />
                        </span>
                        <span className="w-10 shrink-0 text-right text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
                          {formatPercent(tag.postsCount, totalPostTagAssignments)}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Panel>
      )}
    </section>
  );
}

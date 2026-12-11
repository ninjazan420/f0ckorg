"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivitySparkline } from "./ActivitySparkline";
import { formatCount, normalizeTagsStats, type TagsStats } from "@/lib/tags-stats";

/**
 * Shared section chrome for /tags. The ordinal chip + one-line subtitle is the
 * navigation cue borrowed from cocks.io/slot ("03 Zahlen", "04 Top-Spieler").
 */
export function SectionHeading({
  id,
  ordinal,
  title,
  subtitle,
  action,
}: {
  id?: string;
  ordinal: string;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-4 border-b border-zinc-200/80 pb-3 dark:border-zinc-800">
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex items-center rounded-md border border-purple-500/25 bg-purple-500/10 px-1.5 py-0.5 text-[11px] font-bold tabular-nums tracking-wider text-purple-700 dark:border-purple-400/25 dark:bg-purple-400/10 dark:text-purple-300"
        >
          {ordinal}
        </span>
        <h2
          id={id}
          className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
        >
          {title}
        </h2>
        {action ? <div className="ml-auto">{action}</div> : null}
      </div>
      {subtitle ? (
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>
      ) : null}
    </div>
  );
}

/** Glass card, f0ck's standard surface. */
export function Panel({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border border-zinc-200 bg-white/50 p-4 shadow-sm backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50 ${className}`}
    >
      {title ? (
        <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {title}
        </h3>
      ) : null}
      {children}
    </div>
  );
}

const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

/**
 * Responsive <details> for the statistic blocks on /tags.
 *
 * Closed on mobile so the tag directory is reachable without scrolling past
 * every chart, open on desktop. The server renders it open, so the content is
 * in the HTML for crawlers and no-JS visitors; after hydration the viewport
 * decides. Once the user toggles it, their choice stands until the viewport
 * crosses the breakpoint again.
 */
export function StatsDisclosure({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = detailsRef.current;
    if (!details) return;

    const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const apply = (matches: boolean) => {
      details.open = matches;
    };

    apply(media.matches);
    const onChange = (event: MediaQueryListEvent) => apply(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return (
    <details ref={detailsRef} open className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl border border-zinc-200 bg-white/50 px-4 py-3 text-sm font-semibold text-zinc-800 shadow-sm backdrop-blur-sm transition-colors hover:border-purple-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/60 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-100 dark:hover:border-purple-500/40 [&::-webkit-details-marker]:hidden">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-open:rotate-90 dark:text-zinc-400"
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
        <span>{title}</span>
        {hint ? (
          <span className="ml-auto text-xs font-normal text-zinc-500 dark:text-zinc-400">
            {hint}
          </span>
        ) : null}
      </summary>
      <div className="mt-6 space-y-10">{children}</div>
    </details>
  );
}

/** Big number + small uppercase label + optional context line. */
export function StatTile({
  label,
  value,
  context,
  href,
  compact = false,
}: {
  label: string;
  value: string;
  context?: React.ReactNode;
  href?: string;
  compact?: boolean;
}) {
  const valueClass = `${compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"} font-semibold tabular-nums tracking-tight text-zinc-900 dark:text-zinc-50`;

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white/50 p-4 shadow-sm backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50">
      {href ? (
        <Link
          href={href}
          className={`${valueClass} block truncate hover:text-purple-700 hover:underline dark:hover:text-purple-300`}
        >
          {value}
        </Link>
      ) : (
        <p className={valueClass}>{value}</p>
      )}
      <p className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
        {label}
      </p>
      {context ? (
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{context}</p>
      ) : null}
    </div>
  );
}

function tagHref(name: string) {
  return `/tag/${encodeURIComponent(name)}`;
}

/**
 * Section 02 of /tags: live activity straight from the post collection.
 *
 * One request to `/api/tags?stats=true` (today/week counters, most active tag,
 * 7-day series, busiest tags this week, real contributors) — no per-tag
 * requests, no client-side N+1.
 */
export function TagsStats() {
  const [stats, setStats] = useState<TagsStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const fetchStats = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/tags?stats=true", { signal });
      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`);
      }
      const data = await response.json();
      const normalized = normalizeTagsStats(data?.stats);
      if (!normalized) {
        throw new Error("Malformed statistics payload");
      }
      setStats(normalized);
    } catch (err) {
      if (signal.aborted) return;
      console.error("Error fetching tag statistics:", err);
      setError("Live activity could not be loaded.");
      setStats(null);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchStats(controller.signal);
    return () => controller.abort();
  }, [fetchStats, reloadToken]);

  return (
    <section aria-labelledby="tags-activity-heading">
      <SectionHeading
        id="tags-activity-heading"
        ordinal="02"
        title="Activity"
        subtitle="Counted live from the post collection — public posts only, so the numbers match what /tag/… actually lists."
        action={
          !loading && stats ? (
            <span className="text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {formatCount(stats.tagsWithNewPostsThisWeek)} tags touched this week
            </span>
          ) : null
        }
      />

      {loading ? (
        <StatsSkeleton />
      ) : error ? (
        <div
          className="rounded-2xl border border-red-200 bg-red-50 px-6 py-8 text-center dark:border-red-500/30 dark:bg-red-500/10"
          role="alert"
        >
          <p className="text-sm font-medium text-red-700 dark:text-red-300">
            {error}
          </p>
          <button
            type="button"
            onClick={() => setReloadToken((token) => token + 1)}
            className="mt-3 rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-500"
          >
            Try again
          </button>
        </div>
      ) : !stats ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 px-6 py-8 text-center dark:border-zinc-700">
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            No activity yet. Counters appear as soon as posts carry tags.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
            <StatTile
              label="Posts today"
              value={formatCount(stats.postsToday)}
              context="tagged, created today"
            />
            <StatTile
              label="Tags active today"
              value={formatCount(stats.tagsWithNewPostsToday)}
              context="got at least one post"
            />
            <StatTile
              label="Posts this week"
              value={formatCount(stats.postsThisWeek)}
              context="last 7 days"
            />
            <StatTile
              label="Tags active this week"
              value={formatCount(stats.tagsWithNewPostsThisWeek)}
              context="last 7 days"
            />
            <StatTile
              label="Most active today"
              compact
              value={stats.mostActiveTagToday ? `#${stats.mostActiveTagToday.name}` : "—"}
              href={stats.mostActiveTagToday ? tagHref(stats.mostActiveTagToday.name) : undefined}
              context={
                stats.mostActiveTagToday
                  ? `${formatCount(stats.mostActiveTagToday.count)} posts today`
                  : "no tagged posts today"
              }
            />
          </div>

          <div
            className={`grid grid-cols-1 gap-3 ${
              stats.topContributors.length > 0 ? "lg:grid-cols-3" : "lg:grid-cols-2"
            }`}
          >
            <Panel title="Posts per day · last 7 days">
              <ActivitySparkline points={stats.activity} />
            </Panel>

            <Panel title="Busiest tags this week">
              {stats.topTagsThisWeek.length > 0 ? (
                <ol className="space-y-1.5 text-sm">
                  {stats.topTagsThisWeek.map((tag, index) => (
                    <li key={tag.name} className="flex items-center gap-2">
                      <span
                        className="w-4 shrink-0 text-right text-[11px] font-semibold tabular-nums text-zinc-400 dark:text-zinc-500"
                        aria-hidden="true"
                      >
                        {index + 1}
                      </span>
                      <Link
                        href={tagHref(tag.name)}
                        className="min-w-0 flex-1 truncate text-zinc-800 hover:text-purple-700 hover:underline dark:text-zinc-100 dark:hover:text-purple-300"
                      >
                        #{tag.name}
                      </Link>
                      <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatCount(tag.postsCount)}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                  No tagged posts in the last 7 days.
                </p>
              )}
            </Panel>

            {/* Omitted entirely until real creators exist — migrated tags have
                no creator, and an "unknown" leaderboard was pure noise. */}
            {stats.topContributors.length > 0 ? (
              <Panel title="Top contributors">
                <ol className="space-y-1.5 text-sm">
                  {stats.topContributors.map((contributor, index) => (
                    <li key={contributor.username} className="flex items-center gap-2">
                      <span
                        className="w-4 shrink-0 text-right text-[11px] font-semibold tabular-nums text-zinc-400 dark:text-zinc-500"
                        aria-hidden="true"
                      >
                        {index + 1}
                      </span>
                      <Link
                        href={`/user/${encodeURIComponent(contributor.username)}`}
                        className="min-w-0 flex-1 truncate text-zinc-800 hover:text-purple-700 hover:underline dark:text-zinc-100 dark:hover:text-purple-300"
                      >
                        {contributor.username}
                      </Link>
                      <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatCount(contributor.tagsCount)}{" "}
                        {contributor.tagsCount === 1 ? "tag" : "tags"}
                      </span>
                    </li>
                  ))}
                </ol>
              </Panel>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function StatsSkeleton() {
  return (
    <div className="animate-pulse" aria-hidden="true">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        {[...Array(5)].map((_, i) => (
          <div
            key={i}
            className="h-[92px] rounded-2xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900"
          />
        ))}
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
        {[...Array(3)].map((_, i) => (
          <div
            key={i}
            className="h-44 rounded-2xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900"
          />
        ))}
      </div>
    </div>
  );
}

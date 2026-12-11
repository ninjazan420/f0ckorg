"use client";

import { useState, useEffect, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { isRatingBlurred } from "@/lib/content-filter";

/* ------------------------------------------------------------------ */
/* Types shared with /api/user/stats and the profile dashboard         */
/* ------------------------------------------------------------------ */

export interface WeeklyPoint {
  /** ISO date (YYYY-MM-DD) of the week start (Monday, UTC). */
  week: string;
  count: number;
}

export interface TopTagPoint {
  name: string;
  count: number;
}

export interface TopPostPoint {
  id: string | null;
  title: string;
  thumbnail: string;
  likes: number;
  favorites?: number;
  comments?: number;
  score?: number;
  /**
   * Content rating of the upload. Optional because `/api/user/stats` does not
   * publish it yet; when it is missing the post counts as safe (the same
   * fail-safe `/posts` uses) and is shown.
   */
  contentRating?: string | null;
}

export interface RatingBreakdownPoint {
  rating: "safe" | "sketchy" | "unsafe";
  count: number;
}

export interface BestDayPoint {
  date: string;
  count: number;
}

export interface MostActiveWeekdayPoint {
  weekday: number;
  name: string;
  count: number;
}

export interface StatsVisibilityFlags {
  showUploads: boolean;
  showComments: boolean;
  showLikes: boolean;
}

export interface RecentComment {
  id: string;
  content: string;
  createdAt: string;
  postTitle: string;
  postId?: number | string | null;
}

export interface UserStatsPayload {
  totalUploads: number;
  totalLikesReceived: number;
  totalComments: number;
  totalFavorites: number;
  memberSince?: string | null;
  weeklyUploads: WeeklyPoint[];
  topTags: TopTagPoint[];
  postsThisWeek?: number;
  postsThisMonth?: number;
  likesThisWeek?: number;
  commentsThisWeek?: number;
  avgPostsPerWeek?: number;
  bestDay?: BestDayPoint | null;
  mostActiveWeekday?: MostActiveWeekdayPoint | null;
  firstUpload?: string | null;
  lastUpload?: string | null;
  topPosts?: TopPostPoint[];
  weeklyLikes?: WeeklyPoint[];
  weeklyComments?: WeeklyPoint[];
  /** Interactions per upload as a percentage (1 decimal). */
  engagementRate?: number;
  /** Mean interactions per upload (raw ratio, 2 decimals). */
  avgInteractionsPerUpload?: number;
  /** Longest run of consecutive upload days. */
  longestStreak?: number;
  /** Upload counts per content rating (safe/sketchy/unsafe). */
  ratingBreakdown?: RatingBreakdownPoint[];
  recentComments?: RecentComment[];
  /** "own" = session user's full stats, "public" = aggregate-only. */
  scope: "own" | "public";
  username?: string;
  visibility?: StatsVisibilityFlags;
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export function formatWeekLabel(iso: string): string {
  const date = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatCount(value: number | undefined, hidden: boolean): string {
  if (hidden) return "Hidden";
  return (value ?? 0).toLocaleString("en-US");
}

/* ------------------------------------------------------------------ */
/* Building blocks (also used by the profile dashboard)                */
/* ------------------------------------------------------------------ */

export const STATS_CARD_CLASS =
  "rounded-2xl border border-zinc-200 bg-white/50 p-5 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50 sm:p-6";

export type StatTone =
  | "purple"
  | "orange"
  | "blue"
  | "green"
  | "pink"
  | "cyan"
  | "red"
  | "zinc";

const TONE_TEXT: Record<StatTone, string> = {
  purple: "text-purple-600 dark:text-purple-400",
  orange: "text-orange-600 dark:text-orange-400",
  blue: "text-blue-600 dark:text-blue-400",
  green: "text-green-600 dark:text-green-400",
  pink: "text-pink-600 dark:text-pink-400",
  cyan: "text-cyan-600 dark:text-cyan-400",
  red: "text-red-600 dark:text-red-400",
  zinc: "text-zinc-600 dark:text-zinc-300",
};

const TONE_BAR: Record<"purple" | "orange", string> = {
  purple:
    "bg-gradient-to-t from-purple-600 to-purple-400 dark:from-purple-500 dark:to-purple-300",
  orange:
    "bg-gradient-to-t from-orange-600 to-orange-400 dark:from-orange-500 dark:to-orange-300",
};

/** Numbered section head: ordinal chip + title + one-line subtitle. */
export function SectionHead({
  index,
  title,
  subtitle,
  right,
}: {
  index: number;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 inline-flex h-7 min-w-7 items-center justify-center rounded-lg border border-purple-500/30 bg-purple-500/10 px-1.5 text-[11px] font-semibold tracking-[0.12em] text-purple-600 tabular-nums dark:text-purple-300">
          {String(index).padStart(2, "0")}
        </span>
        <div className="min-w-0">
          <h2 className="font-[family-name:var(--font-space-grotesk)] text-base leading-tight font-semibold text-gray-900 dark:text-gray-100">
            {title}
          </h2>
          {subtitle && (
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {right}
    </div>
  );
}

export function StatGrid({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 ${className}`}
    >
      {children}
    </div>
  );
}

/** Wide stat tile: BIG value, small uppercase label, optional context line. */
export function StatTile({
  value,
  label,
  hint,
  tone = "purple",
  href,
}: {
  value: string | number;
  label: string;
  hint?: string;
  tone?: StatTone;
  href?: string;
}) {
  const body = (
    <>
      <div
        className={`text-2xl leading-none font-semibold tabular-nums ${TONE_TEXT[tone]}`}
      >
        {value}
      </div>
      <div className="mt-1.5 text-[10px] font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
        {label}
      </div>
      {hint && (
        <div className="mt-0.5 truncate text-[11px] text-gray-400 dark:text-gray-500">
          {hint}
        </div>
      )}
    </>
  );

  const className =
    "rounded-2xl border border-zinc-200/70 bg-white/60 px-3 py-3 dark:border-zinc-800 dark:bg-zinc-900/60";

  if (href) {
    return (
      <Link
        href={href}
        className={`${className} block transition-colors hover:border-purple-400/60 dark:hover:border-purple-500/40`}
      >
        {body}
      </Link>
    );
  }

  return <div className={className}>{body}</div>;
}

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/60 px-4 py-6 text-center text-sm text-gray-500 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-gray-400">
      {children}
    </div>
  );
}

/**
 * 12-week upload bar chart. Pure CSS bars, no chart library.
 * Every bar carries a native `title` tooltip plus a value bubble on hover.
 */
export function UploadBarChart({
  series,
  tone = "purple",
  emptyMessage = "No uploads in the last 12 weeks.",
}: {
  series: WeeklyPoint[];
  tone?: "purple" | "orange";
  emptyMessage?: string;
}) {
  if (!series.length) return <EmptyNote>{emptyMessage}</EmptyNote>;

  const max = Math.max(...series.map((point) => point.count), 1);
  const total = series.reduce((sum, point) => sum + point.count, 0);
  if (total === 0) return <EmptyNote>{emptyMessage}</EmptyNote>;

  return (
    <div role="img" aria-label={`Uploads per week for the last ${series.length} weeks, ${total} in total`}>
      <div className="relative pl-8">
        {/* Y axis labels */}
        <div className="absolute top-0 left-0 flex h-[150px] w-7 flex-col justify-between text-right text-[10px] tabular-nums text-gray-400 dark:text-gray-500">
          <span>{max}</span>
          <span>{Math.ceil(max / 2)}</span>
          <span>0</span>
        </div>

        {/* Grid lines */}
        <div className="pointer-events-none absolute top-0 right-0 left-8 h-[150px]">
          <div className="absolute inset-x-0 top-0 border-t border-dashed border-zinc-200/70 dark:border-zinc-800" />
          <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-zinc-200/70 dark:border-zinc-800" />
          <div className="absolute inset-x-0 bottom-0 border-t border-zinc-200 dark:border-zinc-800" />
        </div>

        {/* Bars */}
        <div className="relative ml-8 flex h-[150px] items-end gap-1.5">
          {series.map((point) => {
            const percent = point.count > 0 ? (point.count / max) * 100 : 0;
            return (
              <div
                key={point.week}
                className="group relative flex h-full flex-1 items-end"
              >
                <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  <span className="rounded-md bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap text-white tabular-nums shadow-sm dark:bg-zinc-100 dark:text-zinc-900">
                    {point.count}
                  </span>
                </div>
                <div
                  className={`w-full rounded-t-[3px] transition-[filter] duration-150 group-hover:brightness-110 ${
                    point.count > 0 ? TONE_BAR[tone] : "bg-zinc-300/70 dark:bg-zinc-700/70"
                  }`}
                  style={{
                    height: point.count > 0 ? `${Math.max(percent, 3)}%` : "2px",
                  }}
                  title={`Week of ${formatWeekLabel(point.week)}: ${point.count} upload${
                    point.count === 1 ? "" : "s"
                  }`}
                />
              </div>
            );
          })}
        </div>

        {/* X axis labels */}
        <div className="mt-1.5 ml-8 flex gap-1.5">
          {series.map((point, index) => (
            <div
              key={point.week}
              className="flex-1 text-center text-[9px] whitespace-nowrap text-gray-400 tabular-nums dark:text-gray-500"
            >
              {index % 3 === 0 || index === series.length - 1
                ? formatWeekLabel(point.week)
                : ""}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-[11px] text-gray-400 dark:text-gray-500">
        {total} upload{total === 1 ? "" : "s"} in the last {series.length} weeks
        {" · "}
        weeks start Monday (UTC)
      </p>
    </div>
  );
}

const SPARK_TONE: Record<"green" | "blue", { stroke: string; fill: string; text: string }> = {
  green: {
    stroke: "stroke-green-500 dark:stroke-green-400",
    fill: "fill-green-500/10 dark:fill-green-400/10",
    text: "text-green-600 dark:text-green-400",
  },
  blue: {
    stroke: "stroke-blue-500 dark:stroke-blue-400",
    fill: "fill-blue-500/10 dark:fill-blue-400/10",
    text: "text-blue-600 dark:text-blue-400",
  },
};

/** Compact inline-SVG weekly trend (no chart library). */
export function WeeklySparkline({
  series,
  tone,
  label,
  thisWeek,
}: {
  series: WeeklyPoint[];
  tone: "green" | "blue";
  label: string;
  thisWeek?: number;
}) {
  const values = series.length ? series : [];
  const max = Math.max(...values.map((point) => point.count), 1);
  const total = values.reduce((sum, point) => sum + point.count, 0);
  const palette = SPARK_TONE[tone];

  const points = values
    .map((point, index) => {
      const x = values.length > 1 ? (index / (values.length - 1)) * 100 : 50;
      const y = 30 - (point.count / max) * 26;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
  const area = `0,32 ${points} 100,32`;

  return (
    <div className="rounded-2xl border border-zinc-200/70 bg-white/60 p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
          {label}
        </span>
        <span className={`text-[11px] tabular-nums ${palette.text}`}>
          {total.toLocaleString("en-US")} in 12w
        </span>
      </div>
      <div className={`mt-1.5 text-xl leading-none font-semibold tabular-nums ${palette.text}`}>
        {formatCount(thisWeek, false)}
      </div>
      <div className="text-[10px] text-gray-400 dark:text-gray-500">this week</div>
      {values.length === 0 ? (
        <div className="mt-2 h-9 rounded-md border border-dashed border-zinc-300 dark:border-zinc-700" />
      ) : (
        <svg
          viewBox="0 0 100 34"
          preserveAspectRatio="none"
          className="mt-2 h-9 w-full"
          role="img"
          aria-label={`${label}: ${total} in the last 12 weeks`}
        >
          <polygon points={area} className={palette.fill} stroke="none" />
          <polyline
            points={points}
            fill="none"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={palette.stroke}
          />
        </svg>
      )}
    </div>
  );
}

/** Top tags as horizontal bars with counts. */
export function TopTagBars({ tags }: { tags: TopTagPoint[] }) {
  if (!tags.length) {
    return <EmptyNote>No tags used yet.</EmptyNote>;
  }
  const max = Math.max(...tags.map((tag) => tag.count), 1);

  return (
    <div className="space-y-2.5">
      {tags.map((tag) => (
        <Link
          key={tag.name}
          href={`/tag/${encodeURIComponent(tag.name)}`}
          className="group block"
        >
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-gray-700 group-hover:text-purple-600 dark:text-gray-300 dark:group-hover:text-purple-400">
              #{tag.name}
            </span>
            <span className="shrink-0 text-xs text-gray-500 tabular-nums dark:text-gray-400">
              {tag.count.toLocaleString("en-US")}
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/70 dark:bg-zinc-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-purple-500 to-orange-400"
              style={{ width: `${Math.max((tag.count / max) * 100, 4)}%` }}
            />
          </div>
        </Link>
      ))}
    </div>
  );
}

/**
 * Best postings: ranked uploads as thumbnail cards linking to /post/{id}.
 * Ranked server-side by `likes*3 + favorites*2 + comments*1` (tie-break:
 * likes, then newest). Hidden counters are labelled instead of faked.
 *
 * The thumbnails follow the site-wide content-rating filter: cards whose
 * rating the visitor excluded disappear after mount and a rating that may
 * only be shown covered is blurred. The rank badge keeps the server-side
 * position, so filtering a card never renumbers the rest.
 */
export function TopPostCards({
  posts,
  likesHidden = false,
  commentsHidden = false,
}: {
  posts: TopPostPoint[];
  likesHidden?: boolean;
  commentsHidden?: boolean;
}) {
  const { ratings, ready, isVisible } = useContentRatingFilter();
  const ranked = posts
    .filter((post) => !!post.id)
    .slice(0, 6)
    .map((post, index) => ({ post, rank: index + 1 }));
  const visible = ready
    ? ranked.filter((entry) => isVisible(entry.post.contentRating))
    : ranked;

  if (ranked.length === 0) {
    return <EmptyNote>No uploads to show yet.</EmptyNote>;
  }
  if (visible.length === 0) {
    return (
      <EmptyNote>
        Nothing matches the current content rating filter. Switch the rating to
        see more.
      </EmptyNote>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {visible.map(({ post, rank }) => {
        // A rating that may only be shown covered stays blurred; the card only
        // reaches the client at all when the rating itself is selected.
        const blurred = isRatingBlurred(post.contentRating, ratings);
        return (
          <Link
            key={post.id}
            href={`/post/${post.id}`}
            className="group flex items-center gap-3 rounded-2xl border border-zinc-200/70 bg-white/60 p-2 transition-colors hover:border-purple-400/60 dark:border-zinc-800 dark:bg-zinc-900/60 dark:hover:border-purple-500/40"
          >
            <span className="relative block h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-800">
              {post.thumbnail ? (
                <Image
                  src={getImageUrlWithCacheBuster(post.thumbnail)}
                  alt={post.title}
                  width={64}
                  height={64}
                  unoptimized
                  className={`h-full w-full object-cover transition-transform duration-200 group-hover:scale-105${
                    blurred ? " blur-md" : ""
                  }`}
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-[10px] text-gray-400">
                  no preview
                </span>
              )}
              <span className="absolute top-1 left-1 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-black/60 px-1 text-[10px] font-semibold text-white tabular-nums">
                {rank}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-sm font-medium text-gray-800 group-hover:text-purple-600 dark:text-gray-200 dark:group-hover:text-purple-400">
                {post.title}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 tabular-nums dark:text-gray-400">
                <span title="Likes">
                  ♥{" "}
                  {likesHidden
                    ? "Hidden"
                    : (post.likes ?? 0).toLocaleString("en-US")}
                </span>
                <span title="Favorites">
                  ★ {(post.favorites ?? 0).toLocaleString("en-US")}
                </span>
                <span title="Comments">
                  💬{" "}
                  {commentsHidden
                    ? "Hidden"
                    : (post.comments ?? 0).toLocaleString("en-US")}
                </span>
              </span>
              {typeof post.score === "number" && (
                <span
                  className="mt-1 inline-flex items-center rounded-md border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 text-[10px] font-medium text-purple-600 tabular-nums dark:text-purple-300"
                  title="Engagement score: likes×3 + favorites×2 + comments×1"
                >
                  score {post.score.toLocaleString("en-US")}
                </span>
              )}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/**
 * Compact performance block: engagement rate, longest streak, best weekday
 * and average interactions per upload. Hidden categories render as "Hidden"
 * instead of a fake zero.
 */
export function PerformanceBlock({
  engagementRate,
  avgInteractionsPerUpload,
  longestStreak,
  bestWeekday,
  uploadsHidden = false,
  likesHidden = false,
  commentsHidden = false,
}: {
  engagementRate?: number;
  avgInteractionsPerUpload?: number;
  longestStreak?: number;
  bestWeekday?: MostActiveWeekdayPoint | null;
  uploadsHidden?: boolean;
  likesHidden?: boolean;
  commentsHidden?: boolean;
}) {
  const engagementHidden = uploadsHidden || likesHidden || commentsHidden;

  return (
    <StatGrid>
      <StatTile
        tone="pink"
        value={
          engagementHidden ? "Hidden" : `${(engagementRate ?? 0).toFixed(1)}%`
        }
        label="Engagement rate"
        hint="interactions / uploads"
      />
      <StatTile
        tone="orange"
        value={
          uploadsHidden
            ? "Hidden"
            : (longestStreak ?? 0).toLocaleString("en-US")
        }
        label="Longest streak"
        hint="consecutive upload days"
      />
      <StatTile
        tone="zinc"
        value={uploadsHidden ? "Hidden" : (bestWeekday?.name ?? "—")}
        label="Best weekday"
        hint={
          uploadsHidden
            ? "hidden by user"
            : bestWeekday
              ? `${bestWeekday.count.toLocaleString("en-US")} uploads`
              : "no uploads yet"
        }
      />
      <StatTile
        tone="cyan"
        value={
          engagementHidden
            ? "Hidden"
            : (avgInteractionsPerUpload ?? 0).toFixed(2)
        }
        label="Avg / upload"
        hint="interactions per upload"
      />
    </StatGrid>
  );
}

const RATING_STYLE: Record<
  RatingBreakdownPoint["rating"],
  { label: string; bar: string; dot: string }
> = {
  safe: {
    label: "Safe",
    bar: "bg-gradient-to-r from-green-600 to-emerald-400",
    dot: "bg-green-500",
  },
  sketchy: {
    label: "Sketchy",
    bar: "bg-gradient-to-r from-orange-600 to-amber-400",
    dot: "bg-orange-500",
  },
  unsafe: {
    label: "Unsafe",
    bar: "bg-gradient-to-r from-red-600 to-rose-400",
    dot: "bg-red-500",
  },
};

/** Content-rating mix of the user's uploads as three small bars. */
export function RatingBreakdownBars({
  items,
}: {
  items: RatingBreakdownPoint[];
}) {
  const ordered = (["safe", "sketchy", "unsafe"] as const).map((rating) => ({
    rating,
    count: items.find((item) => item.rating === rating)?.count ?? 0,
  }));
  const total = ordered.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) {
    return <EmptyNote>No uploads rated yet.</EmptyNote>;
  }

  return (
    <div className="space-y-2.5">
      {ordered.map((item) => {
        const share = (item.count / total) * 100;
        const style = RATING_STYLE[item.rating];
        return (
          <div key={item.rating}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="flex items-center gap-1.5 text-gray-700 dark:text-gray-300">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
                  aria-hidden="true"
                />
                {style.label}
              </span>
              <span className="shrink-0 text-xs text-gray-500 tabular-nums dark:text-gray-400">
                {item.count.toLocaleString("en-US")} · {share.toFixed(0)}%
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/70 dark:bg-zinc-800">
              <div
                className={`h-full rounded-full ${style.bar}`}
                style={{ width: `${item.count > 0 ? Math.max(share, 4) : 0}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page view                                                           */
/* ------------------------------------------------------------------ */

/**
 * Shared statistics view. Without `username` it shows the session user's
 * full stats (the former /account/stats page). With `username` it shows
 * the public aggregate stats of a foreign profile (no comment contents,
 * no favorites — /api/user/stats enforces that server-side).
 */
export function StatsView({ username }: { username?: string }) {
  const isForeign = !!username;
  const { status } = useSession();
  const router = useRouter();
  const [stats, setStats] = useState<UserStatsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Own stats stay behind the login wall; foreign stats are public
    // aggregates and load for anonymous visitors too.
    if (!isForeign && status === "unauthenticated") {
      router.push("/login");
    }
  }, [isForeign, status, router]);

  // Foreign stats need no session (public aggregates); own stats wait for
  // the session to resolve. Computed once so the fetch does not double-fire
  // while `useSession` transitions from "loading" to "authenticated".
  const authReady = isForeign || status === "authenticated";

  useEffect(() => {
    if (!authReady) return;

    const url = isForeign
      ? `/api/user/stats?username=${encodeURIComponent(username!)}`
      : "/api/user/stats";

    setLoading(true);
    fetch(url)
      .then(async (res) => {
        if (res.status === 401) {
          setNeedsLogin(true);
          throw new Error("Unauthorized");
        }
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || "Failed to load stats.");
        }
        return res.json();
      })
      .then((data: UserStatsPayload) => {
        setStats(data);
        setError(null);
        setNeedsLogin(false);
      })
      .catch((err) => {
        if (err instanceof Error && err.message === "Unauthorized") return;
        console.error("Failed to load stats:", err);
        setError(
          err instanceof Error ? err.message : "Failed to load stats.",
        );
        setStats(null);
      })
      .finally(() => setLoading(false));
  }, [authReady, isForeign, username]);

  if (loading || (!isForeign && status === "loading")) {
    return (
      <div className="min-h-[calc(100vh-36.8px)] flex flex-col items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-600" />
      </div>
    );
  }

  if (needsLogin) {
    return (
      <div className="min-h-[calc(100vh-36.8px)] flex flex-col items-center justify-center px-4 text-center">
        <p className="text-gray-600 dark:text-gray-400 mb-3">
          Please log in to view statistics.
        </p>
        <Link
          href="/login"
          className="inline-flex items-center justify-center px-4 py-1.5 rounded-full text-sm font-medium bg-purple-600 text-white hover:bg-purple-700 transition-colors"
        >
          Log in
        </Link>
      </div>
    );
  }

  if (!stats || error) {
    return (
      <div className="min-h-[calc(100vh-36.8px)] flex flex-col items-center justify-center px-4 text-center text-gray-500 dark:text-gray-400">
        <p>{error || "Failed to load stats."}</p>
        {isForeign && (
          <Link
            href={`/user/${encodeURIComponent(username!)}`}
            className="mt-3 text-sm text-purple-600 dark:text-purple-400 hover:underline"
          >
            Back to profile
          </Link>
        )}
      </div>
    );
  }

  const profileUsername = stats.username || username;
  const isPublicScope = stats.scope === "public";
  const visibility = stats.visibility ?? {
    showUploads: true,
    showComments: true,
    showLikes: true,
  };
  const weeklyUploads = stats.weeklyUploads ?? [];
  const uploadsHidden = isPublicScope && !visibility.showUploads;
  const likesHidden = isPublicScope && !visibility.showLikes;
  const commentsHidden = isPublicScope && !visibility.showComments;
  const uploadsInWindow = weeklyUploads.reduce((sum, w) => sum + w.count, 0);
  const neverUploaded =
    !uploadsHidden && stats.totalUploads === 0 && uploadsInWindow === 0;

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-white font-[family-name:var(--font-space-grotesk)]">
              {isPublicScope ? `${profileUsername}'s Stats` : "My Stats"}
            </h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {isPublicScope
                ? "Public aggregates only — comment contents and favorites stay private."
                : "Everything you have uploaded, liked and written on f0ck."}
            </p>
          </div>
          <Link
            href={isPublicScope ? `/user/${encodeURIComponent(profileUsername!)}` : "/account"}
            className="text-sm text-purple-600 dark:text-purple-400 hover:underline"
          >
            {isPublicScope ? "Back to profile" : "Back to Account"}
          </Link>
        </div>

        <div className="space-y-4">
          {/* 01 — Overview */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={1}
              title="At a glance"
              subtitle="All-time totals across this profile."
            />
            <StatGrid>
              <StatTile
                tone="purple"
                value={formatCount(stats.totalUploads, uploadsHidden)}
                label="Uploads"
                hint={
                  uploadsHidden
                    ? "hidden by user"
                    : stats.firstUpload
                      ? `since ${formatDay(stats.firstUpload)}`
                      : undefined
                }
              />
              <StatTile
                tone="green"
                value={formatCount(stats.totalLikesReceived, likesHidden)}
                label="Likes received"
                hint={likesHidden ? "hidden by user" : undefined}
              />
              <StatTile
                tone="blue"
                value={formatCount(stats.totalComments, commentsHidden)}
                label="Comments"
                hint={commentsHidden ? "hidden by user" : undefined}
              />
              {!isPublicScope && (
                <StatTile
                  tone="pink"
                  value={stats.totalFavorites.toLocaleString("en-US")}
                  label="Favorites"
                  hint="private to you"
                />
              )}
            </StatGrid>
          </section>

          {/* 02 — Momentum */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={2}
              title="Momentum"
              subtitle="This week (from Monday) and the current month."
            />
            <StatGrid>
              <StatTile
                tone="purple"
                value={formatCount(stats.postsThisWeek, uploadsHidden)}
                label="Uploads this week"
              />
              <StatTile
                tone="purple"
                value={formatCount(stats.postsThisMonth, uploadsHidden)}
                label="Uploads this month"
              />
              <StatTile
                tone="green"
                value={formatCount(stats.likesThisWeek, likesHidden)}
                label="Likes this week"
                hint="on this week's uploads"
              />
              <StatTile
                tone="blue"
                value={formatCount(stats.commentsThisWeek, commentsHidden)}
                label="Comments this week"
              />
              <StatTile
                tone="orange"
                value={uploadsHidden ? "—" : (stats.avgPostsPerWeek ?? 0).toFixed(1)}
                label="Avg uploads / week"
                hint="last 12 weeks"
              />
              <StatTile
                tone="orange"
                value={
                  uploadsHidden
                    ? "—"
                    : stats.bestDay
                      ? stats.bestDay.count.toLocaleString("en-US")
                      : "0"
                }
                label="Best day"
                hint={
                  uploadsHidden
                    ? "hidden by user"
                    : stats.bestDay
                      ? formatDay(stats.bestDay.date)
                      : "no uploads yet"
                }
              />
              <StatTile
                tone="zinc"
                value={
                  uploadsHidden ? "—" : (stats.mostActiveWeekday?.name ?? "—")
                }
                label="Most active day"
                hint={
                  uploadsHidden
                    ? "hidden by user"
                    : stats.mostActiveWeekday
                      ? `${stats.mostActiveWeekday.count.toLocaleString("en-US")} uploads`
                      : undefined
                }
              />
            </StatGrid>
          </section>

          {/* 03 — Upload activity */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={3}
              title="Upload activity"
              subtitle="Uploads per week, last 12 weeks."
            />
            {uploadsHidden ? (
              <EmptyNote>This user keeps their upload activity private.</EmptyNote>
            ) : neverUploaded ? (
              <EmptyNote>No uploads yet — nothing to chart.</EmptyNote>
            ) : (
              <UploadBarChart
                series={weeklyUploads}
                emptyMessage={
                  stats.lastUpload
                    ? `No uploads in the last 12 weeks. Last upload ${formatDay(stats.lastUpload)}.`
                    : "No uploads in the last 12 weeks."
                }
              />
            )}
          </section>

          {/* 04 — Reactions */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={4}
              title="Reactions"
              subtitle="Likes and comments per week, last 12 weeks."
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {!likesHidden && (
                <WeeklySparkline
                  series={stats.weeklyLikes ?? []}
                  tone="green"
                  label="Likes received"
                  thisWeek={stats.likesThisWeek}
                />
              )}
              {!commentsHidden && (
                <WeeklySparkline
                  series={stats.weeklyComments ?? []}
                  tone="blue"
                  label="Comments written"
                  thisWeek={stats.commentsThisWeek}
                />
              )}
              {likesHidden && (
                <EmptyNote>Likes are private for this profile.</EmptyNote>
              )}
              {commentsHidden && (
                <EmptyNote>Comments are private for this profile.</EmptyNote>
              )}
            </div>
          </section>

          {/* 05 — Performance + rating mix */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={5}
              title="Performance"
              subtitle="Engagement per upload, upload streak and the rating mix."
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,240px)]">
              <PerformanceBlock
                engagementRate={stats.engagementRate}
                avgInteractionsPerUpload={stats.avgInteractionsPerUpload}
                longestStreak={stats.longestStreak}
                bestWeekday={stats.mostActiveWeekday}
                uploadsHidden={uploadsHidden}
                likesHidden={likesHidden}
                commentsHidden={commentsHidden}
              />
              <div>
                <div className="mb-2 text-[10px] font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Rating mix
                </div>
                {uploadsHidden ? (
                  <EmptyNote>Rating mix is hidden with the uploads.</EmptyNote>
                ) : (
                  <RatingBreakdownBars items={stats.ratingBreakdown ?? []} />
                )}
              </div>
            </div>
          </section>

          {/* 06 — Tags */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={6}
              title="Top tags"
              subtitle="Most used tags across all uploads."
            />
            {uploadsHidden ? (
              <EmptyNote>Tags are hidden with the uploads.</EmptyNote>
            ) : (
              <TopTagBars tags={stats.topTags ?? []} />
            )}
          </section>

          {/* 07 — Best postings */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={7}
              title="Best postings"
              subtitle="Top 6 by engagement score (likes×3 + favorites×2 + comments)."
            />
            {uploadsHidden ? (
              <EmptyNote>Best postings are hidden by this user.</EmptyNote>
            ) : (
              <TopPostCards
                posts={stats.topPosts ?? []}
                likesHidden={likesHidden}
                commentsHidden={commentsHidden}
              />
            )}
          </section>

          {/* 08 — Recent comments (own scope only) */}
          {!isPublicScope && (
            <section className={STATS_CARD_CLASS}>
              <SectionHead
                index={8}
                title="Recent comments"
                subtitle="Your latest approved comments — only you see these."
              />
              {(stats.recentComments ?? []).length === 0 ? (
                <EmptyNote>No comments yet.</EmptyNote>
              ) : (
                <div className="space-y-3">
                  {(stats.recentComments ?? []).slice(0, 5).map((comment) => (
                    <div
                      key={comment.id}
                      className="border-b border-gray-100 pb-2 last:border-0 dark:border-white/5"
                    >
                      <p className="text-sm text-gray-700 dark:text-gray-300 line-clamp-2">
                        {comment.content}
                      </p>
                      <div className="mt-1 flex items-center gap-2">
                        {comment.postId && (
                          <Link
                            href={`/post/${comment.postId}`}
                            className="text-xs text-purple-600 dark:text-purple-400 hover:underline"
                          >
                            {comment.postTitle}
                          </Link>
                        )}
                        <span className="text-xs text-gray-400 dark:text-gray-400">
                          {formatDay(comment.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <div className="rounded-2xl border border-purple-500/10 bg-purple-500/5 p-4 dark:border-purple-500/10">
            <p className="text-center text-sm text-gray-600 dark:text-gray-400">
              Member since {formatDay(stats.memberSince)}
              {stats.firstUpload && !uploadsHidden
                ? ` · First upload ${formatDay(stats.firstUpload)}`
                : ""}
              {stats.lastUpload && !uploadsHidden
                ? ` · Last upload ${formatDay(stats.lastUpload)}`
                : ""}
            </p>
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}

/**
 * Pure helpers for user statistics resolution and public visibility.
 *
 * The API route (/api/user/stats) and its tests share this single source of
 * truth — no database access in here. "Own" scope is the session user's full
 * stats; "public" scope is another profile's aggregate-only stats.
 */

/** "own" = session user's full stats, "public" = foreign profile aggregates. */
export type StatsScope = "own" | "public";

/**
 * Which stats scope does a request ask for?
 * - no `username` param → the session user's own stats
 * - `username` equal to the session user → still own stats
 * - any other username → public aggregate stats only
 */
export function resolveStatsScope(
  sessionUsername: string | null | undefined,
  requestedUsername: string | null | undefined,
): StatsScope {
  if (!requestedUsername) return "own";
  if (
    sessionUsername &&
    sessionUsername.toLowerCase() === requestedUsername.toLowerCase()
  ) {
    return "own";
  }
  return "public";
}

/** Number of weeks the activity chart covers. */
export const STATS_WEEKS = 12;

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** JS `Date.getUTCDay()` order, index 0 = Sunday. */
export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export interface WeeklyUploadPoint {
  /** ISO date (YYYY-MM-DD) of the week start (Monday, UTC). */
  week: string;
  count: number;
}

export interface TopTagPoint {
  name: string;
  count: number;
}

export interface BestDayPoint {
  /** ISO date (YYYY-MM-DD) of the busiest upload day. */
  date: string;
  count: number;
}

export interface MostActiveWeekdayPoint {
  /** 0 = Sunday … 6 = Saturday (matches `Date#getUTCDay`). */
  weekday: number;
  name: string;
  count: number;
}

export interface TopPostPoint {
  /** Canonical URL id (never the Mongo `_id`). */
  id: string | null;
  title: string;
  thumbnail: string;
  likes: number;
  favorites: number;
  comments: number;
  /** `likes*3 + favorites*2 + comments*1` at ranking time. */
  score: number;
  /** Parent post rating, used by the site-wide content filter. */
  contentRating?: "safe" | "sketchy" | "unsafe";
}

/** Content ratings in display order (matches the Post schema enum). */
export const CONTENT_RATINGS = ["safe", "sketchy", "unsafe"] as const;
export type ContentRating = (typeof CONTENT_RATINGS)[number];

export interface RatingBreakdownPoint {
  rating: ContentRating;
  count: number;
}

export interface AggregateStats {
  totalUploads: number;
  totalLikesReceived: number;
  totalComments: number;
  totalFavorites: number;
  memberSince: Date | string | undefined;
  weeklyUploads: WeeklyUploadPoint[];
  topTags: TopTagPoint[];
  /*
   * Extended aggregates below are optional in the *type* so older callers
   * (and the existing unit tests) keep compiling. The API route always fills
   * every one of them with real data from MongoDB.
   */
  /** Uploads since Monday 00:00 UTC of the current week. */
  postsThisWeek?: number;
  /** Uploads since the first day of the current month (UTC). */
  postsThisMonth?: number;
  /** Likes accumulated by uploads from the current week. */
  likesThisWeek?: number;
  /** Comments written by the user since Monday 00:00 UTC. */
  commentsThisWeek?: number;
  /** Uploads per week averaged over the last 12 weeks (1 decimal). */
  avgPostsPerWeek?: number;
  bestDay?: BestDayPoint | null;
  mostActiveWeekday?: MostActiveWeekdayPoint | null;
  firstUpload?: Date | string | null;
  lastUpload?: Date | string | null;
  /** Best postings ranked by engagement score (top 6, score desc). */
  topPosts?: TopPostPoint[];
  /** Likes received per week for the last 12 weeks. */
  weeklyLikes?: WeeklyUploadPoint[];
  /** Comments written per week for the last 12 weeks. */
  weeklyComments?: WeeklyUploadPoint[];
  /** Interactions per upload as a percentage (1 decimal). */
  engagementRate?: number;
  /** Mean interactions per upload (raw ratio, 2 decimals). */
  avgInteractionsPerUpload?: number;
  /** Longest run of consecutive upload days. */
  longestStreak?: number;
  /** Upload counts per content rating, always in CONTENT_RATINGS order. */
  ratingBreakdown?: RatingBreakdownPoint[];
}

export interface StatsVisibility {
  showUploads: boolean;
  showComments: boolean;
  showLikes: boolean;
}

function toBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Monday 00:00 UTC of the week containing `date`. */
export function startOfWeekUTC(date: Date): Date {
  const day = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const weekday = day.getUTCDay(); // 0 = Sunday
  day.setUTCDate(day.getUTCDate() - ((weekday + 6) % 7));
  return day;
}

/** ISO date (YYYY-MM-DD) of the Monday that starts `date`'s week. */
export function toWeekKey(date: Date | string | null | undefined): string {
  if (date === null || date === undefined || date === "") return "";
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";
  return startOfWeekUTC(parsed).toISOString().slice(0, 10);
}

/** Start of the 12-week window (the Monday 11 weeks before the current one). */
export function statsWindowStart(now: Date = new Date()): Date {
  return new Date(startOfWeekUTC(now).getTime() - (STATS_WEEKS - 1) * WEEK_MS);
}

/**
 * Turns raw aggregation buckets into a zero-filled 12-week series.
 *
 * Buckets arrive with a `$dateTrunc` week-start Date (the Mongo aggregation is
 * the source of truth); anything else that parses as a date is normalised to
 * the same Monday key. Keys are matched by string, never by parsing a custom
 * "%Y-%U" string — that was the old bug where every week rendered as 0.
 */
export function buildWeeklySeries(
  points: Array<{ week: Date | string | null | undefined; count: number }>,
  now: Date = new Date(),
  weeks: number = STATS_WEEKS,
): WeeklyUploadPoint[] {
  const buckets = new Map<string, number>();
  for (const point of points) {
    const key = toWeekKey(point.week);
    if (!key) continue;
    const count = Number.isFinite(point.count) ? point.count : 0;
    buckets.set(key, (buckets.get(key) ?? 0) + count);
  }

  const currentWeek = startOfWeekUTC(now);
  const series: WeeklyUploadPoint[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const weekStart = new Date(currentWeek.getTime() - i * WEEK_MS);
    const key = weekStart.toISOString().slice(0, 10);
    series.push({ week: key, count: buckets.get(key) ?? 0 });
  }
  return series;
}

/** Sum of a weekly series (used for averages and totals). */
export function sumWeekly(points: WeeklyUploadPoint[] | undefined): number {
  if (!Array.isArray(points)) return 0;
  return points.reduce((total, point) => total + (point.count || 0), 0);
}

/* ------------------------------------------------------------------ */
/* Engagement scoring, best-postings ranking and upload streaks        */
/* ------------------------------------------------------------------ */

/** Relative weight of each interaction in the best-postings score. */
export const ENGAGEMENT_WEIGHTS = {
  likes: 3,
  favorites: 2,
  comments: 1,
} as const;

export interface EngagementCounts {
  likes?: number | null;
  favorites?: number | null;
  comments?: number | null;
}

/** Non-negative integer count; missing/NaN/negative values count as 0. */
function toCount(value: number | null | undefined): number {
  const count = Number(value ?? 0);
  if (!Number.isFinite(count) || count < 0) return 0;
  return Math.round(count);
}

/**
 * Normalised engagement score of one upload:
 * `likes*3 + favorites*2 + comments*1`.
 *
 * Weights favour likes (the cheapest signal of interest) over favorites over
 * comments so a single ranking mixes all three interactions.
 */
export function engagementScore(counts: EngagementCounts): number {
  return (
    toCount(counts.likes) * ENGAGEMENT_WEIGHTS.likes +
    toCount(counts.favorites) * ENGAGEMENT_WEIGHTS.favorites +
    toCount(counts.comments) * ENGAGEMENT_WEIGHTS.comments
  );
}

export interface RankablePosting extends EngagementCounts {
  createdAt?: Date | string | null;
}

function toTime(value: Date | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

/**
 * Best-postings order: score desc, then likes desc, then newest first.
 * Exported so the API and the tests share one definition of the tie-break.
 */
export function comparePostings(a: RankablePosting, b: RankablePosting): number {
  const scoreDiff = engagementScore(b) - engagementScore(a);
  if (scoreDiff !== 0) return scoreDiff;
  const likesDiff = toCount(b.likes) - toCount(a.likes);
  if (likesDiff !== 0) return likesDiff;
  return toTime(b.createdAt) - toTime(a.createdAt);
}

/** Sorts postings by `comparePostings` and annotates each with its score. */
export function rankBestPostings<T extends RankablePosting>(
  postings: T[],
  limit = 6,
): Array<T & { score: number }> {
  if (!Array.isArray(postings) || limit <= 0) return [];
  return postings
    .map((posting) => ({ ...posting, score: engagementScore(posting) }))
    .sort(comparePostings)
    .slice(0, limit);
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** UTC day number (days since 1970-01-01) or null for invalid input. */
function toUtcDayNumber(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  return Math.floor(time / DAY_MS);
}

/**
 * Longest run of consecutive UTC calendar days covered by `dates`.
 *
 * One entry per upload day is enough (duplicates collapse); the input may be
 * unsorted. Used for the "longest streak" aggregate.
 */
export function longestUploadStreak(
  dates: Array<Date | string | null | undefined>,
): number {
  if (!Array.isArray(dates) || dates.length === 0) return 0;

  const days = [
    ...new Set(
      dates
        .map(toUtcDayNumber)
        .filter((day): day is number => day !== null),
    ),
  ].sort((a, b) => a - b);

  let best = 0;
  let run = 0;
  let previous: number | null = null;
  for (const day of days) {
    run = previous !== null && day === previous + 1 ? run + 1 : 1;
    if (run > best) best = run;
    previous = day;
  }
  return best;
}

/**
 * Applies the target user's public visibility settings to aggregate stats.
 *
 * Public scope is aggregate-only (comment contents and favorites never
 * cross the boundary). Hidden categories come back zeroed/empty — never
 * omitted — so the UI renders the same charts for everyone.
 */
export function applyPublicStatsVisibility(
  stats: AggregateStats,
  visibility: StatsVisibility,
): AggregateStats {
  const showUploads = toBool(visibility.showUploads, true);
  const showComments = toBool(visibility.showComments, true);
  const showLikes = toBool(visibility.showLikes, true);

  const zeroedSeries = (series: WeeklyUploadPoint[] | undefined) =>
    (series ?? []).map((point) => ({ week: point.week, count: 0 }));

  return {
    ...stats,
    totalUploads: showUploads ? stats.totalUploads : 0,
    totalLikesReceived: showLikes ? stats.totalLikesReceived : 0,
    totalComments: showComments ? stats.totalComments : 0,
    // Favorites stay private even in aggregate — zeroed for public scope.
    totalFavorites: 0,
    weeklyUploads: showUploads
      ? stats.weeklyUploads
      : zeroedSeries(stats.weeklyUploads),
    topTags: showUploads ? stats.topTags : [],
    postsThisWeek: showUploads ? (stats.postsThisWeek ?? 0) : 0,
    postsThisMonth: showUploads ? (stats.postsThisMonth ?? 0) : 0,
    avgPostsPerWeek: showUploads ? (stats.avgPostsPerWeek ?? 0) : 0,
    bestDay: showUploads ? (stats.bestDay ?? null) : null,
    mostActiveWeekday: showUploads ? (stats.mostActiveWeekday ?? null) : null,
    firstUpload: showUploads ? (stats.firstUpload ?? null) : null,
    lastUpload: showUploads ? (stats.lastUpload ?? null) : null,
    // The uploads themselves stay visible with showUploads; their like and
    // comment counts are only meaningful while those are visible. The score is
    // recomputed from what is actually exposed so hidden counters never leak
    // through the ranking metric.
    topPosts: showUploads
      ? (stats.topPosts ?? []).map((post) => {
          const likes = showLikes ? post.likes : 0;
          const comments = showComments ? post.comments : 0;
          return {
            ...post,
            likes,
            comments,
            score: engagementScore({
              likes,
              favorites: post.favorites,
              comments,
            }),
          };
        })
      : [],
    likesThisWeek: showLikes ? (stats.likesThisWeek ?? 0) : 0,
    weeklyLikes: showLikes
      ? (stats.weeklyLikes ?? [])
      : zeroedSeries(stats.weeklyLikes),
    commentsThisWeek: showComments ? (stats.commentsThisWeek ?? 0) : 0,
    weeklyComments: showComments
      ? (stats.weeklyComments ?? [])
      : zeroedSeries(stats.weeklyComments),
    // A rate built from hidden counters would silently understate engagement.
    engagementRate:
      showUploads && showLikes && showComments
        ? (stats.engagementRate ?? 0)
        : 0,
    avgInteractionsPerUpload:
      showUploads && showLikes && showComments
        ? (stats.avgInteractionsPerUpload ?? 0)
        : 0,
    longestStreak: showUploads ? (stats.longestStreak ?? 0) : 0,
    ratingBreakdown: showUploads ? (stats.ratingBreakdown ?? []) : [],
  };
}

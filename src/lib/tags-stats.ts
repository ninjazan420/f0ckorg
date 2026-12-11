/**
 * Shared tag-domain types, display metadata, pure helpers, and the aggregation
 * shapes used by the tag statistics API and the server-rendered /tags page.
 *
 * Everything in this module is intentionally side-effect free (no Mongo models,
 * no I/O), so it can run in the API route, in the server component, and in unit
 * tests (node environment, no DOM) alike.
 *
 * The `$`-prefixed object builders at the bottom are plain aggregation stage
 * objects. They live here so the API route and the /tags page compute the exact
 * same numbers with the exact same bucketing instead of drifting apart.
 */

export const TAG_TYPES = [
  "character",
  "copyright",
  "artist",
  "meta",
] as const;

export type TagType = (typeof TAG_TYPES)[number];

export interface TagTypeSlice {
  type: TagType | null;
  count: number;
}

export interface TopTagEntry {
  name: string;
  postsCount: number;
  type: TagType | null;
  /** Users following the tag (tag favorites). */
  followersCount?: number;
}

export interface TopContributorEntry {
  username: string;
  tagsCount: number;
}

export interface WeeklyTagEntry {
  name: string;
  postsCount: number;
}

export interface RecentTagEntry {
  name: string;
  type: TagType | null;
  postsCount?: number;
  createdAt?: string;
}

export interface ActivityPoint {
  /** Local calendar day in `YYYY-MM-DD` form. */
  date: string;
  count: number;
}

/**
 * How many public posts a tag actually carries. This replaces the old tag
 * "type" donut: since the general tag category was removed, every stored tag is
 * typeless, so a type breakdown drew a single grey slice.
 */
export const TAG_SIZE_BUCKETS = [
  { key: "unused", label: "0 posts", min: 0, max: 0, color: "#a1a1aa" },
  { key: "single", label: "1 post", min: 1, max: 1, color: "#fbbf24" },
  { key: "small", label: "2–5 posts", min: 2, max: 5, color: "#f97316" },
  { key: "medium", label: "6–20 posts", min: 6, max: 20, color: "#a855f7" },
  { key: "large", label: "21+ posts", min: 21, max: null, color: "#6366f1" },
] as const;

export interface TagSizeBucketEntry {
  key: string;
  label: string;
  /** Number of tags in this bucket. */
  count: number;
  /** Post→tag assignments held by the tags in this bucket. */
  posts: number;
}

/** Post→tag assignments held by the largest tags (a post with 5 tags counts 5×). */
export interface TagCoverage {
  top10: number;
  top50: number;
  top100: number;
}

/**
 * Directory snapshot rendered server-side at the top of /tags. Real numbers
 * only — the same aggregation shapes feed `/api/tags?stats=true`.
 */
export interface TagsOverviewData {
  totalTags: number;
  taggedPosts: number;
  totalPostTagAssignments: number;
  totalFollowers: number;
  avgAssignmentsPerTag: number;
  newTagsThisWeek: number;
  tagSizeBuckets: TagSizeBucketEntry[];
  topTagCoverage: TagCoverage;
}

/** A tag in the "recently added" strip. */
export interface TagsRecentTag {
  name: string;
  type: TagType | null;
  postsCount: number;
  createdAt?: string;
}

export interface TagsStats {
  totalTags: number;
  /** Distinct public posts that carry at least one tag. */
  taggedPosts: number;
  /**
   * Every post→tag assignment across the directory. A post with 5 tags counts
   * 5×, which is why this is never labelled "posts".
   */
  totalPostTagAssignments: number;
  totalFollowers: number;
  /** `totalPostTagAssignments / totalTags`. */
  avgAssignmentsPerTag: number;
  /** Number of distinct tags that received at least one post today. */
  tagsWithNewPostsToday: number;
  /** Public posts created today that carry at least one tag. */
  postsToday: number;
  /** Number of distinct tags that received at least one post in the last 7 days. */
  tagsWithNewPostsThisWeek: number;
  /** Public posts created in the last 7 days that carry at least one tag. */
  postsThisWeek: number;
  newTagsThisWeek: number;
  mostActiveTagToday: { name: string; count: number } | null;
  tagSizeBuckets: TagSizeBucketEntry[];
  topTagCoverage: TagCoverage;
  /** Largest tags by public post count (up to `LEADERBOARD_LIMIT`). */
  topTags: TopTagEntry[];
  topTagsThisWeek: WeeklyTagEntry[];
  /** Only real, still-existing users; empty when the directory has no creators. */
  topContributors: TopContributorEntry[];
  recentlyAddedTags: RecentTagEntry[];
  /** Posts per day for the last 7 local days (zero-filled, oldest first). */
  activity: ActivityPoint[];
  /**
   * @deprecated Legacy alias of `totalPostTagAssignments`, kept for existing
   * clients. It was never the post count; do not display it as one.
   */
  totalPosts?: number;
  /**
   * @deprecated Every live tag is typeless, so this only ever contained
   * `{ type: null, count }`. Kept so old payloads still normalise.
   */
  typeDistribution?: TagTypeSlice[];
}

export const TAG_TYPE_LABELS: Record<TagType, string> = {
  character: "Character",
  copyright: "Series",
  artist: "Artist",
  meta: "Meta",
};

/** Mid-tone fills that read well on both light and dark card backgrounds. */
export const TAG_TYPE_HEX: Record<TagType, string> = {
  character: "#ec4899",
  copyright: "#3b82f6",
  artist: "#a855f7",
  meta: "#f59e0b",
};

/** Tailwind badge classes (light + dark) shared by lists and charts. */
export const TAG_TYPE_BADGE_CLASSES: Record<TagType, string> = {
  character:
    "bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-500/15 dark:text-pink-200 dark:border-pink-400/30",
  copyright:
    "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-500/15 dark:text-blue-200 dark:border-blue-400/30",
  artist:
    "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-500/15 dark:text-purple-200 dark:border-purple-400/30",
  meta: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-600/40",
};

export const TAG_TRACK_HEX = "#d4d4d8";

/** How many tags the /tags leaderboard renders (and the API returns). */
export const LEADERBOARD_LIMIT = 120;

/** Fallback when a stored value is missing or outside the enum. */
export function normalizeTagType(value: unknown): TagType | null {
  return TAG_TYPES.includes(value as TagType) ? (value as TagType) : null;
}

/**
 * Badge classes for a tag type, or `null` when the tag has no type. Callers must
 * skip the badge entirely for `null` — interpolating `undefined` into a
 * className produced a literal "undefined" class on every typeless tag.
 */
export function tagTypeBadgeClass(value: unknown): string | null {
  const type = normalizeTagType(value);
  return type ? TAG_TYPE_BADGE_CLASSES[type] : null;
}

export function tagTypeLabel(value: unknown): string | null {
  const type = normalizeTagType(value);
  return type ? TAG_TYPE_LABELS[type] : null;
}

/** Coerce untrusted JSON to a non-negative integer (0 when unusable). */
export function toCount(value: unknown): number {
  if (typeof value !== "number") return 0;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** Coerce untrusted JSON to a non-negative decimal (0 when unusable). */
export function toDecimal(value: unknown): number {
  if (typeof value !== "number") return 0;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

/** Local calendar day key (`YYYY-MM-DD`). */
export function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Midnight at the start of the local day `offsetDays` days before `now`. */
export function startOfLocalDaysAgo(now: Date, offsetDays: number): Date {
  const day = new Date(now);
  day.setDate(day.getDate() - offsetDays);
  day.setHours(0, 0, 0, 0);
  return day;
}

export function startOfLocalDay(now: Date): Date {
  return startOfLocalDaysAgo(now, 0);
}

/** Start of the "last 7 days" window (7 days back, local midnight). */
export function startOfLocalWeek(now: Date, days = 7): Date {
  return startOfLocalDaysAgo(now, days);
}

/** `+02:00` style offset for Mongo's `$dateToString` timezone option. */
export function mongoTimezoneOffset(now: Date): string {
  const minutes = -now.getTimezoneOffset();
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Zero-filled buckets for the last `days` local days, oldest first. */
export function buildActivityDays(now: Date, days = 7): ActivityPoint[] {
  const points: ActivityPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    points.push({ date: dayKey(d), count: 0 });
  }
  return points;
}

/** Merge `{ _id: dayKey, count }` aggregation rows into the day buckets. */
export function mergeActivityCounts(
  days: ActivityPoint[],
  rows: ReadonlyArray<Record<string, unknown>>,
): ActivityPoint[] {
  const byDate = new Map<string, number>();
  for (const row of rows) {
    if (typeof row._id === "string") {
      byDate.set(row._id, toCount(row.count));
    }
  }
  return days.map((point) => ({
    date: point.date,
    count: byDate.get(point.date) ?? point.count,
  }));
}

export interface GradientSegment {
  color: string;
  /** Absolute share of the circle; values <= 0 are skipped. */
  fraction: number;
}

/**
 * CSS `conic-gradient` string for a donut chart. The first slice starts at
 * 12 o'clock (`from -90deg`). Fractions must sum to <= 1; any remainder is
 * painted as a neutral track so the ring never looks truncated.
 */
export function buildConicGradient(
  segments: GradientSegment[],
  trackColor: string = TAG_TRACK_HEX,
): string {
  const stops: string[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const fraction = segment.fraction;
    if (!Number.isFinite(fraction) || fraction <= 0) continue;
    const end = Math.min(1, cursor + fraction);
    if (end <= cursor) break;
    stops.push(`${segment.color} ${(cursor * 100).toFixed(2)}% ${(end * 100).toFixed(2)}%`);
    cursor = end;
    if (cursor >= 0.99999) break;
  }
  if (stops.length === 0) return "";
  if (cursor < 0.99999) {
    stops.push(`${trackColor} ${(cursor * 100).toFixed(2)}% 100%`);
  }
  return `conic-gradient(from -90deg, ${stops.join(", ")})`;
}

/** Fraction of `part` within `total`, 0 when the total is 0. */
export function fractionOf(part: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(part) || part <= 0) return 0;
  return Math.min(1, part / total);
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatPercent(part: number, total: number): string {
  const fraction = fractionOf(part, total);
  const pct = fraction * 100;
  // Show one decimal only for small, non-zero slices.
  const rounded = pct > 0 && pct < 10 ? Math.round(pct * 10) / 10 : Math.round(pct);
  return `${rounded}%`;
}

/**
 * Text alternative for the legacy donut, e.g.
 * "Tag type distribution: General 12 (34.5%), Series 9 (25.7%)".
 */
export function summarizeDistribution(slices: TagTypeSlice[]): string {
  const total = slices.reduce((sum, slice) => sum + slice.count, 0);
  const sorted = [...slices].sort((a, b) => b.count - a.count);
  const parts = sorted.map(
    (slice) =>
      `${(TAG_TYPE_LABELS as Record<string, string>)[slice.type ?? ""] ?? "Untagged"} ${formatCount(slice.count)} (${formatPercent(slice.count, total)})`,
  );
  return parts.length > 0
    ? `Tag type distribution: ${parts.join(", ")}`
    : "Tag type distribution: no data";
}

/** Text alternative for the tag-size donut. */
export function summarizeSizeBuckets(buckets: TagSizeBucketEntry[]): string {
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  if (total <= 0) return "Tag size distribution: no data";
  const parts = buckets
    .filter((bucket) => bucket.count > 0)
    .map(
      (bucket) =>
        `${bucket.label}: ${formatCount(bucket.count)} tags (${formatPercent(bucket.count, total)})`,
    );
  return `Tag size distribution: ${parts.join(", ")}`;
}

/** Short human label for a `YYYY-MM-DD` day key, e.g. "Oct 6". */
export function formatDayLabel(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/* ------------------------------------------------------------------------- *
 * Bucket + coverage maths
 * ------------------------------------------------------------------------- */

/**
 * Mongo `$switch` that maps a post count to one of the `TAG_SIZE_BUCKETS` keys.
 * Built from the bucket table so thresholds can never drift from the labels.
 */
export function sizeBucketKeyExpression(field = "$postsCount"): any {
  const branches = TAG_SIZE_BUCKETS.filter(
    (bucket) => bucket.min > 0 && bucket.max !== null,
  ).map((bucket) => ({
    case: { $lte: [field, bucket.max as number] },
    then: bucket.key,
  }));
  return {
    $switch: {
      branches: [{ case: { $lt: [field, 1] }, then: "unused" }, ...branches],
      default: "large",
    },
  };
}

/** `$group` stage that counts tags (and their posts) per size bucket. */
export function sizeBucketGroupStage(field = "$posts"): any {
  return {
    $group: {
      _id: sizeBucketKeyExpression(field),
      count: { $sum: 1 },
      posts: { $sum: field },
    },
  };
}

/**
 * Canonical, zero-filled bucket list. The `unused` bucket (tags without any
 * public post) is derived from `totalTags`, because those tags never appear in
 * a post-side aggregation.
 */
export function buildSizeBuckets(
  rows: ReadonlyArray<Record<string, unknown>>,
  totalTags = 0,
): TagSizeBucketEntry[] {
  const byKey = new Map<string, { count: number; posts: number }>();
  for (const row of rows) {
    if (typeof row._id === "string") {
      byKey.set(row._id, {
        count: toCount(row.count),
        posts: toCount(row.posts),
      });
    }
  }

  const buckets: TagSizeBucketEntry[] = TAG_SIZE_BUCKETS.map((bucket) => {
    const hit = byKey.get(bucket.key);
    return {
      key: bucket.key,
      label: bucket.label,
      count: hit?.count ?? 0,
      posts: hit?.posts ?? 0,
    };
  });

  const unused = buckets.find((bucket) => bucket.key === "unused");
  if (unused && totalTags > 0) {
    const used = buckets
      .filter((bucket) => bucket.key !== "unused")
      .reduce((sum, bucket) => sum + bucket.count, 0);
    unused.count = Math.max(0, totalTags - used);
    unused.posts = 0;
  }

  return buckets;
}

/** Assignments held by the largest tags, given post counts sorted descending. */
export function computeTagCoverage(sortedPostsCounts: number[]): TagCoverage {
  const sum = (n: number) =>
    sortedPostsCounts.slice(0, n).reduce((total, posts) => total + toCount(posts), 0);
  return { top10: sum(10), top50: sum(50), top100: sum(100) };
}

/* ------------------------------------------------------------------------- *
 * Shared aggregation shapes (plain objects, no models, no I/O)
 * ------------------------------------------------------------------------- */

/**
 * Only public posts (safe rating) that actually carry tags. Every number the
 * tag pages show is derived from this filter, so an anonymous visitor never
 * sees a count for content they cannot open.
 */
export const SAFE_TAGGED_POSTS_MATCH: Record<string, unknown> = {
  contentRating: "safe",
  tags: { $exists: true, $ne: [] },
};

/**
 * Post-side leaderboard stages: real per-tag post counts (not the denormalised
 * `Tag.postsCount`), joined to the tag documents for type + followers.
 * Collection name "tags" is Mongoose's pluralisation of the `Tag` model.
 */
export function tagLeaderboardStages(limit = LEADERBOARD_LIMIT): any[] {
  return [
    { $unwind: "$tags" },
    { $group: { _id: "$tags", postsCount: { $sum: 1 } } },
    { $sort: { postsCount: -1, _id: 1 } },
    { $limit: limit },
    {
      $lookup: {
        from: "tags",
        localField: "_id",
        foreignField: "name",
        as: "tagDoc",
      },
    },
    {
      $project: {
        _id: 0,
        name: "$_id",
        postsCount: 1,
        type: { $arrayElemAt: ["$tagDoc.type", 0] },
        followersCount: { $arrayElemAt: ["$tagDoc.followersCount", 0] },
      },
    },
  ];
}

/** `$facet` sub-pipelines shared by the API route and the /tags page. */
export function tagPostFacet(limit = LEADERBOARD_LIMIT): Record<string, any[]> {
  return {
    leaderboard: tagLeaderboardStages(limit),
    // `$facet` branches cannot share intermediate results, so the size buckets
    // run their own (cheap) unwind+group over the per-tag post counts.
    sizeBuckets: [
      { $unwind: "$tags" },
      { $group: { _id: "$tags", posts: { $sum: 1 } } },
      sizeBucketGroupStage("$posts"),
    ],
  };
}

/** `$group` for directory-wide tag totals (tag count, followers, new tags). */
export function tagTotalsGroupStage(startOfWeek: Date): any {
  return {
    $group: {
      _id: null,
      totalTags: { $sum: 1 },
      totalFollowers: { $sum: { $ifNull: ["$followersCount", 0] } },
      newTagsThisWeek: {
        $sum: { $cond: [{ $gte: ["$createdAt", startOfWeek] }, 1, 0] },
      },
    },
  };
}

/**
 * Top tag creators. Tags carried over from the migration have `creator: null`;
 * filtering on the BSON type drops them instead of ranking a fake "unknown"
 * user, and the `$lookup` is resolved in the same query (no N+1).
 * Collection name "users" is Mongoose's pluralisation of the `User` model.
 */
export function tagContributorStages(limit = 10): any[] {
  return [
    { $match: { creator: { $type: "objectId" } } },
    { $group: { _id: "$creator", tagsCount: { $sum: 1 } } },
    { $sort: { tagsCount: -1, _id: 1 } },
    { $limit: limit },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user",
      },
    },
    {
      $project: {
        _id: 0,
        username: { $arrayElemAt: ["$user.username", 0] },
        tagsCount: 1,
      },
    },
  ];
}

/** Shape leaderboard rows into validated entries (drops empty names / 0 posts). */
export function mapLeaderboardRows(
  rows: ReadonlyArray<Record<string, unknown>>,
): TopTagEntry[] {
  return rows
    .map((row) => ({
      name: typeof row.name === "string" ? row.name : "",
      postsCount: toCount(row.postsCount),
      type: normalizeTagType(row.type),
      followersCount: toCount(row.followersCount),
    }))
    .filter((tag) => tag.name.length > 0 && tag.postsCount > 0);
}

/* ------------------------------------------------------------------------- *
 * Payload normalisation (client side)
 * ------------------------------------------------------------------------- */

/**
 * Validate and shape the raw `stats` payload from `/api/tags?stats=true`.
 * Returns `null` when the payload is missing or not an object, so callers can
 * distinguish "no data" from "zeroed data".
 */
export function normalizeTagsStats(raw: unknown): TagsStats | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;

  const typeDistribution = Array.isArray(source.typeDistribution)
    ? source.typeDistribution
        .map((entry) => {
          const slice = entry as Record<string, unknown>;
          return {
            type: normalizeTagType(slice?.type),
            count: toCount(slice?.count),
          } satisfies TagTypeSlice;
        })
        .filter((slice) => slice.count > 0)
    : [];
  typeDistribution.sort((a, b) => b.count - a.count);

  const topTags = Array.isArray(source.topTags)
    ? source.topTags
        .map((entry) => {
          const tag = entry as Record<string, unknown>;
          return {
            name: typeof tag?.name === "string" ? tag.name : "",
            postsCount: toCount(tag?.postsCount),
            type: normalizeTagType(tag?.type),
            followersCount:
              typeof tag?.followersCount === "number"
                ? toCount(tag.followersCount)
                : undefined,
          } satisfies TopTagEntry;
        })
        .filter((tag) => tag.name.length > 0)
        // The client view only needs the top 10 (the full 120-tag leaderboard is
        // server-rendered on /tags); the API payload may carry more.
        .slice(0, 10)
    : [];

  const activity = Array.isArray(source.activity)
    ? source.activity
        .map((point) => {
          const entry = point as Record<string, unknown>;
          return {
            date: typeof entry?.date === "string" ? entry.date : "",
            count: toCount(entry?.count),
          } satisfies ActivityPoint;
        })
        .filter((point) => point.date.length > 0)
        .sort((a, b) => a.date.localeCompare(b.date))
    : [];

  const topTagsThisWeek = Array.isArray(source.topTagsThisWeek)
    ? source.topTagsThisWeek
        .map((entry) => {
          const t = entry as Record<string, unknown>;
          return {
            name: typeof t?.name === "string" ? t.name : "",
            postsCount: toCount(t?.postsCount),
          } satisfies WeeklyTagEntry;
        })
        .filter((t) => t.name.length > 0)
        .slice(0, 10)
    : [];

  const topContributors = Array.isArray(source.topContributors)
    ? source.topContributors
        .map((entry) => {
          const c = entry as Record<string, unknown>;
          const username = typeof c?.username === "string" ? c.username.trim() : "";
          return {
            username,
            tagsCount: toCount(c?.tagsCount),
          } satisfies TopContributorEntry;
        })
        .filter(
          (c) =>
            c.username.length > 0 &&
            c.username.toLowerCase() !== "unknown" &&
            c.tagsCount > 0,
        )
        .slice(0, 10)
    : [];

  const recentlyAddedTags = Array.isArray(source.recentlyAddedTags)
    ? source.recentlyAddedTags
        .map((entry) => {
          const t = entry as Record<string, unknown>;
          return {
            name: typeof t?.name === "string" ? t.name : "",
            type: normalizeTagType(t?.type),
            postsCount: toCount(t?.postsCount),
            createdAt: typeof t?.createdAt === "string" ? t.createdAt : undefined,
          } satisfies RecentTagEntry;
        })
        .filter((t) => t.name.length > 0)
        .slice(0, 12)
    : [];

  const rawMostActive = source.mostActiveTagToday as Record<string, unknown> | null;
  const mostActiveTagToday =
    rawMostActive && typeof rawMostActive === "object" && typeof rawMostActive.name === "string"
      ? { name: rawMostActive.name, count: toCount(rawMostActive.count) }
      : null;

  const rawBuckets = Array.isArray(source.tagSizeBuckets)
    ? source.tagSizeBuckets.map((entry) => {
        const bucket = entry as Record<string, unknown>;
        return {
          _id: bucket?.key,
          count: bucket?.count,
          posts: bucket?.posts,
        };
      })
    : [];
  const totalTags = toCount(source.totalTags);
  const tagSizeBuckets = buildSizeBuckets(rawBuckets, totalTags);

  // `totalPostTagAssignments` is the honest field; `totalPosts` is the legacy
  // alias older payloads still send (and that was never a post count).
  const totalPostTagAssignments = toCount(
    source.totalPostTagAssignments ?? source.totalPosts,
  );

  const rawCoverage = (source.topTagCoverage ?? {}) as Record<string, unknown>;

  return {
    totalTags,
    taggedPosts: toCount(source.taggedPosts),
    totalPostTagAssignments,
    totalPosts: totalPostTagAssignments,
    totalFollowers: toCount(source.totalFollowers),
    avgAssignmentsPerTag:
      typeof source.avgAssignmentsPerTag === "number" &&
      Number.isFinite(source.avgAssignmentsPerTag)
        ? toDecimal(source.avgAssignmentsPerTag)
        : totalTags > 0
          ? Math.round((totalPostTagAssignments / totalTags) * 100) / 100
          : 0,
    tagsWithNewPostsToday: toCount(source.tagsWithNewPostsToday),
    postsToday: toCount(source.postsToday),
    tagsWithNewPostsThisWeek: toCount(source.tagsWithNewPostsThisWeek),
    postsThisWeek: toCount(source.postsThisWeek),
    newTagsThisWeek: toCount(source.newTagsThisWeek),
    mostActiveTagToday,
    tagSizeBuckets,
    topTagCoverage: {
      top10: toCount(rawCoverage.top10),
      top50: toCount(rawCoverage.top50),
      top100: toCount(rawCoverage.top100),
    },
    typeDistribution,
    topTags,
    topTagsThisWeek,
    topContributors,
    recentlyAddedTags,
    activity,
  };
}

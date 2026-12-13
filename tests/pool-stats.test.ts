import { describe, it, expect } from "vitest";
import {
  collectMissingPostIds,
  countNewPoolItems,
  effectivePoolAddedAt,
  resolvePoolPostTimings,
  statsForPool,
  withPostAddedAt,
  withoutPostAddedAt,
} from "@/lib/pool-stats";
import { startOfLocalDay, startOfLocalWeek } from "@/lib/tags-stats";

// Fixed "now": Sunday 2026-12-13 15:30 local time. All test dates are built
// from local components, so the boundaries hold in any runner timezone.
const NOW = new Date(2026, 11, 13, 15, 30, 0, 0);
const START_OF_TODAY = startOfLocalDay(NOW);
const START_OF_WEEK = startOfLocalWeek(NOW);

const at = (date: Date, msOffset: number) => new Date(date.getTime() + msOffset);

describe("countNewPoolItems boundaries", () => {
  it("counts an item added exactly at today's local midnight as today + week", () => {
    expect(
      countNewPoolItems([{ postId: "a", addedAt: START_OF_TODAY }], NOW),
    ).toEqual({ newItemsToday: 1, newItemsThisWeek: 1 });
  });

  it("does not count 1ms before today's midnight as today, but still as this week", () => {
    expect(
      countNewPoolItems(
        [{ postId: "a", addedAt: at(START_OF_TODAY, -1) }],
        NOW,
      ),
    ).toEqual({ newItemsToday: 0, newItemsThisWeek: 1 });
  });

  it("counts an item added exactly at the week start as this week only", () => {
    expect(START_OF_WEEK.getTime()).toBeLessThan(START_OF_TODAY.getTime());
    expect(
      countNewPoolItems([{ postId: "a", addedAt: START_OF_WEEK }], NOW),
    ).toEqual({ newItemsToday: 0, newItemsThisWeek: 1 });
  });

  it("does not count 1ms before the week start at all", () => {
    expect(
      countNewPoolItems(
        [{ postId: "a", addedAt: at(START_OF_WEEK, -1) }],
        NOW,
      ),
    ).toEqual({ newItemsToday: 0, newItemsThisWeek: 0 });
  });

  it("buckets a mixed set across today / this week / older", () => {
    const timings = [
      { postId: "today", addedAt: at(START_OF_TODAY, 60_000) },
      { postId: "yesterday", addedAt: at(START_OF_TODAY, -60_000) },
      { postId: "week-edge", addedAt: START_OF_WEEK },
      { postId: "old", addedAt: at(START_OF_WEEK, -60_000) },
    ];
    expect(countNewPoolItems(timings, NOW)).toEqual({
      newItemsToday: 1,
      newItemsThisWeek: 3,
    });
  });

  it("accepts ISO string timestamps", () => {
    expect(
      countNewPoolItems(
        [{ postId: "a", addedAt: NOW.toISOString() }],
        NOW,
      ),
    ).toEqual({ newItemsToday: 1, newItemsThisWeek: 1 });
  });

  it("counts duplicate entries for the same post only once", () => {
    expect(
      countNewPoolItems(
        [
          { postId: "a", addedAt: NOW },
          { postId: "a", addedAt: NOW },
        ],
        NOW,
      ),
    ).toEqual({ newItemsToday: 1, newItemsThisWeek: 1 });
  });
});

describe("legacy fallback (no addedAt stamp)", () => {
  it("falls back to Post.createdAt when addedAt is missing", () => {
    expect(
      countNewPoolItems(
        [{ postId: "a", postCreatedAt: START_OF_TODAY }],
        NOW,
      ),
    ).toEqual({ newItemsToday: 1, newItemsThisWeek: 1 });
  });

  it("the addedAt stamp wins over Post.createdAt when both exist", () => {
    // stamped long ago, post itself created today -> not new for the pool
    expect(
      countNewPoolItems(
        [{ postId: "a", addedAt: at(START_OF_WEEK, -1), postCreatedAt: NOW }],
        NOW,
      ),
    ).toEqual({ newItemsToday: 0, newItemsThisWeek: 0 });
    // stamped today, post itself old -> new for the pool
    expect(
      countNewPoolItems(
        [{ postId: "a", addedAt: NOW, postCreatedAt: at(START_OF_WEEK, -1) }],
        NOW,
      ),
    ).toEqual({ newItemsToday: 1, newItemsThisWeek: 1 });
  });

  it("an invalid addedAt falls back to Post.createdAt", () => {
    expect(
      effectivePoolAddedAt({ postId: "a", addedAt: "not-a-date", postCreatedAt: NOW }),
    ).toEqual(NOW);
  });

  it("entries with neither timestamp do not count", () => {
    expect(countNewPoolItems([{ postId: "a" }], NOW)).toEqual({
      newItemsToday: 0,
      newItemsThisWeek: 0,
    });
    expect(
      countNewPoolItems([{ postId: "a", addedAt: "garbage" }], NOW),
    ).toEqual({ newItemsToday: 0, newItemsThisWeek: 0 });
  });
});

describe("statsForPool / resolvePoolPostTimings", () => {
  it("returns zero for empty and missing pools", () => {
    expect(statsForPool({ posts: [] }, undefined, NOW)).toEqual({
      newItemsToday: 0,
      newItemsThisWeek: 0,
    });
    expect(statsForPool({}, undefined, NOW)).toEqual({
      newItemsToday: 0,
      newItemsThisWeek: 0,
    });
    expect(statsForPool({ posts: null, postsWithMeta: null }, undefined, NOW)).toEqual({
      newItemsToday: 0,
      newItemsThisWeek: 0,
    });
  });

  it("counts stamped members and ignores meta orphans outside `posts`", () => {
    const pool = {
      posts: ["a", "b"],
      postsWithMeta: [
        { postId: "a", addedAt: NOW },
        { postId: "orphan", addedAt: NOW },
      ],
    };
    expect(statsForPool(pool, new Map([["b", START_OF_TODAY]]), NOW)).toEqual({
      newItemsToday: 2,
      newItemsThisWeek: 2,
    });
  });

  it("uses meta entries as membership only when `posts` is absent", () => {
    const pool = { postsWithMeta: [{ postId: "a", addedAt: NOW }] };
    expect(resolvePoolPostTimings(pool)).toHaveLength(1);
    expect(statsForPool(pool, undefined, NOW)).toEqual({
      newItemsToday: 1,
      newItemsThisWeek: 1,
    });
    // An explicitly empty `posts` array is an empty pool, meta or not.
    expect(statsForPool({ posts: [], postsWithMeta: pool.postsWithMeta }, undefined, NOW)).toEqual({
      newItemsToday: 0,
      newItemsThisWeek: 0,
    });
  });

  it("matches ObjectId-like post ids against string meta ids", () => {
    const objectIdLike = { toString: () => "507f1f77bcf86cd799439011" };
    const pool = {
      posts: [objectIdLike],
      postsWithMeta: [{ postId: "507f1f77bcf86cd799439011", addedAt: NOW }],
    };
    expect(statsForPool(pool, undefined, NOW)).toEqual({
      newItemsToday: 1,
      newItemsThisWeek: 1,
    });
  });

  it("deduplicates repeated ids in `posts`", () => {
    const pool = { posts: ["a", "a", "b"] };
    const created = new Map<string, Date>([["a", NOW], ["b", NOW]]);
    expect(statsForPool(pool, created, NOW)).toEqual({
      newItemsToday: 2,
      newItemsThisWeek: 2,
    });
  });
});

describe("collectMissingPostIds", () => {
  it("returns only unstamped membership ids, deduplicated across pools", () => {
    const pools = [
      {
        posts: ["a", "b"],
        postsWithMeta: [{ postId: "a", addedAt: NOW }],
      },
      { posts: ["b", "c"] },
      { posts: ["c"], postsWithMeta: [{ postId: "c", addedAt: "invalid" }] },
    ];
    expect(collectMissingPostIds(pools).sort()).toEqual(["b", "c"]);
  });

  it("returns nothing for fully stamped or empty pools", () => {
    expect(
      collectMissingPostIds([
        { posts: ["a"], postsWithMeta: [{ postId: "a", addedAt: NOW }] },
        { posts: [] },
        {},
      ]),
    ).toEqual([]);
  });
});

describe("postsWithMeta mutation helpers", () => {
  it("appends a stamp for a new post without mutating the input", () => {
    const meta = [{ postId: "a", addedAt: START_OF_TODAY }];
    const next = withPostAddedAt(meta, { postId: "b", addedAt: NOW });
    expect(next).toEqual([
      { postId: "a", addedAt: START_OF_TODAY },
      { postId: "b", addedAt: NOW },
    ]);
    expect(meta).toHaveLength(1);
  });

  it("replaces the stamp when the same post is stamped again", () => {
    const meta = [{ postId: "a", addedAt: START_OF_TODAY }];
    expect(withPostAddedAt(meta, { postId: "a", addedAt: NOW })).toEqual([
      { postId: "a", addedAt: NOW },
    ]);
  });

  it("works on missing meta and removes stamps on removal", () => {
    expect(withPostAddedAt(undefined, { postId: "a", addedAt: NOW })).toEqual([
      { postId: "a", addedAt: NOW },
    ]);
    const meta = [
      { postId: "a", addedAt: NOW },
      { postId: "b", addedAt: NOW },
    ];
    expect(withoutPostAddedAt(meta, "a")).toEqual([
      { postId: "b", addedAt: NOW },
    ]);
    expect(withoutPostAddedAt(undefined, "a")).toEqual([]);
  });
});

import { describe, it, expect } from "vitest";
import {
  buildActivityDays,
  buildConicGradient,
  dayKey,
  formatCount,
  formatDayLabel,
  formatPercent,
  fractionOf,
  mergeActivityCounts,
  normalizeTagsStats,
  normalizeTagType,
  summarizeDistribution,
  toCount,
  TAG_TYPE_HEX,
} from "@/lib/tags-stats";

describe("normalizeTagType", () => {
  it("keeps known types", () => {
    expect(normalizeTagType("character")).toBe("character");
    expect(normalizeTagType("meta")).toBe("meta");
  });

  it("falls back to null for unknown or missing values", () => {
    expect(normalizeTagType("nonsense")).toBeNull();
    expect(normalizeTagType(undefined)).toBeNull();
    expect(normalizeTagType(null)).toBeNull();
  });
});

describe("toCount", () => {
  it("accepts finite positive numbers", () => {
    expect(toCount(0)).toBe(0);
    expect(toCount(42)).toBe(42);
    expect(toCount(7.9)).toBe(7);
  });

  it("rejects negative, non-finite and non-numeric values", () => {
    expect(toCount(-5)).toBe(0);
    expect(toCount(Number.NaN)).toBe(0);
    expect(toCount(Number.POSITIVE_INFINITY)).toBe(0);
    expect(toCount("12")).toBe(0);
    expect(toCount(undefined)).toBe(0);
    expect(toCount(null)).toBe(0);
  });
});

describe("buildConicGradient", () => {
  it("starts at 12 o'clock and produces cumulative stops", () => {
    const gradient = buildConicGradient([
      { color: "#ec4899", fraction: 0.25 },
      { color: "#3b82f6", fraction: 0.5 },
      { color: "#71717a", fraction: 0.25 },
    ]);
    expect(gradient).toBe(
      "conic-gradient(from -90deg, #ec4899 0.00% 25.00%, #3b82f6 25.00% 75.00%, #71717a 75.00% 100.00%)",
    );
  });

  it("fills the remainder with a neutral track", () => {
    const gradient = buildConicGradient([{ color: "#ec4899", fraction: 0.4 }]);
    expect(gradient).toBe("conic-gradient(from -90deg, #ec4899 0.00% 40.00%, #d4d4d8 40.00% 100%)");
  });

  it("skips zero and negative slices", () => {
    const gradient = buildConicGradient([
      { color: "#ec4899", fraction: 0 },
      { color: "#3b82f6", fraction: -2 },
      { color: "#a855f7", fraction: 1 },
    ]);
    expect(gradient).toBe("conic-gradient(from -90deg, #a855f7 0.00% 100.00%)");
  });

  it("returns an empty string when nothing is drawable", () => {
    expect(buildConicGradient([])).toBe("");
    expect(buildConicGradient([{ color: "#ec4899", fraction: 0 }])).toBe("");
  });

  it("clamps at 100% even when fractions overflow", () => {
    const gradient = buildConicGradient([
      { color: "#ec4899", fraction: 0.8 },
      { color: "#3b82f6", fraction: 0.8 },
    ]);
    expect(gradient).toBe("conic-gradient(from -90deg, #ec4899 0.00% 80.00%, #3b82f6 80.00% 100.00%)");
  });
});

describe("fractionOf / formatPercent", () => {
  it("computes safe fractions", () => {
    expect(fractionOf(1, 4)).toBe(0.25);
    expect(fractionOf(5, 0)).toBe(0);
    expect(fractionOf(10, 4)).toBe(1);
  });

  it("formats percentages with one decimal only for small slices", () => {
    expect(formatPercent(1, 4)).toBe("25%");
    expect(formatPercent(1, 200)).toBe("0.5%");
    expect(formatPercent(0, 10)).toBe("0%");
  });
});

describe("activity helpers", () => {
  it("builds 7 zero-filled local day buckets, oldest first", () => {
    const now = new Date(2026, 9, 12, 15, 30); // Mon Oct 12 2026
    const days = buildActivityDays(now);
    expect(days).toHaveLength(7);
    expect(days[0].date).toBe("2026-10-06");
    expect(days[6].date).toBe("2026-10-12");
    expect(days.every((d) => d.count === 0)).toBe(true);
  });

  it("crosses month boundaries correctly", () => {
    const now = new Date(2026, 10, 2, 8, 0); // Mon Nov 2 2026
    const days = buildActivityDays(now);
    expect(days[0].date).toBe("2026-10-27");
    expect(days[6].date).toBe("2026-11-02");
  });

  it("dayKey pads month and day", () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("merges aggregation rows into the buckets and ignores unknown days", () => {
    const now = new Date(2026, 9, 12, 12, 0);
    const days = buildActivityDays(now);
    const merged = mergeActivityCounts(days, [
      { _id: "2026-10-12", count: 5 },
      { _id: "2026-10-10", count: 3 },
      { _id: "1999-01-01", count: 9 },
      { _id: 42, count: 9 },
    ]);
    expect(merged[6]).toEqual({ date: "2026-10-12", count: 5 });
    expect(merged[4]).toEqual({ date: "2026-10-10", count: 3 });
    expect(merged[0].count).toBe(0);
  });
});

describe("normalizeTagsStats", () => {
  it("returns null for unusable payloads", () => {
    expect(normalizeTagsStats(null)).toBeNull();
    expect(normalizeTagsStats("nope")).toBeNull();
    expect(normalizeTagsStats(undefined)).toBeNull();
  });

  it("defaults every field of a valid but sparse payload", () => {
    const stats = normalizeTagsStats({ totalTags: 3 });
    expect(stats).not.toBeNull();
    expect(stats!.totalTags).toBe(3);
    expect(stats!.totalPosts).toBe(0);
    expect(stats!.totalFollowers).toBe(0);
    expect(stats!.tagsWithNewPostsToday).toBe(0);
    expect(stats!.postsToday).toBe(0);
    expect(stats!.tagsWithNewPostsThisWeek).toBe(0);
    expect(stats!.postsThisWeek).toBe(0);
    expect(stats!.typeDistribution).toEqual([]);
    expect(stats!.topTags).toEqual([]);
    expect(stats!.activity).toEqual([]);
  });

  it("sanitizes hostile values", () => {
    const stats = normalizeTagsStats({
      totalTags: -4,
      totalPosts: "999",
      typeDistribution: [
        { type: "character", count: -3 },
        { type: "bogus", count: 2 },
        { type: "artist", count: 5.9 },
        "garbage",
      ],
      topTags: [
        { name: "", postsCount: 4 },
        { name: "cats", postsCount: -1 },
        { name: "dogs", postsCount: 12, type: "meta" },
      ],
      activity: [
        { date: "", count: 3 },
        { date: "2026-10-12", count: "bad" },
        { date: "2026-10-11", count: 2 },
      ],
    })!;
    expect(stats.totalTags).toBe(0);
    expect(stats.totalPosts).toBe(0);
    // zero counts stay for top tags (top-10 can legitimately include 0-post
    // tags when fewer than 10 tags exist), invalid types become null,
    // zero/negative distribution slices are dropped, sorted desc
    expect(stats.typeDistribution).toEqual([
      { type: "artist", count: 5 },
      { type: null, count: 2 },
    ]);
    expect(stats.topTags).toEqual([
      { name: "cats", postsCount: 0, type: null },
      { name: "dogs", postsCount: 12, type: "meta" },
    ]);
    expect(stats.activity).toEqual([
      { date: "2026-10-11", count: 2 },
      { date: "2026-10-12", count: 0 },
    ]);
  });

  it("caps topTags at 10 entries", () => {
    const raw = {
      topTags: Array.from({ length: 25 }, (_, i) => ({
        name: `tag-${i}`,
        postsCount: 25 - i,
      })),
    };
    const stats = normalizeTagsStats(raw)!;
    expect(stats.topTags).toHaveLength(10);
    expect(stats.topTags[0].name).toBe("tag-0");
  });
});

describe("summarizeDistribution", () => {
  it("builds a screen-reader friendly summary", () => {
    const summary = summarizeDistribution([
      { type: "meta", count: 12 },
      { type: "character", count: 28 },
    ]);
    expect(summary).toBe(
      "Tag type distribution: Character 28 (70%), Meta 12 (30%)",
    );
  });

  it("handles empty input", () => {
    expect(summarizeDistribution([])).toBe("Tag type distribution: no data");
  });
});

describe("formatting helpers", () => {
  it("formats counts with en-US grouping", () => {
    expect(formatCount(1234567)).toBe("1,234,567");
  });

  it("formats day labels", () => {
    expect(formatDayLabel("2026-10-06")).toBe("Oct 6");
    expect(formatDayLabel("not-a-date")).toBe("not-a-date");
  });

  it("exposes a hex color for every type", () => {
    expect(TAG_TYPE_HEX.meta).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

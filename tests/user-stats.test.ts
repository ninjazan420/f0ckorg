import { describe, it, expect } from "vitest";
import {
  applyPublicStatsVisibility,
  engagementScore,
  longestUploadStreak,
  rankBestPostings,
  resolveStatsScope,
  type AggregateStats,
} from "@/lib/user-stats";

function sampleStats(): AggregateStats {
  return {
    totalUploads: 42,
    totalLikesReceived: 1337,
    totalComments: 17,
    totalFavorites: 9,
    memberSince: new Date("2024-01-02T00:00:00.000Z"),
    weeklyUploads: [
      { week: "2026-10-05", count: 3 },
      { week: "2026-10-12", count: 0 },
    ],
    topTags: [
      { name: "cats", count: 5 },
      { name: "dogs", count: 2 },
    ],
  };
}

const VISIBLE = { showUploads: true, showComments: true, showLikes: true };

describe("resolveStatsScope", () => {
  it("returns own scope without a username param", () => {
    expect(resolveStatsScope("alice", null)).toBe("own");
    expect(resolveStatsScope("alice", undefined)).toBe("own");
    expect(resolveStatsScope("alice", "")).toBe("own");
  });

  it("returns own scope when the param is the session user (case-insensitive)", () => {
    expect(resolveStatsScope("alice", "alice")).toBe("own");
    expect(resolveStatsScope("alice", "alice")).toBe("own");
  });

  it("returns public scope for any other username", () => {
    expect(resolveStatsScope("alice", "bob")).toBe("public");
    expect(resolveStatsScope(undefined, "bob")).toBe("public");
    expect(resolveStatsScope(null, "bob")).toBe("public");
  });
});

describe("applyPublicStatsVisibility", () => {
  it("keeps aggregates when everything is visible", () => {
    const result = applyPublicStatsVisibility(sampleStats(), VISIBLE);
    expect(result.totalUploads).toBe(42);
    expect(result.totalLikesReceived).toBe(1337);
    expect(result.totalComments).toBe(17);
    expect(result.topTags).toHaveLength(2);
    expect(result.weeklyUploads).toEqual(sampleStats().weeklyUploads);
  });

  it("never exposes favorites in public scope", () => {
    const result = applyPublicStatsVisibility(sampleStats(), VISIBLE);
    expect(result.totalFavorites).toBe(0);
  });

  it("zeroes uploads and their derived series when uploads are hidden", () => {
    const result = applyPublicStatsVisibility(sampleStats(), {
      ...VISIBLE,
      showUploads: false,
    });
    expect(result.totalUploads).toBe(0);
    expect(result.topTags).toEqual([]);
    // Buckets stay (chart layout), counts are zeroed.
    expect(result.weeklyUploads).toEqual([
      { week: "2026-10-05", count: 0 },
      { week: "2026-10-12", count: 0 },
    ]);
  });

  it("zeroes likes received and comments when those are hidden", () => {
    const result = applyPublicStatsVisibility(sampleStats(), {
      ...VISIBLE,
      showLikes: false,
      showComments: false,
    });
    expect(result.totalLikesReceived).toBe(0);
    expect(result.totalComments).toBe(0);
    // Uploads remain untouched by unrelated gates.
    expect(result.totalUploads).toBe(42);
  });

  it("treats non-boolean visibility values (legacy docs) as visible", () => {
    const result = applyPublicStatsVisibility(sampleStats(), {
      showUploads: undefined as unknown as boolean,
      showComments: "yes" as unknown as boolean,
      showLikes: true,
    });
    expect(result.totalUploads).toBe(42);
    expect(result.totalComments).toBe(17);
  });

  it("does not mutate the input", () => {
    const input = sampleStats();
    applyPublicStatsVisibility(input, {
      ...VISIBLE,
      showUploads: false,
    });
    expect(input.totalUploads).toBe(42);
    expect(input.topTags).toHaveLength(2);
  });

  it("recomputes best-posting scores from visible counters only", () => {
    const result = applyPublicStatsVisibility(
      {
        ...sampleStats(),
        topPosts: [
          {
            id: "7",
            title: "Best",
            thumbnail: "/thumb.jpg",
            likes: 10,
            favorites: 4,
            comments: 2,
            score: 40,
          },
        ],
      },
      { ...VISIBLE, showLikes: false },
    );
    expect(result.topPosts?.[0]).toMatchObject({
      likes: 0,
      favorites: 4,
      comments: 2,
      score: 10, // 0*3 + 4*2 + 2*1
    });
  });

  it("zeroes the engagement aggregates when a counter is hidden", () => {
    const stats: AggregateStats = {
      ...sampleStats(),
      engagementRate: 250,
      avgInteractionsPerUpload: 2.5,
      longestStreak: 9,
      ratingBreakdown: [{ rating: "safe", count: 40 }],
    };
    const result = applyPublicStatsVisibility(stats, {
      ...VISIBLE,
      showComments: false,
    });
    expect(result.engagementRate).toBe(0);
    expect(result.avgInteractionsPerUpload).toBe(0);
    // Streak and rating mix only depend on uploads.
    expect(result.longestStreak).toBe(9);
    expect(result.ratingBreakdown).toEqual([{ rating: "safe", count: 40 }]);

    const hiddenUploads = applyPublicStatsVisibility(stats, {
      ...VISIBLE,
      showUploads: false,
    });
    expect(hiddenUploads.longestStreak).toBe(0);
    expect(hiddenUploads.ratingBreakdown).toEqual([]);
    expect(hiddenUploads.topPosts).toEqual([]);
  });
});

describe("engagementScore", () => {
  it("weights likes 3, favorites 2 and comments 1", () => {
    expect(
      engagementScore({ likes: 10, favorites: 4, comments: 7 }),
    ).toBe(30 + 8 + 7);
  });

  it("treats missing counters as zero", () => {
    expect(engagementScore({})).toBe(0);
    expect(engagementScore({ likes: null, favorites: undefined })).toBe(0);
    expect(engagementScore({ likes: 1 })).toBe(3);
  });

  it("ignores negative and non-finite values", () => {
    expect(
      engagementScore({
        likes: -5,
        favorites: Number.NaN,
        comments: Number.POSITIVE_INFINITY,
      }),
    ).toBe(0);
    expect(engagementScore({ likes: 2, comments: -3 })).toBe(6);
  });
});

describe("rankBestPostings", () => {
  const post = (
    title: string,
    likes: number,
    favorites: number,
    comments: number,
    createdAt: string,
  ) => ({ title, likes, favorites, comments, createdAt });

  it("orders by score, then likes, then newest", () => {
    const ranked = rankBestPostings([
      post("low", 1, 0, 0, "2026-01-01T00:00:00.000Z"), // score 3
      post("likes-tie", 2, 2, 0, "2026-01-01T00:00:00.000Z"), // score 10, likes 2
      post("commenter", 2, 0, 2, "2026-03-01T00:00:00.000Z"), // score 8
      post("fav-tie", 0, 5, 0, "2026-02-01T00:00:00.000Z"), // score 10, likes 0
    ]);
    expect(ranked.map((entry) => entry.title)).toEqual([
      "likes-tie",
      "fav-tie",
      "commenter",
      "low",
    ]);
  });

  it("prefers the newest posting when score and likes tie", () => {
    const ranked = rankBestPostings([
      post("older", 2, 0, 0, "2026-01-01T00:00:00.000Z"),
      post("newer", 2, 0, 0, "2026-05-01T00:00:00.000Z"),
    ]);
    expect(ranked[0].title).toBe("newer");
  });

  it("caps the list and annotates each entry with its score", () => {
    const ranked = rankBestPostings(
      Array.from({ length: 10 }, (_, index) =>
        post(`p${index}`, index, 0, 0, "2026-01-01T00:00:00.000Z"),
      ),
      6,
    );
    expect(ranked).toHaveLength(6);
    expect(ranked[0]).toMatchObject({ title: "p9", score: 27 });
  });

  it("returns an empty list for empty input or a non-positive limit", () => {
    expect(rankBestPostings([])).toEqual([]);
    expect(
      rankBestPostings([post("a", 1, 0, 0, "2026-01-01T00:00:00.000Z")], 0),
    ).toEqual([]);
  });
});

describe("longestUploadStreak", () => {
  it("returns 0 without dates", () => {
    expect(longestUploadStreak([])).toBe(0);
    expect(longestUploadStreak([null, undefined, "not-a-date"])).toBe(0);
  });

  it("counts a single upload day as a streak of 1", () => {
    expect(longestUploadStreak(["2026-05-01T12:00:00.000Z"])).toBe(1);
  });

  it("finds the longest run across unsorted input with duplicates", () => {
    expect(
      longestUploadStreak([
        "2026-05-04T08:00:00.000Z",
        "2026-05-01T08:00:00.000Z",
        "2026-05-02T23:59:00.000Z",
        "2026-05-02T01:00:00.000Z", // duplicate day
        "2026-05-03T08:00:00.000Z",
        "2026-05-10T08:00:00.000Z", // gap
      ]),
    ).toBe(4);
  });

  it("accepts Date objects and picks the longest of several runs", () => {
    expect(
      longestUploadStreak([
        new Date("2026-01-01T00:00:00.000Z"),
        new Date("2026-01-02T00:00:00.000Z"),
        new Date("2026-01-05T00:00:00.000Z"),
        new Date("2026-01-06T00:00:00.000Z"),
        new Date("2026-01-07T00:00:00.000Z"),
      ]),
    ).toBe(3);
  });
});

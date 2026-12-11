import { describe, it, expect } from "vitest";
import {
  countFollowIds,
  followCountExpression,
  followLeaderboardPipeline,
  followTotalsPipeline,
  normalizeFollowIds,
  publicFollowCount,
  resolveFollowPairState,
  summarizeFollowTotals,
  toPublicLeaderboard,
} from "@/lib/follow";

// ---------------------------------------------------------------------------
// Stored follow lists are the single source of truth (no denormalised
// counter). These helpers define what a "correct" live count is: unique ids,
// never the user's own id.
// ---------------------------------------------------------------------------

const SELF = "aaaaaaaaaaaaaaaaaaaaaaaa";
const FAN_A = "bbbbbbbbbbbbbbbbbbbbbbbb";
const FAN_B = "cccccccccccccccccccccccc";

describe("normalizeFollowIds", () => {
  it("keeps a clean list untouched (order preserved)", () => {
    expect(normalizeFollowIds([FAN_A, FAN_B], SELF)).toEqual([FAN_A, FAN_B]);
  });

  it("drops duplicates from legacy writes", () => {
    expect(normalizeFollowIds([FAN_A, FAN_A, FAN_B], SELF)).toEqual([
      FAN_A,
      FAN_B,
    ]);
  });

  it("drops self-follows", () => {
    expect(normalizeFollowIds([SELF, FAN_A], SELF)).toEqual([FAN_A]);
  });

  it("compares ids case-insensitively", () => {
    expect(normalizeFollowIds(["ABC", "abc"], "zzz")).toEqual(["ABC"]);
    expect(normalizeFollowIds(["ABC"], "abc")).toEqual([]);
  });

  it("drops empty entries and handles missing lists", () => {
    expect(normalizeFollowIds(["", FAN_A], SELF)).toEqual([FAN_A]);
    expect(normalizeFollowIds([], SELF)).toEqual([]);
  });

  it("does not mutate the input", () => {
    const input = [FAN_A, FAN_A];
    normalizeFollowIds(input, SELF);
    expect(input).toEqual([FAN_A, FAN_A]);
  });
});

describe("countFollowIds", () => {
  it("counts unique followers without self", () => {
    expect(countFollowIds([FAN_A, FAN_A, FAN_B, SELF], SELF)).toBe(2);
  });

  it("returns 0 for an empty list", () => {
    expect(countFollowIds([], SELF)).toBe(0);
  });
});

describe("followCountExpression", () => {
  it("targets the requested array field", () => {
    const expr = followCountExpression("following") as any;
    const serialized = JSON.stringify(expr);
    expect(serialized).toContain("$following");
    expect(serialized).not.toContain("$followers");
  });

  it("dedupes and excludes the document's own id", () => {
    const expr = followCountExpression("followers") as any;
    const serialized = JSON.stringify(expr);
    expect(serialized).toContain("$setUnion");
    expect(serialized).toContain("$setDifference");
    expect(serialized).toContain("$toString");
    expect(serialized).toContain("$_id");
    expect(expr.$size).toBeDefined();
  });
});

describe("resolveFollowPairState", () => {
  it("reports following when both halves agree", () => {
    expect(
      resolveFollowPairState({ targetHasActor: true, actorHasTarget: true }),
    ).toEqual({ following: true, needsRepair: false });
  });

  it("reports following + repair for a one-sided legacy entry", () => {
    expect(
      resolveFollowPairState({ targetHasActor: true, actorHasTarget: false }),
    ).toEqual({ following: true, needsRepair: true });
    expect(
      resolveFollowPairState({ targetHasActor: false, actorHasTarget: true }),
    ).toEqual({ following: true, needsRepair: true });
  });

  it("reports not following when neither half exists", () => {
    expect(
      resolveFollowPairState({ targetHasActor: false, actorHasTarget: false }),
    ).toEqual({ following: false, needsRepair: false });
  });
});

describe("publicFollowCount", () => {
  it("returns the count for public profiles", () => {
    expect(publicFollowCount(7, false)).toBe(7);
  });

  it("hides the count for private profiles", () => {
    expect(publicFollowCount(7, true)).toBeNull();
  });

  it("clamps invalid counts", () => {
    expect(publicFollowCount(-3, false)).toBe(0);
    expect(publicFollowCount(Number.NaN, false)).toBe(0);
    expect(publicFollowCount(2.9, false)).toBe(2);
  });
});

describe("summarizeFollowTotals", () => {
  it("computes the average with 2 decimals", () => {
    expect(summarizeFollowTotals({ users: 4, follows: 9 })).toEqual({
      users: 4,
      follows: 9,
      averageFollowers: 2.25,
    });
  });

  it("rounds to 2 decimals", () => {
    expect(summarizeFollowTotals({ users: 3, follows: 1 }).averageFollowers).toBe(
      0.33,
    );
  });

  it("never divides by zero", () => {
    expect(summarizeFollowTotals({ users: 0, follows: 0 })).toEqual({
      users: 0,
      follows: 0,
      averageFollowers: 0,
    });
  });

  it("clamps negative input", () => {
    expect(summarizeFollowTotals({ users: -1, follows: -5 })).toEqual({
      users: 0,
      follows: 0,
      averageFollowers: 0,
    });
  });
});

describe("toPublicLeaderboard", () => {
  it("maps rows and fills defaults", () => {
    expect(
      toPublicLeaderboard([
        { username: "alice", followersCount: 5 },
        {
          username: "admin",
          avatar: "https://cdn.example/a.png",
          role: "admin",
          followersCount: 3,
        },
      ]),
    ).toEqual([
      {
        username: "alice",
        avatar: null,
        followers: 5,
        role: "user",
        isPrivate: false,
      },
      {
        username: "admin",
        avatar: "https://cdn.example/a.png",
        followers: 3,
        role: "admin",
        isPrivate: false,
      },
    ]);
  });

  it("keeps the rank but hides the count of private profiles", () => {
    const [entry] = toPublicLeaderboard([
      { username: "ghost", followersCount: 99, isPrivate: true },
    ]);
    expect(entry).toMatchObject({
      username: "ghost",
      followers: null,
      isPrivate: true,
    });
  });
});

describe("leaderboard pipelines", () => {
  it("clamps the requested limit", () => {
    const pipeline = followLeaderboardPipeline(5000) as any[];
    const limitStage = pipeline.find((stage) => stage.$limit !== undefined);
    expect(limitStage.$limit).toBe(100);

    const defaultPipeline = followLeaderboardPipeline() as any[];
    expect(
      defaultPipeline.find((stage) => stage.$limit !== undefined).$limit,
    ).toBe(20);
  });

  it("only ranks users with at least one follower", () => {
    const pipeline = followLeaderboardPipeline() as any[];
    expect(
      pipeline.some(
        (stage) =>
          stage.$match !== undefined &&
          stage.$match.followersCount?.$gt === 0,
      ),
    ).toBe(true);
  });

  it("sums followers for the totals", () => {
    const pipeline = followTotalsPipeline() as any[];
    const group = pipeline.find((stage) => stage.$group !== undefined);
    expect(group.$group.follows).toEqual({ $sum: "$followersCount" });
    expect(group.$group.users).toEqual({ $sum: 1 });
  });
});

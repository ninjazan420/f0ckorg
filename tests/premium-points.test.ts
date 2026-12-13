import { describe, it, expect } from "vitest";
import {
  MAX_POINTS_PER_DAY,
  POINT_RULES,
  PREMIUM_POINT_ACTIONS,
  canEarnToday,
  commentPointKey,
  favoriteGivenPointKey,
  favoriteReceivedPointKey,
  isPremiumPointAction,
  likeGivenPointKey,
  likeReceivedPointKey,
  pointsForAction,
  redeemPointsForPremiumDays,
  remainingPointsToday,
  startOfUtcDay,
  uploadPointKey,
  utcDayKey,
} from "@/lib/premium-points";

/**
 * Pure premium-points rules (7.1 preparation). These tests pin the earning
 * table, the anti-farming caps, "dislikes always earn 0" and the lifetime
 * idempotency-key shapes. The DB half (`premium-points-server`) is not
 * exercised here on purpose.
 */
describe("POINT_RULES earning table", () => {
  it("pays the documented slow-fill values", () => {
    expect(POINT_RULES.comment.points).toBe(2);
    expect(POINT_RULES.upload.points).toBe(15);
    expect(POINT_RULES.like_given.points).toBe(1);
    expect(POINT_RULES.favorite_given.points).toBe(1);
    expect(POINT_RULES.like_received.points).toBe(1);
    expect(POINT_RULES.favorite_received.points).toBe(2);
  });

  it("covers exactly the earning actions, with labels for the FAQ/API", () => {
    expect(Object.keys(POINT_RULES).sort()).toEqual(
      [...PREMIUM_POINT_ACTIONS].sort(),
    );
    for (const rule of Object.values(POINT_RULES)) {
      expect(rule.label.length).toBeGreaterThan(0);
      expect(rule.description.length).toBeGreaterThan(0);
      expect(rule.points).toBeGreaterThan(0);
      expect(rule.dailyCapPoints).toBeGreaterThan(0);
    }
  });

  it("caps are whole multiples of the rule value (full-or-nothing awards)", () => {
    for (const rule of Object.values(POINT_RULES)) {
      expect(rule.dailyCapPoints % rule.points).toBe(0);
    }
    expect(POINT_RULES.comment.dailyCapPoints / POINT_RULES.comment.points).toBe(10);
    expect(POINT_RULES.upload.dailyCapPoints / POINT_RULES.upload.points).toBe(2);
    expect(POINT_RULES.like_received.dailyCapPoints).toBe(50);
    expect(POINT_RULES.favorite_received.dailyCapPoints).toBe(40);
  });

  it("the global daily cap actually binds below the sum of action caps", () => {
    const capSum = Object.values(POINT_RULES).reduce(
      (sum, rule) => sum + rule.dailyCapPoints,
      0,
    );
    expect(MAX_POINTS_PER_DAY).toBeLessThan(capSum);
    // ...but stays at or above every single action cap.
    for (const rule of Object.values(POINT_RULES)) {
      expect(MAX_POINTS_PER_DAY).toBeGreaterThanOrEqual(rule.dailyCapPoints);
    }
  });

  it("contains no dislike/downvote action at all", () => {
    for (const action of Object.keys(POINT_RULES)) {
      expect(action).not.toContain("dislike");
      expect(action).not.toContain("downvote");
    }
    expect(isPremiumPointAction("dislike_given")).toBe(false);
    expect(isPremiumPointAction("dislike_received")).toBe(false);
    expect(isPremiumPointAction("comment")).toBe(true);
  });
});

describe("pointsForAction", () => {
  it("returns the rule value for every earning action", () => {
    for (const action of PREMIUM_POINT_ACTIONS) {
      expect(pointsForAction(action)).toBe(POINT_RULES[action].points);
    }
  });

  it("returns 0 for dislikes, downvotes and unknown actions", () => {
    for (const action of [
      "dislike",
      "dislike_given",
      "dislike_received",
      "downvote",
      "vote_down",
      "remove_vote",
      "premium_redeem",
      "",
      "like",
      "favorite",
    ]) {
      expect(pointsForAction(action)).toBe(0);
    }
  });

  it("returns 0 for self-actions on every earning action", () => {
    for (const action of PREMIUM_POINT_ACTIONS) {
      expect(pointsForAction(action, { isSelfAction: true })).toBe(0);
    }
  });
});

describe("canEarnToday / remainingPointsToday", () => {
  it("allows a first award of every action", () => {
    for (const action of PREMIUM_POINT_ACTIONS) {
      expect(canEarnToday(action)).toBe(true);
      expect(remainingPointsToday(action)).toBe(POINT_RULES[action].points);
    }
  });

  it("blocks at the exact per-action daily-cap boundary (full-or-nothing)", () => {
    // upload: 15 pts, cap 30 → one fits after 15, none after 16 (partial).
    expect(
      canEarnToday("upload", { earnedForActionToday: 15, earnedTotalToday: 15 }),
    ).toBe(true);
    expect(
      canEarnToday("upload", { earnedForActionToday: 16, earnedTotalToday: 16 }),
    ).toBe(false);
    expect(
      canEarnToday("upload", { earnedForActionToday: 30, earnedTotalToday: 30 }),
    ).toBe(false);
    // comment: 2 pts, cap 20 → fits at 18, not at 19.
    expect(canEarnToday("comment", { earnedForActionToday: 18 })).toBe(true);
    expect(canEarnToday("comment", { earnedForActionToday: 19 })).toBe(false);
  });

  it("blocks at the global daily-cap boundary even below the action cap", () => {
    // like_received would still fit its own cap (50), but not the global one.
    expect(
      canEarnToday("like_received", {
        earnedForActionToday: 10,
        earnedTotalToday: MAX_POINTS_PER_DAY - 1,
      }),
    ).toBe(true);
    expect(
      canEarnToday("like_received", {
        earnedForActionToday: 10,
        earnedTotalToday: MAX_POINTS_PER_DAY,
      }),
    ).toBe(false);
    // A 15-point upload does not fit into 10 remaining global points.
    expect(
      canEarnToday("upload", {
        earnedForActionToday: 0,
        earnedTotalToday: MAX_POINTS_PER_DAY - 10,
      }),
    ).toBe(false);
  });

  it("never allows dislikes, unknown actions or self-actions", () => {
    expect(canEarnToday("dislike")).toBe(false);
    expect(canEarnToday("dislike_received")).toBe(false);
    expect(canEarnToday("nonsense")).toBe(false);
    expect(canEarnToday("like_given", { isSelfAction: true })).toBe(false);
    expect(canEarnToday("like_received", { isSelfAction: true })).toBe(false);
    expect(remainingPointsToday("dislike")).toBe(0);
    expect(remainingPointsToday("upload", { isSelfAction: true })).toBe(0);
  });

  it("remainingPointsToday is the smaller headroom and clamps at 0", () => {
    // Action cap nearly exhausted: headroom below the full award.
    expect(
      remainingPointsToday("upload", { earnedForActionToday: 20 }),
    ).toBe(10);
    // Global cap nearly exhausted.
    expect(
      remainingPointsToday("upload", {
        earnedForActionToday: 0,
        earnedTotalToday: MAX_POINTS_PER_DAY - 5,
      }),
    ).toBe(5);
    // Over-earned (should not happen, must clamp).
    expect(
      remainingPointsToday("comment", {
        earnedForActionToday: 999,
        earnedTotalToday: 999,
      }),
    ).toBe(0);
    // Garbage input counts as 0 earned.
    expect(
      remainingPointsToday("comment", {
        earnedForActionToday: Number.NaN,
        earnedTotalToday: -50,
      }),
    ).toBe(2);
  });
});

describe("idempotency keys (lifetime, entity-derived)", () => {
  it("builds the documented key shapes", () => {
    expect(commentPointKey("abc123")).toBe("comment:abc123");
    expect(uploadPointKey(42)).toBe("upload:42");
    expect(uploadPointKey("42")).toBe("upload:42");
    expect(likeGivenPointKey("post1", "user1")).toBe("like-given:post1:user1");
    expect(likeReceivedPointKey("post1", "user1", "author1")).toBe(
      "like-received:post1:user1:author1",
    );
    expect(favoriteGivenPointKey("post1", "user1")).toBe(
      "favorite-given:post1:user1",
    );
    expect(favoriteReceivedPointKey("post1", "user1", "author1")).toBe(
      "favorite-received:post1:user1:author1",
    );
  });

  it("is deterministic: the same mutation retry rebuilds the same key", () => {
    expect(likeGivenPointKey("post1", "user1")).toBe(
      likeGivenPointKey("post1", "user1"),
    );
    expect(commentPointKey("c1")).toBe(commentPointKey("c1"));
  });

  it("differs per entity, actor and recipient", () => {
    expect(likeGivenPointKey("post1", "user1")).not.toBe(
      likeGivenPointKey("post2", "user1"),
    );
    expect(likeGivenPointKey("post1", "user1")).not.toBe(
      likeGivenPointKey("post1", "user2"),
    );
    expect(likeReceivedPointKey("post1", "user1", "author1")).not.toBe(
      likeGivenPointKey("post1", "user1"),
    );
    expect(favoriteReceivedPointKey("post1", "user1", "author1")).not.toBe(
      likeReceivedPointKey("post1", "user1", "author1"),
    );
    expect(commentPointKey("x")).not.toBe(uploadPointKey("x"));
  });

  it("is lifetime-scoped, not day-scoped (no unlike/re-like farming)", () => {
    // A `:day` suffix would pay again after an unlike + next-day re-like.
    for (const key of [
      likeGivenPointKey("post1", "user1"),
      likeReceivedPointKey("post1", "user1", "author1"),
      favoriteGivenPointKey("post1", "user1"),
      favoriteReceivedPointKey("post1", "user1", "author1"),
    ]) {
      expect(key).not.toContain(utcDayKey());
      expect(key.split(":")).toHaveLength(key.startsWith("like-received") || key.startsWith("favorite-received") ? 4 : 3);
    }
  });
});

describe("UTC day helpers", () => {
  it("startOfUtcDay zeroes the UTC time-of-day", () => {
    const start = startOfUtcDay(new Date("2026-07-01T23:59:59.999Z"));
    expect(start.toISOString()).toBe("2026-07-01T00:00:00.000Z");
  });

  it("utcDayKey is the YYYY-MM-DD of the UTC day", () => {
    expect(utcDayKey(new Date("2026-07-01T00:00:00.000Z"))).toBe("2026-07-01");
    expect(utcDayKey(new Date("2026-07-01T23:59:59.000Z"))).toBe("2026-07-01");
    // Late-evening local times still belong to the same UTC day end.
    expect(utcDayKey(Date.UTC(2026, 0, 5, 12, 0, 0))).toBe("2026-01-05");
  });
});

describe("redeemPointsForPremiumDays (pure quote, books nothing)", () => {
  it("quotes cost, remainder and affordability", () => {
    const quote = redeemPointsForPremiumDays(250, 2, 100);
    expect(quote).toEqual({
      days: 2,
      costPerDay: 100,
      totalCost: 200,
      balance: 250,
      remainingBalance: 50,
      affordable: true,
    });
  });

  it("reports unaffordable quotes instead of throwing", () => {
    const quote = redeemPointsForPremiumDays(50, 1, 100);
    expect(quote?.affordable).toBe(false);
    expect(quote?.remainingBalance).toBe(-50);
  });

  it("rejects invalid input with null", () => {
    expect(redeemPointsForPremiumDays(100, 0, 100)).toBeNull();
    expect(redeemPointsForPremiumDays(100, -1, 100)).toBeNull();
    expect(redeemPointsForPremiumDays(100, 1.5, 100)).toBeNull();
    expect(redeemPointsForPremiumDays(100, 1, 0)).toBeNull();
    expect(redeemPointsForPremiumDays(100, 1, -10)).toBeNull();
    expect(redeemPointsForPremiumDays(-5, 1, 100)).toBeNull();
    expect(redeemPointsForPremiumDays(Number.NaN, 1, 100)).toBeNull();
  });
});

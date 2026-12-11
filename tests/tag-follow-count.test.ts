import { describe, it, expect } from "vitest";
import {
  clampTagFollowersCount,
  nextTagFollowersCount,
  shouldDecrementTagFollowers,
  shouldIncrementTagFollowers,
} from "@/lib/tag-follow";

describe("tag follower count helpers", () => {
  it("increments on a new follow", () => {
    expect(shouldIncrementTagFollowers(false)).toBe(true);
    expect(nextTagFollowersCount(0, true)).toBe(1);
    expect(nextTagFollowersCount(41, true)).toBe(42);
  });

  it("never increments on a duplicate follow (idempotent)", () => {
    expect(shouldIncrementTagFollowers(true)).toBe(false);
  });

  it("decrements only when the pull actually removed the favorite", () => {
    expect(shouldDecrementTagFollowers(1)).toBe(true);
    expect(shouldDecrementTagFollowers(0)).toBe(false);
    expect(nextTagFollowersCount(42, false)).toBe(41);
  });

  it("never drops below zero (legacy docs predate the counter)", () => {
    expect(nextTagFollowersCount(0, false)).toBe(0);
    expect(clampTagFollowersCount(-5)).toBe(0);
    expect(clampTagFollowersCount(undefined)).toBe(0);
    expect(clampTagFollowersCount(null)).toBe(0);
    expect(clampTagFollowersCount("7")).toBe(7);
    expect(clampTagFollowersCount(3.9)).toBe(3);
  });
});

import { describe, expect, it } from "vitest";
import {
  ALL_CONTENT_RATINGS,
  DEFAULT_CONTENT_FILTER,
  isRatingBlurred,
  isRatingVisible,
  normalizeRatings,
  toggleRating,
} from "@/lib/content-filter";

describe("content filter", () => {
  it("normalizes junk, duplicates and keeps canonical order", () => {
    expect(normalizeRatings(["unsafe", "safe", "safe", "nsfw", null, 3])).toEqual([
      "safe",
      "unsafe",
    ]);
    expect(normalizeRatings("sketchy")).toEqual(["sketchy"]);
    expect(normalizeRatings([])).toEqual([]);
    expect(normalizeRatings(undefined)).toEqual([]);
  });

  it("treats unknown ratings as safe", () => {
    expect(isRatingVisible(undefined, DEFAULT_CONTENT_FILTER)).toBe(true);
    // Unknown / legacy values fall back to "safe", so they follow the safe toggle.
    expect(isRatingVisible("nsfw", ["safe"])).toBe(true);
    expect(isRatingVisible("nsfw", ["unsafe"])).toBe(false);
    expect(isRatingVisible("unsafe", ["unsafe"])).toBe(true);
    expect(isRatingVisible("unsafe", DEFAULT_CONTENT_FILTER)).toBe(false);
  });

  it("blurs exactly what is not selected", () => {
    expect(isRatingBlurred("safe", DEFAULT_CONTENT_FILTER)).toBe(false);
    expect(isRatingBlurred("sketchy", DEFAULT_CONTENT_FILTER)).toBe(false);
    expect(isRatingBlurred("unsafe", DEFAULT_CONTENT_FILTER)).toBe(true);
    expect(isRatingBlurred("unsafe", ALL_CONTENT_RATINGS)).toBe(false);
  });

  it("toggles one rating but never ends up with an empty selection", () => {
    expect(toggleRating(["safe"], "unsafe")).toEqual(["safe", "unsafe"]);
    expect(toggleRating(["safe", "unsafe"], "unsafe")).toEqual(["safe"]);
    // Removing the last entry keeps it - an empty filter would hide everything.
    expect(toggleRating(["safe"], "safe")).toEqual(["safe"]);
  });

  it("keeps the default as the anonymous policy", () => {
    expect(DEFAULT_CONTENT_FILTER).toEqual(["safe", "sketchy"]);
  });
});

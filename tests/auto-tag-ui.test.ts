import { describe, expect, it } from "vitest";
import {
  AUTO_TAG_MAX_CHIPS,
  autoTagErrorDisposition,
  autoTagErrorMessage,
  canOfferAutoTag,
  mergeTagSuggestions,
  normalizeSuggestedTagLabel,
} from "@/lib/auto-tag-ui";

/**
 * The premium "Suggest tags" UI rules: who sees the button, which chips are
 * shown (never auto-saved) and what a failed call does to the button.
 */

describe("normalizeSuggestedTagLabel", () => {
  it("normalises the way tags are stored", () => {
    expect(normalizeSuggestedTagLabel("  Big Cats ")).toBe("big_cats");
    expect(normalizeSuggestedTagLabel("Neon")).toBe("neon");
  });

  it("rejects unusable labels", () => {
    expect(normalizeSuggestedTagLabel("")).toBeNull();
    expect(normalizeSuggestedTagLabel("   ")).toBeNull();
    expect(normalizeSuggestedTagLabel("x".repeat(51))).toBeNull();
    expect(normalizeSuggestedTagLabel(7)).toBeNull();
  });
});

describe("mergeTagSuggestions", () => {
  it("keeps the sidecar order (relevance)", () => {
    expect(
      mergeTagSuggestions([], ["neon", "city", "night"]),
    ).toEqual(["neon", "city", "night"]);
  });

  it("excludes tags the post already has", () => {
    expect(mergeTagSuggestions(["neon"], ["neon", "city"])).toEqual(["city"]);
  });

  it("compares case-insensitively after normalisation", () => {
    expect(mergeTagSuggestions(["Big_Cats"], ["big cats", "art"])).toEqual(["art"]);
  });

  it("de-duplicates within the suggestion list", () => {
    expect(mergeTagSuggestions([], ["neon", "NEON", "neon"])).toEqual(["neon"]);
  });

  it("accepts { label } / { tag } / { name } objects", () => {
    expect(
      mergeTagSuggestions([], [
        { label: "neon", score: 0.9 },
        { tag: "city" },
        { name: "night" },
      ]),
    ).toEqual(["neon", "city", "night"]);
  });

  it("caps at eight chips by default", () => {
    const many = Array.from({ length: 20 }, (_, i) => `tag${i}`);
    const merged = mergeTagSuggestions([], many);
    expect(merged).toHaveLength(AUTO_TAG_MAX_CHIPS);
    expect(AUTO_TAG_MAX_CHIPS).toBe(8);
  });

  it("honours a custom limit and survives junk input", () => {
    expect(mergeTagSuggestions([], ["a", "b", "c"], 2)).toEqual(["a", "b"]);
    expect(mergeTagSuggestions([], null)).toEqual([]);
    expect(mergeTagSuggestions([], [null, 3, {}, "ok"])).toEqual(["ok"]);
  });

  it("does not mutate the current tag list", () => {
    const current = ["neon"];
    mergeTagSuggestions(current, ["city"]);
    expect(current).toEqual(["neon"]);
  });
});

describe("canOfferAutoTag", () => {
  it("is hidden for anonymous visitors", () => {
    expect(canOfferAutoTag({ authenticated: false, isUploader: true })).toBe(false);
    expect(canOfferAutoTag({})).toBe(false);
  });

  it("is shown for staff and premium", () => {
    expect(canOfferAutoTag({ authenticated: true, role: "admin" })).toBe(true);
    expect(canOfferAutoTag({ authenticated: true, role: "moderator" })).toBe(true);
    expect(canOfferAutoTag({ authenticated: true, role: "premium" })).toBe(true);
    expect(canOfferAutoTag({ authenticated: true, role: "user", premium: true })).toBe(
      true,
    );
  });

  it("is shown for the post's uploader even without premium", () => {
    expect(canOfferAutoTag({ authenticated: true, role: "user", isUploader: true })).toBe(
      true,
    );
  });

  it("is hidden for a signed-in free user on someone else's post", () => {
    expect(canOfferAutoTag({ authenticated: true, role: "user" })).toBe(false);
    expect(canOfferAutoTag({ authenticated: true, role: "member" })).toBe(false);
  });
});

describe("autoTagErrorDisposition", () => {
  it("hides the button on 401/403", () => {
    expect(autoTagErrorDisposition(401)).toBe("hide");
    expect(autoTagErrorDisposition(403)).toBe("hide");
  });

  it("disables the button when the sidecar is missing or failing", () => {
    expect(autoTagErrorDisposition(503)).toBe("disable");
    expect(autoTagErrorDisposition(502)).toBe("disable");
  });

  it("only toasts for rate limits and bad requests", () => {
    expect(autoTagErrorDisposition(429)).toBe("toast");
    expect(autoTagErrorDisposition(400)).toBe("toast");
    expect(autoTagErrorDisposition(404)).toBe("toast");
    expect(autoTagErrorDisposition(500)).toBe("toast");
  });
});

describe("autoTagErrorMessage", () => {
  it("explains rate limits and outages", () => {
    expect(autoTagErrorMessage(429)).toMatch(/again/i);
    expect(autoTagErrorMessage(503)).toMatch(/not available/i);
    expect(autoTagErrorMessage(502)).toMatch(/unavailable/i);
  });

  it("always returns a usable message", () => {
    for (const status of [400, 401, 403, 404, 418, 500, 502, 503, 429]) {
      expect(autoTagErrorMessage(status).length).toBeGreaterThan(5);
    }
  });
});

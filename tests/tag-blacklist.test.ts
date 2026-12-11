import { describe, it, expect } from "vitest";
import {
  MAX_HIDDEN_TAGS,
  MAX_HIDDEN_TAG_LENGTH,
  filterHidden,
  isHidden,
  normalizeBlacklist,
  parseStored,
} from "@/lib/tag-blacklist";

describe("normalizeBlacklist", () => {
  it("trims, lowercases and preserves order", () => {
    expect(normalizeBlacklist(["  Batman ", "HERO", "kiffen"])).toEqual([
      "batman",
      "hero",
      "kiffen",
    ]);
  });

  it("deduplicates case- and space-insensitively", () => {
    expect(normalizeBlacklist(["art", "ART", " Art ", "art"])).toEqual(["art"]);
  });

  it("drops empty and unsupported entries", () => {
    expect(
      normalizeBlacklist(["", "   ", null, undefined, 42, {}, "ok"]),
    ).toEqual(["ok"]);
  });

  it("accepts { name } tag objects", () => {
    expect(
      normalizeBlacklist([{ name: "Batman" }, { name: 7 }, { nope: true }]),
    ).toEqual(["batman"]);
  });

  it(`caps the list at ${MAX_HIDDEN_TAGS} entries`, () => {
    const many = Array.from(
      { length: MAX_HIDDEN_TAGS + 50 },
      (_, i) => `tag_${i}`,
    );
    const out = normalizeBlacklist(many);
    expect(out).toHaveLength(MAX_HIDDEN_TAGS);
    expect(out[MAX_HIDDEN_TAGS - 1]).toBe(`tag_${MAX_HIDDEN_TAGS - 1}`);
  });

  it(`drops entries longer than ${MAX_HIDDEN_TAG_LENGTH} characters`, () => {
    const ok = "a".repeat(MAX_HIDDEN_TAG_LENGTH);
    const tooLong = "b".repeat(MAX_HIDDEN_TAG_LENGTH + 1);
    expect(normalizeBlacklist([ok, tooLong])).toEqual([ok]);
  });

  it("handles non-array input", () => {
    expect(normalizeBlacklist(null)).toEqual([]);
    expect(normalizeBlacklist(undefined)).toEqual([]);
    expect(normalizeBlacklist("Solo")).toEqual(["solo"]);
  });
});

describe("parseStored", () => {
  it("parses the JSON array that is written to localStorage", () => {
    expect(parseStored('["Batman","hero","batman"]')).toEqual([
      "batman",
      "hero",
    ]);
  });

  it("returns [] for empty, null and broken values", () => {
    expect(parseStored(null)).toEqual([]);
    expect(parseStored("")).toEqual([]);
    expect(parseStored("{not json")).toEqual([]);
    expect(parseStored('["unterminated')).toEqual([]);
  });

  it("tolerates a plain comma-separated legacy value", () => {
    expect(parseStored("Batman, hero ,,kiffen")).toEqual([
      "batman",
      "hero",
      "kiffen",
    ]);
  });

  it("tolerates a JSON string", () => {
    expect(parseStored('"Batman"')).toEqual(["batman"]);
  });
});

describe("isHidden", () => {
  const blacklist = ["batman", "hero"];

  it("matches case-insensitively", () => {
    expect(isHidden(["BATMAN"], blacklist)).toBe(true);
    expect(isHidden([{ name: "HeRo" }], blacklist)).toBe(true);
  });

  it("is exact - no substring matching", () => {
    expect(isHidden(["bat"], blacklist)).toBe(false);
    expect(isHidden(["batman_returns"], blacklist)).toBe(false);
    expect(isHidden(["man"], blacklist)).toBe(false);
    expect(isHidden(["heroic"], blacklist)).toBe(false);
  });

  it("handles string tags, { name } objects and mixed arrays", () => {
    expect(isHidden("batman", blacklist)).toBe(true);
    expect(isHidden({ name: "batman" }, blacklist)).toBe(true);
    expect(isHidden(["safe", { name: "hero" }], blacklist)).toBe(true);
    expect(isHidden({ name: 42 }, blacklist)).toBe(false);
    expect(isHidden(undefined, blacklist)).toBe(false);
  });

  it("is false for an empty blacklist", () => {
    expect(isHidden(["batman"], [])).toBe(false);
    expect(isHidden(["batman"], null)).toBe(false);
  });
});

describe("filterHidden", () => {
  const items: Array<{ id: number; tags?: unknown }> = [
    { id: 1, tags: ["safe"] },
    { id: 2, tags: [{ name: "Batman" }] },
    { id: 3, tags: [] },
    { id: 4 },
  ];

  it("drops items carrying a blacklisted tag", () => {
    expect(
      filterHidden(items, (item) => item.tags, ["batman"]).map((i) => i.id),
    ).toEqual([1, 3, 4]);
  });

  it("returns the same array reference for an empty blacklist", () => {
    expect(filterHidden(items, (item) => item.tags, [])).toBe(items);
  });

  it("keeps everything when no tag matches", () => {
    expect(filterHidden(items, (item) => item.tags, ["kiffen"])).toHaveLength(
      4,
    );
  });
});

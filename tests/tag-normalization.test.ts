import { describe, it, expect } from "vitest";
import {
  TAG_MAX_COUNT,
  TAG_MAX_LENGTH,
  TAG_MIN_COUNT,
  TAG_MIN_LENGTH,
  TAG_PATTERN,
  isNoiseTag,
  normalizeTag,
  normalizeTagList,
  splitTagInput,
  tagRejectMessage,
  unionTags,
  validateNewTag,
  validateTagStructure,
} from "@/lib/tags";

describe("tag normalization (single pipeline for client + server)", () => {
  it("trims, lowercases and converts whitespace runs to a single underscore", () => {
    expect(normalizeTag("  Bat Man  ")).toBe("bat_man");
    expect(normalizeTag("Bat\t\tMan")).toBe("bat_man");
    expect(normalizeTag("KIFFEN")).toBe("kiffen");
    expect(normalizeTag("hero")).toBe("hero");
  });

  it("keeps umlauts, digits, _ and -", () => {
    expect(normalizeTag("Böse Onkelz-99_x")).toBe("böse_onkelz-99_x");
    expect(TAG_PATTERN.test("böse_onkelz-99_x")).toBe(true);
  });

  it("does not truncate — overlong input stays overlong for rejection", () => {
    const long = "a".repeat(TAG_MAX_LENGTH + 5);
    expect(normalizeTag(long).length).toBe(TAG_MAX_LENGTH + 5);
  });
});

describe("tag structural validation", () => {
  it("accepts the reported live tags", () => {
    for (const t of ["batman", "hero", "kiffen", "gotham"]) {
      expect(validateTagStructure(t)).toEqual({ ok: true, tag: t });
    }
  });

  it("rejects too-short tags with a reason (no silent drop)", () => {
    const r = validateTagStructure("ab");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("too_short");
  });

  it("rejects too-long tags with a reason instead of truncating", () => {
    const r = validateTagStructure("a".repeat(TAG_MAX_LENGTH + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("too_long");
  });

  it("rejects invalid charset with a reason", () => {
    for (const t of ["k!ffen", "a/b", "x@y", "tag!"]) {
      const r = validateTagStructure(t);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("invalid_chars");
    }
  });

  it("every reject reason has a user-facing message", () => {
    for (const reason of [
      "too_short",
      "too_long",
      "invalid_chars",
      "noise",
      "empty",
    ] as const) {
      const msg = tagRejectMessage("k!ffen", reason);
      expect(msg.length).toBeGreaterThan(0);
      expect(msg).toContain("k!ffen");
    }
  });
});

describe("noise guard (client-side, visible errors only)", () => {
  it("keeps ordinary short words — no blanket 3-letter reject", () => {
    for (const t of ["cat", "dog", "art", "car", "hero"]) {
      expect(validateNewTag(t).ok).toBe(true);
    }
  });

  it("flags pure noise", () => {
    expect(isNoiseTag("123")).toBe(true);
    expect(isNoiseTag("aaa")).toBe(true);
    expect(isNoiseTag("test")).toBe(true);
    expect(isNoiseTag("qwe")).toBe(true);
  });

  it("does not flag legit tags as noise", () => {
    for (const t of ["batman", "hero", "kiffen", "gotham", "lolita"]) {
      expect(isNoiseTag(t)).toBe(false);
    }
  });
});

describe("normalizeTagList (server + lib entry)", () => {
  it("dedupes case/space-insensitively and preserves order", () => {
    const { tags, rejected } = normalizeTagList([
      "Batman",
      "batman",
      "bat man",
      "hero",
      "kiffen",
    ]);
    expect(tags).toEqual(["batman", "bat_man", "hero", "kiffen"]);
    expect(rejected).toEqual([]);
  });

  it("reports invalid entries instead of dropping them silently", () => {
    const { tags, rejected } = normalizeTagList([
      "batman",
      "k!ffen",
      "ab",
      "hero",
    ]);
    expect(tags).toEqual(["batman", "hero"]);
    expect(rejected.map((r) => r.reason)).toEqual([
      "invalid_chars",
      "too_short",
    ]);
  });

  it("keeps the live-case input intact (3 valid tags in, 3 out)", () => {
    const { tags, rejected } = normalizeTagList(["batman", "hero", "kiffen"]);
    expect(tags).toHaveLength(3);
    expect(rejected).toEqual([]);
    expect(tags.length).toBeGreaterThanOrEqual(TAG_MIN_COUNT);
  });

  it("caps are constants shared by all layers", () => {
    expect(TAG_MIN_LENGTH).toBe(3);
    expect(TAG_MAX_LENGTH).toBe(30);
    expect(TAG_MIN_COUNT).toBe(3);
    expect(TAG_MAX_COUNT).toBe(30);
  });
});

describe("splitTagInput", () => {
  it("splits on comma/whitespace runs", () => {
    expect(splitTagInput("batman, hero  kiffen")).toEqual([
      "batman",
      "hero",
      "kiffen",
    ]);
    expect(splitTagInput("  ")).toEqual([]);
  });
});

describe("unionTags (stale-state race contract)", () => {
  it("accumulates rapid successive commits instead of overwriting", () => {
    // Simulates three functional appends from one paste "batman hero kiffen":
    // each union applies to the CURRENT list, so nothing is lost.
    let tags: string[] = [];
    for (const part of ["batman", "hero", "kiffen"]) {
      tags = unionTags(tags, [part]);
    }
    expect(tags).toEqual(["batman", "hero", "kiffen"]);
  });

  it("batch append keeps everything in one update", () => {
    expect(unionTags([], ["batman", "hero", "kiffen"])).toEqual([
      "batman",
      "hero",
      "kiffen",
    ]);
  });

  it("dedupes without loss and preserves existing order", () => {
    expect(unionTags(["batman"], ["hero", "batman", "kiffen"])).toEqual([
      "batman",
      "hero",
      "kiffen",
    ]);
  });
});

import { describe, it, expect } from "vitest";
import {
  IMAGE_HASH_PATTERN,
  buildBlocklistSearch,
  escapeRegExp,
  normalizeBlocklistReason,
  normalizeBlocklistSource,
  normalizeImageHash,
  parseActiveFilter,
  shortHash,
  validateBlocklistReason,
} from "@/lib/image-hash-blocklist";

describe("normalizeImageHash", () => {
  it("accepts 16 hex characters in any case", () => {
    expect(normalizeImageHash("8f14e45fceea167a")).toBe("8f14e45fceea167a");
    expect(normalizeImageHash("8F14E45FCEEA167A")).toBe("8f14e45fceea167a");
    expect(normalizeImageHash("  8f14e45fceea167a  ")).toBe("8f14e45fceea167a");
  });

  it("strips a 0x prefix", () => {
    expect(normalizeImageHash("0x8f14e45fceea167a")).toBe("8f14e45fceea167a");
  });

  it("rejects wrong lengths, non-hex and non-strings", () => {
    expect(normalizeImageHash("8f14e45fceea167")).toBeNull(); // 15
    expect(normalizeImageHash("8f14e45fceea167a0")).toBeNull(); // 17
    expect(normalizeImageHash("zzzzzzzzzzzzzzzz")).toBeNull();
    expect(normalizeImageHash("")).toBeNull();
    expect(normalizeImageHash(null)).toBeNull();
    expect(normalizeImageHash(1234)).toBeNull();
    expect(IMAGE_HASH_PATTERN.test("8f14e45fceea167a")).toBe(true);
  });
});

describe("validateBlocklistReason", () => {
  it("normalizes whitespace", () => {
    expect(validateBlocklistReason("  tracking   pixel ")).toBe("tracking pixel");
  });

  it("rejects missing or too short reasons", () => {
    expect(validateBlocklistReason("")).toBeNull();
    expect(validateBlocklistReason("  ")).toBeNull();
    expect(validateBlocklistReason("ab")).toBeNull();
    expect(validateBlocklistReason(undefined)).toBeNull();
    expect(validateBlocklistReason(7)).toBeNull();
  });

  it("caps the stored reason at 300 characters", () => {
    const long = "x".repeat(400);
    expect(validateBlocklistReason(long)?.length).toBe(300);
  });
});

describe("normalizeBlocklistReason / normalizeBlocklistSource", () => {
  it("falls back when the value is unusable", () => {
    expect(normalizeBlocklistReason(undefined)).toBe("blocked");
    expect(normalizeBlocklistReason("   ")).toBe("blocked");
    expect(normalizeBlocklistReason("spam", "other")).toBe("spam");
  });

  it("lowercases and caps the source", () => {
    expect(normalizeBlocklistSource(" Post ")).toBe("post");
    expect(normalizeBlocklistSource(null)).toBe("manual");
    expect(normalizeBlocklistSource("x".repeat(200)).length).toBe(100);
  });
});

describe("buildBlocklistSearch", () => {
  it("searches by hash when the query is a full hash", () => {
    expect(buildBlocklistSearch("8f14e45fceea167a")).toEqual({
      hash: "8f14e45fceea167a",
    });
  });

  it("searches the reason text otherwise", () => {
    expect(buildBlocklistSearch("tracking pixel")).toEqual({
      reason: { $regex: "tracking pixel", $options: "i" },
    });
  });

  it("escapes regex metacharacters", () => {
    expect(buildBlocklistSearch("a.b*")).toEqual({
      reason: { $regex: "a\\.b\\*", $options: "i" },
    });
    expect(escapeRegExp("a+b(c)")).toBe("a\\+b\\(c\\)");
  });

  it("returns null for empty queries", () => {
    expect(buildBlocklistSearch("")).toBeNull();
    expect(buildBlocklistSearch("   ")).toBeNull();
  });

  it("bounds very long queries to keep the pattern small", () => {
    const filter = buildBlocklistSearch("y".repeat(500)) as {
      reason: { $regex: string };
    };
    expect(filter.reason.$regex.length).toBe(64);
  });
});

describe("parseActiveFilter", () => {
  it("maps the query string values", () => {
    expect(parseActiveFilter("true")).toBe(true);
    expect(parseActiveFilter("1")).toBe(true);
    expect(parseActiveFilter("false")).toBe(false);
    expect(parseActiveFilter("0")).toBe(false);
    expect(parseActiveFilter(null)).toBeUndefined();
    expect(parseActiveFilter("all")).toBeUndefined();
  });
});

describe("shortHash", () => {
  it("shortens long hashes and leaves short ones alone", () => {
    expect(shortHash("8f14e45fceea167a")).toBe("8f14e45f…167a");
    expect(shortHash("abcd")).toBe("abcd");
    expect(shortHash("")).toBe("");
  });
});

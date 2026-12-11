import { describe, expect, it } from "vitest";
import {
  MAX_RELATION_ENTRIES,
  expandImplications,
  normalizeTagName,
  resolveAlias,
  validateRelations,
} from "@/lib/tag-relations";

describe("normalizeTagName", () => {
  it("trims, lowercases and collapses whitespace runs to underscores", () => {
    expect(normalizeTagName("  Bat Man  ")).toBe("bat_man");
    expect(normalizeTagName("BAT\t\tMAN")).toBe("bat_man");
    expect(normalizeTagName("KIFFEN")).toBe("kiffen");
  });

  it("returns an empty string for blanks and non-strings", () => {
    expect(normalizeTagName("   ")).toBe("");
    expect(normalizeTagName(undefined)).toBe("");
    expect(normalizeTagName(null)).toBe("");
    expect(normalizeTagName(42)).toBe("");
  });
});

describe("resolveAlias", () => {
  it("resolves a direct alias case/space-insensitively", () => {
    expect(resolveAlias(" Bat Man ", { "bat man": "batman" })).toBe("batman");
  });

  it("follows chains to the final canonical tag", () => {
    expect(resolveAlias("a", { a: "b", b: "c" })).toBe("c");
  });

  it("returns the normalized input for unknown names", () => {
    expect(resolveAlias(" Hero ", {})).toBe("hero");
  });

  it("does not loop forever on a cycle", () => {
    expect(resolveAlias("a", { a: "b", b: "a" })).toBe("a");
  });

  it("accepts a Map as well as a plain object", () => {
    expect(resolveAlias("x", new Map([["x", "y"]]))).toBe("y");
  });
});

describe("expandImplications", () => {
  it("appends direct implications after the input tags", () => {
    expect(expandImplications(["batman"], { batman: ["dc"] })).toEqual([
      "batman",
      "dc",
    ]);
  });

  it("expands transitively and dedupes", () => {
    expect(expandImplications(["a"], { a: ["b"], b: ["c", "a"] })).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("preserves input order and removes duplicates", () => {
    expect(expandImplications(["x", "X", "y"], {})).toEqual(["x", "y"]);
  });

  it("survives implication cycles", () => {
    expect(expandImplications(["a"], { a: ["b"], b: ["a"] })).toEqual([
      "a",
      "b",
    ]);
  });

  it("normalizes map keys and values", () => {
    expect(
      expandImplications(["Batman"], { Batman: [" DC "] }),
    ).toEqual(["batman", "dc"]);
  });
});

describe("validateRelations", () => {
  it("accepts and normalizes valid relations", () => {
    expect(
      validateRelations({
        tagName: "Batman",
        aliases: [" Bat Man "],
        implies: ["DC"],
      }),
    ).toEqual({
      ok: true,
      tagName: "batman",
      aliases: ["bat_man"],
      implies: ["dc"],
    });
  });

  it("rejects an empty tag name", () => {
    const result = validateRelations({ tagName: "   " });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain("empty_tag_name");
  });

  it("rejects self aliases and self implications", () => {
    const alias = validateRelations({ tagName: "batman", aliases: ["batman"] });
    expect(alias.ok).toBe(false);
    if (!alias.ok) expect(alias.errors).toContain("self_alias:batman");

    const implied = validateRelations({ tagName: "batman", implies: ["batman"] });
    expect(implied.ok).toBe(false);
    if (!implied.ok) expect(implied.errors).toContain("self_implication:batman");
  });

  it("rejects duplicates after normalization", () => {
    const result = validateRelations({
      tagName: "batman",
      aliases: ["bat man", "BAT MAN"],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain("duplicate_alias:bat_man");
  });

  it("rejects empty entries", () => {
    const result = validateRelations({ tagName: "batman", aliases: ["  "] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain("empty_alias");
  });

  it("rejects entries that are not valid tag names", () => {
    const result = validateRelations({ tagName: "batman", aliases: ["bat/man!"] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("alias_invalid_chars:bat/man!");
    }
  });

  it("rejects more than MAX_RELATION_ENTRIES entries", () => {
    const aliases = Array.from(
      { length: MAX_RELATION_ENTRIES + 1 },
      (_, index) => `alias_${index}`,
    );
    const result = validateRelations({ tagName: "batman", aliases });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain("too_many_aliases");
  });

  it("accepts exactly MAX_RELATION_ENTRIES entries", () => {
    const aliases = Array.from(
      { length: MAX_RELATION_ENTRIES },
      (_, index) => `alias_${index}`,
    );
    expect(validateRelations({ tagName: "batman", aliases }).ok).toBe(true);
  });

  it("detects alias cycles through existing relations", () => {
    const result = validateRelations({
      tagName: "bar",
      aliases: ["foo"],
      existingAliases: { bar: "foo" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((error) => error.startsWith("alias_cycle:"))).toBe(
        true,
      );
    }
  });

  it("detects implication cycles through existing relations", () => {
    const result = validateRelations({
      tagName: "a",
      implies: ["b"],
      existingImplications: { b: ["a"] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.errors.some((error) => error.startsWith("implication_cycle:")),
      ).toBe(true);
    }
  });

  it("does not flag a plain implication chain as a cycle", () => {
    const result = validateRelations({
      tagName: "a",
      implies: ["b"],
      existingImplications: { b: ["c"] },
    });
    expect(result.ok).toBe(true);
  });
});

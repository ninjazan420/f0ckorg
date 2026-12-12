import { describe, expect, it } from "vitest";
import {
  MAX_TAG_DESCRIPTION_LENGTH,
  MAX_TAG_META_DESCRIPTION_LENGTH,
  normalizeTagDescription,
  tagDescriptionErrorMessage,
  tagDescriptionLength,
  toTagMetaDescription,
} from "@/lib/tag-description";
import {
  MAX_RELATED_TAGS,
  selectRelatedTags,
} from "@/lib/tag-relations";
import Tag from "@/models/Tag";

describe("normalizeTagDescription", () => {
  it("trims and keeps plain prose unchanged", () => {
    const result = normalizeTagDescription("  A tag about, well, tags.  ");
    expect(result).toEqual({ ok: true, value: "A tag about, well, tags." });
  });

  it("treats blank input as 'clear the description'", () => {
    expect(normalizeTagDescription("")).toEqual({ ok: true, value: "" });
    expect(normalizeTagDescription("   \n\t  ")).toEqual({ ok: true, value: "" });
  });

  it("rejects non-strings instead of stringifying them", () => {
    expect(normalizeTagDescription(42)).toEqual({
      ok: false,
      error: "invalid_type",
    });
    expect(normalizeTagDescription(null)).toEqual({
      ok: false,
      error: "invalid_type",
    });
    expect(normalizeTagDescription(undefined)).toEqual({
      ok: false,
      error: "invalid_type",
    });
  });

  it("strips markup — the field is plain text, never HTML", () => {
    const result = normalizeTagDescription(
      "<b>Bold</b> text <script>alert(1)</script>and a link <a href='#'>x</a>",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).not.toMatch(/[<>]/);
      expect(result.value).toContain("Bold");
      expect(result.value).toContain("text");
      expect(result.value).toContain("and a link");
    }
  });

  it("normalises CRLF, collapses whitespace runs and keeps paragraphs", () => {
    const result = normalizeTagDescription(
      "Line one\r\n\r\n\r\n   Line   two\t\twith   gaps\r\nLine three",
    );
    expect(result).toEqual({
      ok: true,
      value: "Line one\n\nLine two with gaps\nLine three",
    });
  });

  it("rejects description longer than the limit", () => {
    const tooLong = "a".repeat(MAX_TAG_DESCRIPTION_LENGTH + 1);
    expect(normalizeTagDescription(tooLong)).toEqual({
      ok: false,
      error: "too_long",
    });
  });

  it("accepts exactly the maximum length", () => {
    const exact = "a".repeat(MAX_TAG_DESCRIPTION_LENGTH);
    expect(normalizeTagDescription(exact)).toEqual({ ok: true, value: exact });
  });

  it("counts characters, not UTF-16 units (emoji stay one)", () => {
    expect(tagDescriptionLength("🎉")).toBe(1);
    expect(tagDescriptionLength("abc")).toBe(3);
  });

  it("rejects control characters", () => {
    expect(normalizeTagDescription("bad\u0000null")).toEqual({
      ok: false,
      error: "control_characters",
    });
  });

  it("has a human readable message per error", () => {
    expect(tagDescriptionErrorMessage("too_long")).toContain("600");
    expect(tagDescriptionErrorMessage("invalid_type")).toMatch(/plain text/i);
    expect(tagDescriptionErrorMessage("control_characters")).toMatch(
      /control characters/i,
    );
  });
});

describe("toTagMetaDescription", () => {
  it("collapses newlines into one line", () => {
    expect(toTagMetaDescription("one\ntwo\n\nthree")).toBe("one two three");
  });

  it("returns an empty string for blank or non-string input", () => {
    expect(toTagMetaDescription("")).toBe("");
    expect(toTagMetaDescription("   \n ")).toBe("");
    expect(toTagMetaDescription(undefined)).toBe("");
  });

  it("cuts long text at a word boundary with an ellipsis", () => {
    const value = toTagMetaDescription(
      "word ".repeat(100),
      40,
    );
    expect(tagDescriptionLength(value)).toBeLessThanOrEqual(40);
    expect(value.endsWith("…")).toBe(true);
    expect(value).not.toMatch(/\s…$/);
  });

  it("leaves short text alone", () => {
    const short = "Short and sweet.";
    expect(toTagMetaDescription(short, MAX_TAG_META_DESCRIPTION_LENGTH)).toBe(
      short,
    );
  });
});

describe("selectRelatedTags", () => {
  it("puts the curated list first, in order", () => {
    expect(
      selectRelatedTags({
        tagName: "batman",
        preferred: ["dc", "gotham"],
      }),
    ).toEqual(["dc", "gotham"]);
  });

  it("fills remaining slots from co-occurrence (count desc, then name)", () => {
    expect(
      selectRelatedTags({
        tagName: "batman",
        preferred: ["dc"],
        coOccurring: [
          { name: "robin", count: 3 },
          { name: "joker", count: 9 },
          { name: "alfred", count: 3 },
        ],
        limit: 4,
      }),
    ).toEqual(["dc", "joker", "alfred", "robin"]);
  });

  it("never includes the tag itself, blanks or duplicates", () => {
    expect(
      selectRelatedTags({
        tagName: "Bat Man",
        preferred: ["Bat Man", "  ", "DC", "dc"],
        coOccurring: [
          { name: "bat_man", count: 100 },
          { name: "", count: 50 },
          { name: "DC", count: 40 },
          { name: "gotham", count: 5 },
        ],
      }),
    ).toEqual(["dc", "gotham"]);
  });

  it("respects the limit and caps it at MAX_RELATED_TAGS", () => {
    const preferred = Array.from({ length: 20 }, (_, i) => `tag-${i}`);
    const result = selectRelatedTags({ tagName: "x", preferred, limit: 3 });
    expect(result).toEqual(["tag-0", "tag-1", "tag-2"]);

    const capped = selectRelatedTags({ tagName: "x", preferred });
    expect(capped).toHaveLength(MAX_RELATED_TAGS);
  });

  it("never asks for more than the candidate list holds", () => {
    expect(
      selectRelatedTags({
        tagName: "x",
        preferred: [],
        coOccurring: [{ name: "y", count: 1 }],
        limit: 8,
      }),
    ).toEqual(["y"]);
  });

  it("returns an empty list for unusable input", () => {
    expect(selectRelatedTags({ tagName: "x" })).toEqual([]);
    expect(selectRelatedTags({ tagName: "x", limit: 0 })).toEqual([]);
  });

  it("is deterministic for equal counts", () => {
    const a = selectRelatedTags({
      tagName: "x",
      coOccurring: [
        { name: "b", count: 2 },
        { name: "a", count: 2 },
        { name: "c", count: 2 },
      ],
    });
    const b = selectRelatedTags({
      tagName: "x",
      coOccurring: [
        { name: "c", count: 2 },
        { name: "a", count: 2 },
        { name: "b", count: 2 },
      ],
    });
    expect(a).toEqual(["a", "b", "c"]);
    expect(a).toEqual(b);
  });

  it("tolerates missing counts and non-numeric input", () => {
    expect(
      selectRelatedTags({
        tagName: "x",
        coOccurring: [
          { name: "no-count" },
          { name: "bad", count: Number.NaN },
          { name: "two", count: 2 },
        ],
      }),
    ).toEqual(["two", "bad", "no-count"]);
  });
});

describe("Tag model description field", () => {
  it("stores a trimmed, length-capped string that defaults to empty", () => {
    const path = Tag.schema.path("description");
    expect(path).toBeDefined();
    expect(path.instance).toBe("String");
    expect(path.options.maxlength).toBe(MAX_TAG_DESCRIPTION_LENGTH);
    expect(path.options.default).toBe("");
    expect(path.options.trim).toBe(true);
  });

  it("keeps the existing tag fields intact", () => {
    for (const field of [
      "name",
      "id",
      "type",
      "postsCount",
      "followersCount",
      "newPostsToday",
      "newPostsThisWeek",
      "relatedTags",
      "aliases",
      "implies",
      "creator",
    ]) {
      expect(Tag.schema.path(field), field).toBeDefined();
    }
  });
});

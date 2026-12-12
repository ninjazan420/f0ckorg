import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  MAX_SEARCH_PAGE,
  MAX_SEARCH_QUERY_LENGTH,
  allowedSearchRatings,
  buildSearchQuery,
  buildSearchSort,
  hasSearchText,
  normalizeSearchParams,
  normalizeSearchTag,
  normalizeSearchText,
  normalizeSearchSort,
  normalizeSearchType,
  parseSearchDate,
  searchSkip,
  toSearchPostShape,
} from "@/lib/search";
import type { SearchPostSource } from "@/lib/search";

/**
 * The search query builder is the access boundary of `/api/search`: every
 * filter combination has to keep unreadable ratings out and hidden authors
 * invisible. These tests pin the pure logic, so the route only executes it.
 */

const READABLE_ANON = ["safe", "sketchy"] as const;
const READABLE_FULL = ["safe", "sketchy", "unsafe"] as const;

const params = (query: Record<string, string | string[]>) =>
  normalizeSearchParams(query);

describe("normalizeSearchTag", () => {
  it("lowercases, trims and turns spaces into underscores", () => {
    expect(normalizeSearchTag("  Big Cats ")).toBe("big_cats");
    expect(normalizeSearchTag("AlReAdY_ok")).toBe("already_ok");
  });

  it("drops empty, non-string and oversized values", () => {
    expect(normalizeSearchTag("   ")).toBeNull();
    expect(normalizeSearchTag(42)).toBeNull();
    expect(normalizeSearchTag("x".repeat(51))).toBeNull();
  });
});

describe("normalizeSearchText", () => {
  it("trims and caps the query at the documented maximum", () => {
    expect(normalizeSearchText("  cats  ")).toBe("cats");
    expect(normalizeSearchText("x".repeat(MAX_SEARCH_QUERY_LENGTH + 50))).toHaveLength(
      MAX_SEARCH_QUERY_LENGTH,
    );
  });

  it("strips control characters and ignores non-strings", () => {
    expect(normalizeSearchText("a\u0000b\u001fc")).toBe("a b c");
    expect(normalizeSearchText(null)).toBe("");
  });
});

describe("normalizeSearchType / normalizeSearchSort", () => {
  it("keeps known values and falls back to the defaults", () => {
    expect(normalizeSearchType("gif")).toBe("gif");
    expect(normalizeSearchType("video")).toBe("video");
    expect(normalizeSearchType("archive")).toBe("all");
    expect(normalizeSearchType(undefined)).toBe("all");

    expect(normalizeSearchSort("oldest")).toBe("oldest");
    expect(normalizeSearchSort("most_liked")).toBe("most_liked");
    expect(normalizeSearchSort("most_commented")).toBe("most_commented");
    expect(normalizeSearchSort("randomish")).toBe("newest");
  });
});

describe("parseSearchDate", () => {
  it("reads a bare date as UTC start/end of that day", () => {
    expect(parseSearchDate("2026-12-12")?.toISOString()).toBe(
      "2026-12-12T00:00:00.000Z",
    );
    expect(parseSearchDate("2026-12-12", true)?.toISOString()).toBe(
      "2026-12-12T23:59:59.999Z",
    );
  });

  it("keeps full timestamps and rejects junk", () => {
    expect(parseSearchDate("2026-12-12T10:30:00.000Z")?.toISOString()).toBe(
      "2026-12-12T10:30:00.000Z",
    );
    expect(parseSearchDate("not-a-date")).toBeNull();
    expect(parseSearchDate("")).toBeNull();
    expect(parseSearchDate(null)).toBeNull();
  });
});

describe("normalizeSearchParams", () => {
  it("returns the documented defaults for an empty request", () => {
    const result = normalizeSearchParams(new URLSearchParams());

    expect(result).toEqual({
      q: "",
      type: "all",
      tags: [],
      ratings: [],
      sort: "newest",
      page: 1,
      limit: DEFAULT_SEARCH_LIMIT,
      dateFrom: null,
      dateTo: null,
    });
  });

  it("clamps page and limit instead of throwing", () => {
    expect(params({ page: "0" }).page).toBe(1);
    expect(params({ page: "-5" }).page).toBe(1);
    expect(params({ page: "abc" }).page).toBe(1);
    expect(params({ page: "999999" }).page).toBe(MAX_SEARCH_PAGE);

    expect(params({ limit: "0" }).limit).toBe(DEFAULT_SEARCH_LIMIT);
    expect(params({ limit: "500" }).limit).toBe(MAX_SEARCH_LIMIT);
    expect(params({ limit: "12" }).limit).toBe(12);
  });

  it("normalizes, dedupes and caps tags", () => {
    const result = params({
      tag: ["Big Cats", "big cats", "cats", ...Array.from({ length: 12 }, (_, i) => `t${i}`)],
    });

    expect(result.tags[0]).toBe("big_cats");
    expect(result.tags).toHaveLength(10);
    expect(new Set(result.tags).size).toBe(result.tags.length);
  });

  it("accepts `rating` and the legacy `contentRating`, canonical order", () => {
    expect(params({ rating: ["unsafe", "safe", "nope"] }).ratings).toEqual([
      "safe",
      "unsafe",
    ]);
    expect(params({ contentRating: ["sketchy"] }).ratings).toEqual(["sketchy"]);
  });

  it("parses the full filter set from URLSearchParams", () => {
    const result = normalizeSearchParams(
      new URLSearchParams(
        "q=cats&type=video&sort=most_liked&page=3&limit=24&dateFrom=2026-01-01&dateTo=2026-02-01&rating=unsafe&tag=dogs",
      ),
    );

    expect(result).toMatchObject({
      q: "cats",
      type: "video",
      sort: "most_liked",
      page: 3,
      limit: 24,
      tags: ["dogs"],
      ratings: ["unsafe"],
    });
    expect(result.dateFrom?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(result.dateTo?.toISOString()).toBe("2026-02-01T23:59:59.999Z");
  });

  it("reports whether a text query is present", () => {
    expect(hasSearchText(params({}))).toBe(false);
    expect(hasSearchText(params({ q: "   " }))).toBe(false);
    expect(hasSearchText(params({ q: "cats" }))).toBe(true);
  });
});

describe("buildSearchQuery", () => {
  it("always excludes ads and applies the readable rating set", () => {
    const filter = buildSearchQuery(params({}), { readable: [...READABLE_ANON] });

    expect(filter.isAd).toEqual({ $ne: true });
    expect(filter.contentRating).toEqual({ $in: ["safe", "sketchy"] });
    expect(filter.$or).toBeUndefined();
    expect(filter.author).toBeUndefined();
  });

  it("builds an escaped multi-field text search", () => {
    const filter = buildSearchQuery(params({ q: "a.b*c" }), {
      readable: [...READABLE_FULL],
    });

    const pattern = "a\\.b\\*c";
    expect(filter.$or).toEqual([
      { title: { $regex: pattern, $options: "i" } },
      { tags: { $regex: pattern, $options: "i" } },
      { uploaderName: { $regex: pattern, $options: "i" } },
      { source: { $regex: pattern, $options: "i" } },
    ]);
    expect(filter.contentRating).toEqual({
      $in: ["safe", "sketchy", "unsafe"],
    });
  });

  it("ANDs every requested tag", () => {
    const filter = buildSearchQuery(params({ tag: ["Big Cats", "dogs"] }), {
      readable: [...READABLE_ANON],
    });
    expect(filter.tags).toEqual({ $all: ["big_cats", "dogs"] });
  });

  it("maps the media type to meta.isVideo / meta.format", () => {
    const video = buildSearchQuery(params({ type: "video" }), {
      readable: [...READABLE_ANON],
    });
    expect(video["meta.isVideo"]).toBe(true);
    expect(video["meta.format"]).toBeUndefined();

    const gif = buildSearchQuery(params({ type: "gif" }), {
      readable: [...READABLE_ANON],
    });
    expect(gif["meta.format"]).toBe("gif");
    expect(gif["meta.isVideo"]).toBeUndefined();

    const image = buildSearchQuery(params({ type: "image" }), {
      readable: [...READABLE_ANON],
    });
    expect(image["meta.isVideo"]).toEqual({ $ne: true });
    expect(image["meta.format"]).toEqual({ $ne: "gif" });

    const all = buildSearchQuery(params({ type: "all" }), {
      readable: [...READABLE_ANON],
    });
    expect(all["meta.isVideo"]).toBeUndefined();
    expect(all["meta.format"]).toBeUndefined();
  });

  it("drops ratings the caller may not read", () => {
    const filter = buildSearchQuery(params({ rating: ["safe", "unsafe"] }), {
      readable: [...READABLE_ANON],
    });
    expect(filter.contentRating).toEqual({ $in: ["safe"] });
  });

  it("matches nothing when only unreadable ratings were requested", () => {
    const filter = buildSearchQuery(params({ rating: "unsafe" }), {
      readable: [...READABLE_ANON],
    });
    expect(filter.contentRating).toEqual({ $in: [] });
  });

  it("matches nothing when the readable set is empty", () => {
    const filter = buildSearchQuery(params({}), { readable: [] });
    expect(filter.contentRating).toEqual({ $in: [] });
  });

  it("excludes hidden authors", () => {
    const filter = buildSearchQuery(params({}), {
      readable: [...READABLE_ANON],
      hiddenAuthorIds: ["64b000000000000000000001"],
    });
    expect(filter.author).toEqual({ $nin: ["64b000000000000000000001"] });
  });

  it("applies the date range", () => {
    const filter = buildSearchQuery(
      params({ dateFrom: "2026-01-01", dateTo: "2026-01-31" }),
      { readable: [...READABLE_ANON] },
    );
    expect(filter.createdAt).toEqual({
      $gte: new Date("2026-01-01T00:00:00.000Z"),
      $lte: new Date("2026-01-31T23:59:59.999Z"),
    });
  });

  it("restricts to hydrated ids", () => {
    expect(
      buildSearchQuery(params({}), { readable: [...READABLE_ANON], ids: [7, 9] })
        .id,
    ).toEqual({ $in: [7, 9] });

    expect(
      buildSearchQuery(params({}), { readable: [...READABLE_ANON], ids: [] }).id,
    ).toEqual({ $in: [] });
  });

  it("combines every filter without losing any of them", () => {
    const filter = buildSearchQuery(
      params({
        q: "cats",
        type: "gif",
        tag: ["Big Cats"],
        rating: ["safe", "unsafe"],
        dateFrom: "2026-01-01",
        dateTo: "2026-01-31",
        sort: "oldest",
      }),
      { readable: [...READABLE_ANON], hiddenAuthorIds: ["u1"], ids: [1, 2, 3] },
    );

    expect(filter.isAd).toEqual({ $ne: true });
    expect(filter.author).toEqual({ $nin: ["u1"] });
    expect(Array.isArray(filter.$or)).toBe(true);
    expect(filter.tags).toEqual({ $all: ["big_cats"] });
    expect(filter["meta.format"]).toBe("gif");
    expect(filter.contentRating).toEqual({ $in: ["safe"] });
    expect(filter.createdAt).toBeDefined();
    expect(filter.id).toEqual({ $in: [1, 2, 3] });
  });
});

describe("allowedSearchRatings", () => {
  it("returns the readable set when nothing is requested", () => {
    expect(allowedSearchRatings(params({}), [...READABLE_ANON])).toEqual([
      "safe",
      "sketchy",
    ]);
  });

  it("intersects the requested set with the readable set", () => {
    expect(
      allowedSearchRatings(params({ rating: ["safe", "unsafe"] }), [
        ...READABLE_ANON,
      ]),
    ).toEqual(["safe"]);
    expect(
      allowedSearchRatings(params({ rating: "unsafe" }), [...READABLE_ANON]),
    ).toEqual([]);
  });
});

describe("buildSearchSort", () => {
  it("maps every sort mode and keeps a stable id tie-breaker", () => {
    expect(buildSearchSort("newest")).toEqual({ id: -1 });
    expect(buildSearchSort("oldest")).toEqual({ id: 1 });
    expect(buildSearchSort("most_liked")).toEqual({ "stats.likes": -1, id: -1 });
    expect(buildSearchSort("most_commented")).toEqual({
      "stats.comments": -1,
      id: -1,
    });
  });
});

describe("searchSkip", () => {
  it("uses a 1-based page number", () => {
    expect(searchSkip(params({ page: "1", limit: "24" }))).toBe(0);
    expect(searchSkip(params({ page: "3", limit: "20" }))).toBe(40);
  });
});

describe("toSearchPostShape", () => {
  const doc = {
    id: 42,
    title: "Cats",
    imageUrl: "/uploads/original/a.jpg",
    thumbnailUrl: "/uploads/thumbs/a.jpg",
    stats: { likes: 5, comments: 2, favorites: 1 },
    contentRating: "sketchy",
    isPinned: true,
    tags: ["cats"],
    author: { username: "alice", role: "user" },
    meta: { isVideo: true, format: "mp4" },
  };

  it("matches the feed shape and derives the media type", () => {
    const post = toSearchPostShape(doc);

    expect(post).toMatchObject({
      id: 42,
      title: "Cats",
      thumbnail: "/uploads/thumbs/a.jpg",
      imageUrl: "/uploads/original/a.jpg",
      likes: 5,
      comments: 2,
      favorites: 1,
      stats: { likes: 5, comments: 2, favorites: 1 },
      contentRating: "sketchy",
      isPinned: true,
      isAd: false,
      mediaType: "video",
      hasAudio: true,
      isAnimated: false,
      tags: ["cats"],
    });
    expect(post.author.username).toBe("alice");
    expect(post.score).toBeUndefined();
  });

  it("detects gifs and animations and keeps a placeholder thumbnail", () => {
    const post = toSearchPostShape({
      id: 1,
      meta: { format: "gif" },
      thumbnailUrl: "",
    });

    expect(post.mediaType).toBe("gif");
    expect(post.isAnimated).toBe(true);
    expect(post.hasAudio).toBe(false);
    expect(post.thumbnail).toBe("/images/placeholder.jpg");
    expect(post.contentRating).toBe("safe");
  });

  it("attaches the score only in semantic mode", () => {
    expect(toSearchPostShape(doc, 0.87).score).toBe(0.87);
    expect(toSearchPostShape(doc, Number.NaN).score).toBeUndefined();
  });

  it("never leaks billing fields from the author", () => {
    const doc = {
      id: 7,
      author: {
        username: "bob",
        role: "user",
        email: "bob@example.com",
        premium: { isActive: true, customerId: "cus_secret" },
      },
    } as unknown as SearchPostSource;

    const post = toSearchPostShape(doc);

    expect(post.author).not.toHaveProperty("email");
    expect(post.author).not.toHaveProperty("premium");
    expect(post.author.isPremium).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_POSTS_SEARCH_LIMIT,
  MAX_POSTS_SEARCH_LIMIT,
  MAX_POSTS_SEARCH_QUERY,
  MAX_POSTS_SEARCH_TAGS,
  SEMANTIC_AVAILABILITY_STORAGE_KEY,
  buildPostsSearchParams,
  cacheSemanticAvailability,
  isSearchModeActive,
  mapGridPost,
  mapPostsPayload,
  normalizePostsMediaType,
  normalizePostsSearchDate,
  normalizePostsSearchQuery,
  normalizePostsTag,
  normalizePostsTagList,
  parsePostsSearchParams,
  parseSemanticAvailable,
  parseSemanticFlag,
  readCachedSemanticAvailability,
  readPostsTotal,
  serializePostsSearchParams,
  type KeyValueStorage,
} from "@/lib/posts-search-ui";

/**
 * The /posts search UI contract. These tests pin the switch between
 * `/api/feed` (browse) and `/api/search` (search), the URL round-trip that makes
 * `?search=&type=&semantic=1&tag=` shareable, and the payload mapping both
 * endpoints share.
 */

const params = (query: string) => new URLSearchParams(query);

describe("normalizePostsSearchQuery", () => {
  it("trims and keeps normal text", () => {
    expect(normalizePostsSearchQuery("  big cats ")).toBe("big cats");
  });

  it("caps the length at the API limit", () => {
    const long = "a".repeat(MAX_POSTS_SEARCH_QUERY + 40);
    expect(normalizePostsSearchQuery(long)).toHaveLength(MAX_POSTS_SEARCH_QUERY);
  });

  it("strips ASCII control characters instead of dropping the query", () => {
    expect(normalizePostsSearchQuery("cat\u0000s")).toBe("cat s");
  });

  it("returns an empty string for non-strings", () => {
    expect(normalizePostsSearchQuery(null)).toBe("");
    expect(normalizePostsSearchQuery(42)).toBe("");
    expect(normalizePostsSearchQuery(undefined)).toBe("");
  });
});

describe("normalizePostsMediaType", () => {
  it("accepts the four known values", () => {
    expect(normalizePostsMediaType("all")).toBe("all");
    expect(normalizePostsMediaType("image")).toBe("image");
    expect(normalizePostsMediaType("gif")).toBe("gif");
    expect(normalizePostsMediaType("video")).toBe("video");
  });

  it("is case-insensitive and falls back to all", () => {
    expect(normalizePostsMediaType(" VIDEO ")).toBe("video");
    expect(normalizePostsMediaType("audio")).toBe("all");
    expect(normalizePostsMediaType(null)).toBe("all");
  });
});

describe("normalizePostsTag / normalizePostsTagList", () => {
  it("stores tags the way the model does", () => {
    expect(normalizePostsTag("  Big Cats ")).toBe("big_cats");
    expect(normalizePostsTag("")).toBeNull();
    expect(normalizePostsTag(7)).toBeNull();
  });

  it("de-duplicates, drops empties and caps the list", () => {
    const many = Array.from({ length: 15 }, (_, i) => `tag${i}`);
    const list = normalizePostsTagList(["A", "a", "", null, ...many]);
    expect(list[0]).toBe("a");
    expect(new Set(list).size).toBe(list.length);
    expect(list).toHaveLength(MAX_POSTS_SEARCH_TAGS);
  });

  it("returns an empty list for non-arrays", () => {
    expect(normalizePostsTagList("tag")).toEqual([]);
  });
});

describe("isSearchModeActive", () => {
  it("is false for a pure browse state", () => {
    expect(isSearchModeActive({ searchText: "", mediaType: "all" })).toBe(false);
    expect(isSearchModeActive({})).toBe(false);
  });

  it("is true for text, media type or semantic", () => {
    expect(isSearchModeActive({ searchText: "cats" })).toBe(true);
    expect(isSearchModeActive({ searchText: "   " })).toBe(false);
    expect(isSearchModeActive({ mediaType: "video" })).toBe(true);
    expect(isSearchModeActive({ mediaType: "all" })).toBe(false);
    expect(isSearchModeActive({ semantic: true })).toBe(true);
    expect(isSearchModeActive({ semantic: false })).toBe(false);
  });
});

describe("parseSemanticFlag", () => {
  it("accepts the truthy spellings", () => {
    for (const value of ["1", "true", "TRUE", "yes", "on"]) {
      expect(parseSemanticFlag(value)).toBe(true);
    }
  });

  it("treats everything else as off", () => {
    for (const value of ["0", "false", "no", "off", "", "maybe", null]) {
      expect(parseSemanticFlag(value)).toBe(false);
    }
  });
});

describe("parsePostsSearchParams", () => {
  it("reads a full deep link", () => {
    const state = parsePostsSearchParams(
      params("search=big+cats&type=video&semantic=1&tag=Fur&tag=fur&tag=art"),
    );
    expect(state).toEqual({
      searchText: "big cats",
      mediaType: "video",
      semantic: true,
      tags: ["fur", "art"],
    });
  });

  it("accepts ?q= as an alias for ?search=", () => {
    expect(parsePostsSearchParams(params("q=cats")).searchText).toBe("cats");
  });

  it("prefers ?search= when both are present", () => {
    expect(
      parsePostsSearchParams(params("q=old&search=new")).searchText,
    ).toBe("new");
  });

  it("falls back to the browse defaults", () => {
    expect(parsePostsSearchParams(params(""))).toEqual({
      searchText: "",
      mediaType: "all",
      semantic: false,
      tags: [],
    });
    expect(parsePostsSearchParams(null).mediaType).toBe("all");
  });
});

describe("serializePostsSearchParams", () => {
  it("emits nothing for the default state", () => {
    expect(
      serializePostsSearchParams({
        searchText: "",
        mediaType: "all",
        semantic: false,
        tags: [],
      }),
    ).toBe("");
  });

  it("writes query, type, semantic and tags in a stable order", () => {
    expect(
      serializePostsSearchParams({
        searchText: "big cats",
        mediaType: "gif",
        semantic: true,
        tags: ["fur", "art"],
      }),
    ).toBe("?search=big+cats&type=gif&semantic=1&tag=fur&tag=art");
  });

  it("preserves unrelated parameters such as page and uploader", () => {
    const query = serializePostsSearchParams(
      { searchText: "cats", mediaType: "all", semantic: false, tags: [] },
      params("page=3&uploader=toti"),
    );
    expect(query).toBe("?search=cats&page=3&uploader=toti");
  });

  it("drops stale controlled parameters instead of duplicating them", () => {
    const query = serializePostsSearchParams(
      { searchText: "", mediaType: "all", semantic: false, tags: [] },
      params("search=old&q=old&type=video&semantic=1&tag=old&page=2"),
    );
    expect(query).toBe("?page=2");
  });

  it("round-trips through the parser", () => {
    const state = {
      searchText: "neon  city",
      mediaType: "image" as const,
      semantic: true,
      tags: ["a_b", "c"],
    };
    const query = serializePostsSearchParams(state);
    expect(parsePostsSearchParams(params(query.replace(/^\?/, "")))).toEqual({
      ...state,
      // Double spaces collapse through the whitespace → underscore rule.
      searchText: "neon  city".trim(),
    });
  });
});

describe("buildPostsSearchParams", () => {
  it("builds the documented search request", () => {
    const built = buildPostsSearchParams({
      searchText: " big cats ",
      mediaType: "video",
      tags: ["Fur", "fur", "art"],
      ratings: ["safe", "unsafe", "bogus"],
      sortBy: "most_liked",
      dateFrom: "2026-01-01",
      dateTo: "2026-02-01",
      page: 2,
      limit: 28,
    });
    expect(built.toString()).toBe(
      "q=big+cats&type=video&tag=fur&tag=art&rating=safe&rating=unsafe&sort=most_liked&dateFrom=2026-01-01&dateTo=2026-02-01&page=2&limit=28",
    );
  });

  it("omits optional filters that are not set", () => {
    const built = buildPostsSearchParams({
      searchText: "",
      mediaType: "all",
      tags: [],
      ratings: [],
      sortBy: "newest",
      page: 1,
    });
    expect(built.toString()).toBe("sort=newest&page=1&limit=28");
    expect(built.get("shuffleSeed")).toBeNull();
    expect(built.get("_ts")).toBeNull();
  });

  it("clamps page and limit and rejects unusable values", () => {
    const built = buildPostsSearchParams({
      page: 0,
      limit: 500,
      sortBy: "sideways",
      dateFrom: "not-a-date",
      dateTo: "",
    });
    expect(built.get("page")).toBe("1");
    expect(built.get("limit")).toBe(String(MAX_POSTS_SEARCH_LIMIT));
    expect(built.get("sort")).toBe("newest");
    expect(built.get("dateFrom")).toBeNull();
    expect(built.get("dateTo")).toBeNull();
  });

  it("defaults the limit to one grid page", () => {
    const built = buildPostsSearchParams({ searchText: "cats" });
    expect(built.get("limit")).toBe(String(DEFAULT_POSTS_SEARCH_LIMIT));
    expect(DEFAULT_POSTS_SEARCH_LIMIT).toBe(28);
  });
});

describe("normalizePostsSearchDate", () => {
  it("keeps bare dates and parseable timestamps", () => {
    expect(normalizePostsSearchDate("2026-12-12")).toBe("2026-12-12");
    expect(normalizePostsSearchDate("2026-12-12T10:00:00Z")).toBe(
      "2026-12-12T10:00:00Z",
    );
  });

  it("drops empty and unparsable input", () => {
    expect(normalizePostsSearchDate("")).toBeNull();
    expect(normalizePostsSearchDate("yesterday")).toBeNull();
    expect(normalizePostsSearchDate(123)).toBeNull();
  });
});

describe("readPostsTotal", () => {
  it("reads the feed key", () => {
    expect(readPostsTotal({ totalPosts: 120 })).toBe(120);
  });

  it("reads the search key", () => {
    expect(readPostsTotal({ total: 5 })).toBe(5);
  });

  it("reads the legacy pagination key", () => {
    expect(readPostsTotal({ pagination: { total: 9 } })).toBe(9);
  });

  it("returns null when nothing usable is reported", () => {
    expect(readPostsTotal({})).toBeNull();
    expect(readPostsTotal({ total: "lots" })).toBeNull();
    expect(readPostsTotal(null)).toBeNull();
    expect(readPostsTotal({ total: -1 })).toBeNull();
  });
});

describe("mapPostsPayload", () => {
  const feedPayload = {
    totalPosts: 1,
    posts: [
      {
        id: 42,
        title: "Neon",
        thumbnail: "/uploads/thumb.jpg",
        imageUrl: "/uploads/full.jpg",
        stats: { likes: 7, comments: 3, favorites: 2 },
        contentRating: "sketchy",
        isPinned: true,
        isAd: false,
        mediaType: "video",
        hasAudio: true,
        author: { username: "toti", avatar: null },
        tags: ["neon", "city"],
      },
    ],
  };

  it("maps a feed payload onto the grid shape", () => {
    const posts = mapPostsPayload(feedPayload);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      id: "42",
      title: "Neon",
      thumbnail: "/uploads/thumb.jpg",
      url: "/uploads/full.jpg",
      likes: 7,
      comments: 3,
      favorites: 2,
      contentRating: "sketchy",
      mediaType: "video",
      hasAudio: true,
      isPinned: true,
      isAd: false,
      tags: ["neon", "city"],
    });
  });

  it("maps a search payload (top-level counts, thumbnailUrl) the same way", () => {
    const posts = mapPostsPayload({
      total: 1,
      page: 1,
      totalPages: 1,
      mode: "text",
      limit: 28,
      semanticAvailable: false,
      posts: [
        {
          id: 9,
          title: "Search hit",
          thumbnail: "/uploads/t.jpg",
          thumbnailUrl: "/uploads/t2.jpg",
          imageUrl: "/uploads/i.jpg",
          likes: 1,
          comments: 0,
          favorites: 0,
          stats: { likes: 1, comments: 0, favorites: 0 },
          contentRating: "safe",
          mediaType: "image",
          isPinned: false,
          isAd: false,
          hasAudio: false,
          score: 0.87,
          author: { username: "anon", avatar: null },
          tags: ["hit"],
        },
      ],
    });
    expect(posts[0].id).toBe("9");
    expect(posts[0].thumbnail).toBe("/uploads/t2.jpg");
    expect(posts[0].likes).toBe(1);
    // Semantic score is intentionally ignored by the grid.
    expect("score" in posts[0]).toBe(false);
  });

  it("drops entries without a usable id", () => {
    expect(
      mapPostsPayload({ posts: [null, "x", { title: "no id" }, { id: 1 }] }),
    ).toHaveLength(1);
  });

  it("normalises tags that arrive as objects", () => {
    const posts = mapPostsPayload({ posts: [{ id: 3, tags: [{ name: "cat" }, "dog", 5] }] });
    expect(posts[0].tags).toEqual(["cat", "dog"]);
  });

  it("applies defaults for missing display fields", () => {
    const posts = mapPostsPayload({ posts: [{ id: 4 }] });
    expect(posts[0]).toMatchObject({
      title: "Untitled",
      thumbnail: "/placeholder.jpg",
      url: "",
      likes: 0,
      contentRating: "safe",
      mediaType: "image",
      hasAudio: false,
      author: { username: "unknown", avatar: null },
      tags: [],
    });
  });

  it("hides ad posts for premium hide-ads viewers only", () => {
    const payload = {
      posts: [
        { id: 1, isAd: true, adUrl: "/post/abc" },
        { id: 2, isAd: false },
      ],
    };
    expect(mapPostsPayload(payload)).toHaveLength(2);
    expect(mapPostsPayload(payload, { hideAds: true })).toHaveLength(1);
    expect(mapPostsPayload(payload, { hideAds: true })[0].id).toBe("2");
  });

  it("keeps the ad target when an ad is rendered", () => {
    const posts = mapPostsPayload({ posts: [{ id: 1, isAd: true, adUrl: "/post/xyz" }] });
    expect(posts[0].adUrl).toBe("/post/xyz");
  });

  it("returns an empty list for unusable payloads", () => {
    expect(mapPostsPayload(null)).toEqual([]);
    expect(mapPostsPayload({ posts: "nope" })).toEqual([]);
    expect(mapPostsPayload({})).toEqual([]);
  });

  it("never throws on a single broken post", () => {
    expect(mapGridPost({ id: {}, stats: "bad" })).not.toBeNull();
    expect(mapGridPost(undefined)).toBeNull();
  });
});

describe("parseSemanticAvailable", () => {
  it("reads the flag", () => {
    expect(parseSemanticAvailable({ semanticAvailable: true })).toBe(true);
    expect(parseSemanticAvailable({ semanticAvailable: false })).toBe(false);
  });

  it("returns null when the field is absent or not a boolean", () => {
    expect(parseSemanticAvailable({})).toBeNull();
    expect(parseSemanticAvailable({ semanticAvailable: "yes" })).toBeNull();
    expect(parseSemanticAvailable(null)).toBeNull();
  });
});

describe("semantic probe cache", () => {
  function fakeStorage(initial?: string): KeyValueStorage & { value: string | null } {
    const store = {
      value: initial ?? null,
      getItem(key: string) {
        return key === SEMANTIC_AVAILABILITY_STORAGE_KEY ? store.value : null;
      },
      setItem(key: string, value: string) {
        if (key === SEMANTIC_AVAILABILITY_STORAGE_KEY) store.value = value;
      },
    };
    return store;
  }

  it("round-trips a cached answer", () => {
    const storage = fakeStorage();
    expect(readCachedSemanticAvailability(storage)).toBeNull();

    cacheSemanticAvailability(true, storage);
    expect(readCachedSemanticAvailability(storage)).toBe(true);

    cacheSemanticAvailability(false, storage);
    expect(readCachedSemanticAvailability(storage)).toBe(false);
  });

  it("ignores unknown stored values", () => {
    expect(readCachedSemanticAvailability(fakeStorage("maybe"))).toBeNull();
  });

  it("is a no-op without storage (SSR / private mode)", () => {
    expect(readCachedSemanticAvailability(null)).toBeNull();
    expect(() => cacheSemanticAvailability(true, null)).not.toThrow();
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hydrateSemanticCards,
  selectSemanticHitIds,
  semanticImageUrlFor,
  type RelatedCandidate,
} from "@/app/posts/components/RelatedPosts";

/**
 * Pure-logic coverage for the semantic "related posts" stage in
 * `loadRelatedPosts` (CLIP/Qdrant). The DB orchestration itself is not
 * exercised here (no Mongo in the unit suite); these helpers are the part
 * that decides order, base-post exclusion and access re-filtering.
 */

const ORIGINAL_PUBLIC_URL = process.env.PUBLIC_URL;

beforeEach(() => {
  process.env.PUBLIC_URL = "https://f0ck.org";
});

afterEach(() => {
  if (ORIGINAL_PUBLIC_URL === undefined) {
    delete process.env.PUBLIC_URL;
  } else {
    process.env.PUBLIC_URL = ORIGINAL_PUBLIC_URL;
  }
});

describe("selectSemanticHitIds", () => {
  it("orders by score descending, stable for equal scores", () => {
    const hits = [
      { postId: 11, score: 0.5 },
      { postId: 12, score: 0.9 },
      { postId: 13, score: 0.9 },
      { postId: 14, score: 0.1 },
    ];
    expect(selectSemanticHitIds(hits, null, 10)).toEqual([12, 13, 11, 14]);
  });

  it("removes the base post itself (its own nearest neighbour)", () => {
    const hits = [
      { postId: 42, score: 1 },
      { postId: 7, score: 0.8 },
    ];
    expect(selectSemanticHitIds(hits, 42, 10)).toEqual([7]);
  });

  it("deduplicates post ids, keeping the best-scored occurrence", () => {
    const hits = [
      { postId: 7, score: 0.2 },
      { postId: 8, score: 0.6 },
      { postId: 7, score: 0.95 },
    ];
    expect(selectSemanticHitIds(hits, null, 10)).toEqual([7, 8]);
  });

  it("drops invalid post ids", () => {
    const hits = [
      { postId: 0, score: 0.99 },
      { postId: -3, score: 0.98 },
      { postId: Number.NaN, score: 0.97 },
      { postId: 4.5, score: 0.96 },
      { postId: 9, score: 0.1 },
    ];
    expect(selectSemanticHitIds(hits, null, 10)).toEqual([9]);
  });

  it("respects the limit", () => {
    const hits = [
      { postId: 1, score: 0.9 },
      { postId: 2, score: 0.8 },
      { postId: 3, score: 0.7 },
    ];
    expect(selectSemanticHitIds(hits, null, 2)).toEqual([1, 2]);
  });

  it("returns [] for null/undefined/empty hits and non-positive limits", () => {
    expect(selectSemanticHitIds(null, 1, 6)).toEqual([]);
    expect(selectSemanticHitIds(undefined, 1, 6)).toEqual([]);
    expect(selectSemanticHitIds([], 1, 6)).toEqual([]);
    expect(selectSemanticHitIds([{ postId: 2, score: 1 }], 1, 0)).toEqual([]);
    expect(selectSemanticHitIds([{ postId: 2, score: 1 }], 1, -1)).toEqual([]);
  });
});

describe("semanticImageUrlFor", () => {
  it("uses the absolutized thumbnail for image posts", () => {
    expect(
      semanticImageUrlFor({
        imageUrl: "/uploads/original/a.jpg",
        thumbnailUrl: "/uploads/thumbnails/t.jpg",
      }),
    ).toBe("https://f0ck.org/uploads/thumbnails/t.jpg");
  });

  it("uses the poster thumbnail for video posts", () => {
    expect(
      semanticImageUrlFor({
        imageUrl: "/uploads/original/a.mp4",
        thumbnailUrl: "/uploads/thumbnails/t.jpg",
        meta: { isVideo: true },
      }),
    ).toBe("https://f0ck.org/uploads/thumbnails/t.jpg");
  });

  it("returns null for a video without a thumbnail (never embeds an MP4)", () => {
    expect(
      semanticImageUrlFor({
        imageUrl: "/uploads/original/a.mp4",
        meta: { isVideo: true },
      }),
    ).toBeNull();
  });

  it("keeps absolute URLs and falls back to the original image", () => {
    expect(
      semanticImageUrlFor({ imageUrl: "https://cdn.example/a.png" }),
    ).toBe("https://cdn.example/a.png");
    expect(
      semanticImageUrlFor({ imageUrl: "/uploads/original/a.jpg" }),
    ).toBe("https://f0ck.org/uploads/original/a.jpg");
  });

  it("returns null for relative paths without PUBLIC_URL", () => {
    delete process.env.PUBLIC_URL;
    expect(
      semanticImageUrlFor({ imageUrl: "/uploads/original/a.jpg" }),
    ).toBeNull();
  });
});

function candidate(
  overrides: Partial<RelatedCandidate>,
): RelatedCandidate {
  return {
    id: 1,
    title: "A post",
    imageUrl: "/uploads/original/a.jpg",
    thumbnailUrl: "/uploads/thumbnails/a.jpg",
    contentRating: "safe",
    stats: { likes: 3, comments: 2 },
    ...overrides,
  };
}

describe("hydrateSemanticCards", () => {
  it("restores vector-score order regardless of document order", () => {
    const docs = [
      candidate({ id: 30, title: "Third" }),
      candidate({ id: 10, title: "First" }),
      candidate({ id: 20, title: "Second" }),
    ];
    const cards = hydrateSemanticCards(docs, [10, 20, 30], ["safe"]);
    expect(cards.map((card) => card.id)).toEqual(["10", "20", "30"]);
    expect(cards.map((card) => card.title)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
  });

  it("drops ads and unreadable ratings even if a stale vector still points at them", () => {
    const docs = [
      candidate({ id: 1, isAd: true }),
      candidate({ id: 2, contentRating: "unsafe" }),
      candidate({ id: 3, contentRating: "sketchy" }),
      candidate({ id: 4 }),
    ];
    const cards = hydrateSemanticCards(docs, [1, 2, 3, 4], ["safe"]);
    expect(cards.map((card) => card.id)).toEqual(["4"]);
  });

  it("keeps sketchy when the caller may read it", () => {
    const docs = [candidate({ id: 5, contentRating: "sketchy" })];
    const cards = hydrateSemanticCards(docs, [5], ["safe", "sketchy"]);
    expect(cards.map((card) => card.id)).toEqual(["5"]);
    expect(cards[0].contentRating).toBe("sketchy");
  });

  it("excludes the base post by canonical id and deduplicates cards", () => {
    const docs = [
      candidate({ id: 42, title: "Base itself" }),
      candidate({ id: 8, title: "Neighbour" }),
    ];
    const cards = hydrateSemanticCards(docs, [42, 8, 8], ["safe"], "42");
    expect(cards.map((card) => card.id)).toEqual(["8"]);
  });

  it("skips stale vectors (no document) and documents without a canonical id", () => {
    const docs = [
      candidate({ id: undefined, numericId: null }),
      candidate({ id: 12 }),
    ];
    const cards = hydrateSemanticCards(docs, [99, 12], ["safe"]);
    expect(cards.map((card) => card.id)).toEqual(["12"]);
  });

  it("matches legacy numericId-only documents by their vector id", () => {
    const docs = [candidate({ id: undefined, numericId: 21 })];
    const cards = hydrateSemanticCards(docs, [21], ["safe"]);
    expect(cards.map((card) => card.id)).toEqual(["21"]);
  });

  it("normalizes a missing rating to safe (readable) and falls back thumbnail -> image", () => {
    const docs = [
      candidate({
        id: 6,
        contentRating: undefined,
        thumbnailUrl: undefined,
      }),
    ];
    const cards = hydrateSemanticCards(docs, [6], ["safe"]);
    expect(cards).toHaveLength(1);
    expect(cards[0].contentRating).toBe("safe");
    expect(cards[0].thumbnailUrl).toBe("/uploads/original/a.jpg");
  });

  it("returns [] when nothing is readable or nothing was ordered", () => {
    const docs = [candidate({ id: 6 })];
    expect(hydrateSemanticCards(docs, [6], [])).toEqual([]);
    expect(hydrateSemanticCards(docs, [], ["safe"])).toEqual([]);
    expect(hydrateSemanticCards(null, [6], ["safe"])).toEqual([]);
  });
});

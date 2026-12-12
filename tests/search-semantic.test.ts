import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  absoluteMediaUrl,
  backfillPost,
  deletePostVector,
  isSemanticSearchEnabled,
  mediaTypeOfPost,
  postVectorId,
  searchPostIds,
  semanticSearchStatus,
  upsertPostVector,
} from "@/lib/embeddings";
import { resetCollectionState } from "@/lib/embeddings/qdrant";
import { resetWarnOnce } from "@/lib/embeddings/log";

/**
 * Semantic search must be strictly optional: with nothing configured it is a
 * no-op, and every sidecar failure (unreachable, timeout, malformed reply) has
 * to return null so `/api/search` can fall back to Mongo instead of a 500.
 */

const QDRANT = "http://qdrant.test:6333";
const CLIP = "http://clip.test:9000";

function jsonResponse(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  } as unknown as Response;
}

function timeoutError() {
  return Object.assign(new Error("The operation was aborted due to timeout"), {
    name: "TimeoutError",
  });
}

function configure() {
  vi.stubEnv("QDRANT_URL", QDRANT);
  vi.stubEnv("SEARCH_EMBEDDINGS_URL", CLIP);
  vi.stubEnv("QDRANT_COLLECTION", "f0ck_posts");
  vi.stubEnv("PUBLIC_URL", "https://f0ck.org");
  vi.stubEnv("SEARCH_SEMANTIC_DISABLED", "");
  vi.stubEnv("QDRANT_API_KEY", "");
  vi.stubEnv("SEARCH_EMBEDDINGS_TOKEN", "");
}

beforeEach(() => {
  configure();
  resetCollectionState();
  resetWarnOnce();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetCollectionState();
  resetWarnOnce();
});

describe("isSemanticSearchEnabled", () => {
  it("is off without configuration and never touches the network", async () => {
    vi.stubEnv("QDRANT_URL", "");
    vi.stubEnv("SEARCH_EMBEDDINGS_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(isSemanticSearchEnabled()).toBe(false);
    expect(await searchPostIds("cats", { limit: 5 })).toBeNull();
    expect(await upsertPostVector({ id: 1, imageUrl: "/uploads/a.jpg" })).toBe(
      false,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("needs both services", () => {
    vi.stubEnv("QDRANT_URL", "");
    expect(isSemanticSearchEnabled()).toBe(false);
    vi.stubEnv("QDRANT_URL", QDRANT);
    expect(isSemanticSearchEnabled()).toBe(true);
  });

  it("honours the emergency switch", () => {
    vi.stubEnv("SEARCH_SEMANTIC_DISABLED", "true");
    expect(isSemanticSearchEnabled()).toBe(false);
    expect(semanticSearchStatus().enabled).toBe(false);
  });

  it("reports configuration without leaking the token", () => {
    const status = semanticSearchStatus();
    expect(status).toMatchObject({
      enabled: true,
      embeddingsConfigured: true,
      qdrantConfigured: true,
      collection: "f0ck_posts",
      embeddingsHost: "clip.test:9000",
    });
    expect(JSON.stringify(status)).not.toContain("token");
  });
});

describe("searchPostIds", () => {
  it("embeds the query and returns hits in vector order", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (String(url).endsWith("/embed")) {
        return jsonResponse({ embedding: [0.1, 0.2, 0.3] });
      }
      return jsonResponse({
        result: [
          {
            id: 12,
            score: 0.91,
            payload: { postId: 12, rating: "safe", mediaType: "image" },
          },
          { id: 4, score: 0.8, payload: { postId: 4 } },
        ],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const hits = await searchPostIds("cats", {
      limit: 5,
      filter: { ratings: ["safe", "sketchy"], mediaType: "image" },
    });

    expect(hits).toEqual([
      { postId: 12, score: 0.91 },
      { postId: 4, score: 0.8 },
    ]);

    expect(String(fetchMock.mock.calls[0][0])).toBe(`${CLIP}/embed`);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      text: "cats",
    });

    expect(String(fetchMock.mock.calls[1][0])).toBe(
      `${QDRANT}/collections/f0ck_posts/points/search`,
    );
    const searchBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(searchBody.vector).toEqual([0.1, 0.2, 0.3]);
    expect(searchBody.limit).toBe(5);
    expect(searchBody.with_payload).toBe(true);
    expect(searchBody.filter).toEqual({
      must: [
        { key: "rating", match: { any: ["safe", "sketchy"] } },
        { key: "mediaType", match: { value: "image" } },
      ],
    });
  });

  it("sends no filter when the caller passes none", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      String(url).endsWith("/embed")
        ? jsonResponse({ embedding: [1, 2] })
        : jsonResponse({ result: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPostIds("cats", { limit: 3 })).toEqual([]);
    const searchBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(searchBody.filter).toBeUndefined();
  });

  it("ignores an empty query", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPostIds("   ", { limit: 3 })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back when the embedding is malformed", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ embedding: ["not", "a", "number"] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPostIds("cats", { limit: 3 })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back when the embedding service errors", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: "boom" }, { ok: false, status: 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPostIds("cats", { limit: 3 })).toBeNull();
  });

  it("falls back when the search reply is malformed", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).endsWith("/embed")
        ? jsonResponse({ embedding: [0.5] })
        : jsonResponse({ result: { unexpected: true } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPostIds("cats", { limit: 3 })).toBeNull();
  });

  it("falls back on a timeout and logs the condition once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => {
      throw timeoutError();
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(await searchPostIds("cats", { limit: 3 })).toBeNull();
    expect(await searchPostIds("dogs", { limit: 3 })).toBeNull();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("timed out");
  });
});

describe("upsertPostVector", () => {
  const post = {
    id: 7,
    imageUrl: "/uploads/original/a.jpg",
    contentRating: "unsafe",
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    meta: { format: "gif" },
  };

  it("creates the collection lazily, then upserts payload + vector", async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const fetchMock = vi.fn(
      async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          method: init?.method,
          body: init?.body ? String(init.body) : undefined,
        });
        if (String(url).endsWith("/embed")) {
          return jsonResponse({ embedding: [0.25, 0.5] });
        }
        if (init?.method === "PUT" && /\/collections\/[^/]+$/.test(String(url))) {
          return jsonResponse({ result: true });
        }
        return jsonResponse({ result: { status: "completed" } });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await upsertPostVector(post)).toBe(true);

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${CLIP}/embed`,
      `PUT ${QDRANT}/collections/f0ck_posts`,
      `PUT ${QDRANT}/collections/f0ck_posts/points?wait=false`,
    ]);

    expect(JSON.parse(String(calls[1].body))).toEqual({
      vectors: { size: 2, distance: "Cosine" },
    });

    const points = JSON.parse(String(calls[2].body));
    expect(points.points).toHaveLength(1);
    expect(points.points[0]).toEqual({
      id: 7,
      vector: [0.25, 0.5],
      payload: {
        postId: 7,
        rating: "unsafe",
        mediaType: "gif",
        createdAt: "2026-01-02T03:04:05.000Z",
      },
    });

    // Second call reuses the cached collection (no second PUT /collections).
    await upsertPostVector(post);
    const collectionPuts = calls.filter(
      (call) =>
        call.method === "PUT" && /\/collections\/[^/]+$/.test(call.url),
    );
    expect(collectionPuts).toHaveLength(1);
  });

  it("skips posts without a resolvable public image URL", async () => {
    vi.stubEnv("PUBLIC_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(await upsertPostVector({ id: 3, imageUrl: "/uploads/a.jpg" })).toBe(
      false,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails softly when the collection exists with another vector size", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(
      async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/embed")) {
          return jsonResponse({ embedding: [1, 2, 3] });
        }
        if (init?.method === "PUT") {
          return jsonResponse({ status: { error: "already exists" } }, { ok: false, status: 409 });
        }
        return jsonResponse({
          result: { config: { params: { vectors: { size: 512 } } } },
        });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await upsertPostVector(post)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("re-index required");
  });
});

describe("deletePostVector / backfillPost", () => {
  it("deletes by numeric post id", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ result: {} }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await deletePostVector(42)).toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `${QDRANT}/collections/f0ck_posts/points/delete?wait=false`,
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      points: [42],
    });
  });

  it("skips an already indexed post (idempotent backfill)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ result: [{ id: 7 }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await backfillPost({ id: 7, imageUrl: "/uploads/a.jpg" })).toBe(
      "skipped",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `${QDRANT}/collections/f0ck_posts/points`,
    );
  });

  it("re-embeds when forced", async () => {
    const fetchMock = vi.fn(
      async (url: string, init?: RequestInit) => {
        if (String(url).endsWith("/embed")) {
          return jsonResponse({ embedding: [0.5, 0.5] });
        }
        if (init?.method === "PUT" && /\/collections\/[^/]+$/.test(String(url))) {
          return jsonResponse({ result: true });
        }
        return jsonResponse({ result: { status: "completed" } });
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(
      await backfillPost(
        { id: 7, imageUrl: "/uploads/a.jpg" },
        { force: true },
      ),
    ).toBe("indexed");
  });
});

describe("helpers", () => {
  it("derives the media type like the listing does", () => {
    expect(mediaTypeOfPost({ meta: { isVideo: true } })).toBe("video");
    expect(mediaTypeOfPost({ meta: { format: "gif" } })).toBe("gif");
    expect(mediaTypeOfPost({ meta: { format: "jpeg" } })).toBe("image");
    expect(mediaTypeOfPost({})).toBe("image");
  });

  it("resolves numeric vector ids and absolutizes stored paths", () => {
    expect(postVectorId({ id: 12 })).toBe(12);
    expect(postVectorId({ numericId: "12" })).toBe(12);
    expect(postVectorId({ id: 0 })).toBeNull();
    expect(postVectorId({ id: "abc" })).toBeNull();

    expect(absoluteMediaUrl("/uploads/a.jpg", "https://f0ck.org")).toBe(
      "https://f0ck.org/uploads/a.jpg",
    );
    expect(absoluteMediaUrl("https://cdn.example/a.jpg", null)).toBe(
      "https://cdn.example/a.jpg",
    );
    expect(absoluteMediaUrl("//evil.example/a.jpg", "https://f0ck.org")).toBeNull();
    expect(absoluteMediaUrl("/uploads/a.jpg", null)).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Route-level checks for GET /api/search: the response contract the UI codes
 * against, the access filters it must apply, and the promise that a broken
 * sidecar degrades to text search instead of a 5xx.
 */

const state = vi.hoisted(() => ({
  session: null as any,
  posts: [] as any[],
  filters: [] as any[],
  countFilters: [] as any[],
}));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () => state.session),
}));

vi.mock("@/lib/api-key-auth", () => ({
  validateApiKey: vi.fn(async () => ({ authenticated: false })),
  addRateLimitHeaders: (response: unknown) => response,
}));

vi.mock("@/lib/db/mongodb", () => ({
  default: vi.fn(async () => undefined),
}));

vi.mock("@/lib/premium-access", () => ({
  isPremiumUser: vi.fn(async () => false),
}));

function makeQuery<T>(result: T) {
  const query: any = Promise.resolve(result);
  query.populate = () => query;
  query.select = () => query;
  query.sort = () => query;
  query.skip = () => query;
  query.limit = () => query;
  query.lean = () => Promise.resolve(result);
  query.exec = () => Promise.resolve(result);
  return query;
}

vi.mock("@/models/Post", () => ({
  default: {
    find: vi.fn((filter: any) => {
      state.filters.push(filter);
      return makeQuery(state.posts);
    }),
    countDocuments: vi.fn(async (filter: any) => {
      state.countFilters.push(filter);
      return state.posts.length;
    }),
    findOne: vi.fn(() => makeQuery(null)),
  },
}));

vi.mock("@/models/User", () => ({
  default: {
    find: vi.fn(() => makeQuery([])),
  },
}));

import { GET } from "@/app/api/search/route";

function request(query: string, ip = "203.0.113.10") {
  return new NextRequest(`http://localhost/api/search?${query}`, {
    headers: { "cf-connecting-ip": ip },
  });
}

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  state.session = null;
  state.posts = [];
  state.filters = [];
  state.countFilters = [];
  vi.stubEnv("QDRANT_URL", "");
  vi.stubEnv("SEARCH_EMBEDDINGS_URL", "");
  vi.stubEnv("SEARCH_SEMANTIC_DISABLED", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /api/search — text mode", () => {
  it("returns the documented response shape", async () => {
    state.posts = [
      {
        id: 5,
        title: "Cats",
        imageUrl: "/uploads/original/a.jpg",
        thumbnailUrl: "/uploads/thumbs/a.jpg",
        stats: { likes: 3, comments: 1, favorites: 0 },
        contentRating: "safe",
        tags: ["cats"],
        meta: { format: "jpeg", isVideo: false },
        author: { username: "alice", role: "user" },
      },
    ];

    const response = await GET(request("q=cats&page=1&limit=24"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      total: 1,
      page: 1,
      totalPages: 1,
      mode: "text",
      limit: 24,
      semanticAvailable: false,
    });
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0]).toMatchObject({
      id: 5,
      title: "Cats",
      mediaType: "image",
      contentRating: "safe",
      likes: 3,
      tags: ["cats"],
    });
    expect(body.posts[0].author.username).toBe("alice");
  });

  it("applies the filters to the Mongo query", async () => {
    await GET(
      request(
        "q=cats&type=video&tag=Big%20Cats&sort=most_liked&dateFrom=2026-01-01&dateTo=2026-01-31",
      ),
    );

    const filter = state.filters[0];
    expect(filter.isAd).toEqual({ $ne: true });
    expect(filter["meta.isVideo"]).toBe(true);
    expect(filter.tags).toEqual({ $all: ["big_cats"] });
    expect(filter.createdAt).toEqual({
      $gte: new Date("2026-01-01T00:00:00.000Z"),
      $lte: new Date("2026-01-31T23:59:59.999Z"),
    });
    // Anonymous caller → only the public ratings.
    expect(filter.contentRating).toEqual({ $in: ["safe", "sketchy"] });
  });

  it("never returns restricted content for an anonymous caller", async () => {
    await GET(request("rating=unsafe"));

    expect(state.filters[0].contentRating).toEqual({ $in: [] });
  });

  it("lets a session read unsafe content when it asks for it", async () => {
    state.session = { user: { id: "u1", username: "alice", role: "moderator" } };

    await GET(request("rating=unsafe"));

    expect(state.filters[0].contentRating).toEqual({ $in: ["unsafe"] });
  });

  it("rate limits at 30 requests per minute per IP", async () => {
    const ip = "198.51.100.44";
    const statuses: number[] = [];
    for (let i = 0; i < 31; i += 1) {
      const response = await GET(request("q=cats", ip));
      statuses.push(response.status);
    }

    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});

describe("GET /api/search — semantic mode", () => {
  it("preserves the vector order and attaches scores", async () => {
    vi.stubEnv("QDRANT_URL", "http://qdrant.test:6333");
    vi.stubEnv("SEARCH_EMBEDDINGS_URL", "http://clip.test:9000");

    state.posts = [
      { id: 9, title: "Dogs", author: { username: "bob" }, meta: {} },
      { id: 3, title: "Cats", author: { username: "alice" }, meta: {} },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, _init?: RequestInit) =>
        String(url).endsWith("/embed")
          ? jsonResponse({ embedding: [0.1, 0.2] })
          : jsonResponse({
              result: [
                { id: 3, score: 0.9, payload: { postId: 3 } },
                { id: 9, score: 0.7, payload: { postId: 9 } },
              ],
            }),
      ),
    );

    const response = await GET(request("q=fluffy+animals"));
    const body = await response.json();

    expect(body.mode).toBe("semantic");
    expect(body.semanticAvailable).toBe(true);
    expect(body.total).toBe(2);
    expect(body.posts.map((post: any) => post.id)).toEqual([3, 9]);
    expect(body.posts.map((post: any) => post.score)).toEqual([0.9, 0.7]);
  });

  it("falls back to text search when the sidecar is down", async () => {
    vi.stubEnv("QDRANT_URL", "http://qdrant.test:6333");
    vi.stubEnv("SEARCH_EMBEDDINGS_URL", "http://clip.test:9000");
    vi.spyOn(console, "warn").mockImplementation(() => {});

    state.posts = [{ id: 1, title: "Cats", meta: {} }];

    const fetchMock = vi.fn(async () => {
      throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await GET(request("q=cats"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.mode).toBe("text");
    expect(body.semanticAvailable).toBe(true);
    expect(body.posts).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not call the sidecar without a text query", async () => {
    vi.stubEnv("QDRANT_URL", "http://qdrant.test:6333");
    vi.stubEnv("SEARCH_EMBEDDINGS_URL", "http://clip.test:9000");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const body = await (await GET(request("type=gif"))).json();

    expect(body.mode).toBe("text");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

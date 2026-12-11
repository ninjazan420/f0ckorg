import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Content-rating access matrix (operator policy):
 *
 *   READ (src/lib/content-access.ts → readableRatings/canReadRating)
 *     safe     → anonymous OK
 *     sketchy  → anonymous OK (public + indexable; the 18+ dialog is a
 *                client-side confirmation, not an access gate)
 *     unsafe   → session or API key required
 *
 *   WRITE (writableRatings/canWriteRating — unchanged)
 *     safe     → anonymous OK
 *     sketchy  → session, full-scope API key, or the 18+ age cookie
 *     unsafe   → session or full-scope API key required
 *
 * The rules are enforced server-side in src/lib/content-access.ts and applied
 * by the posts/pools/comments routes. These tests pin the full
 * anonymous × session × api-key matrix so a regression cannot silently
 * re-open `unsafe` to the public or drop the write verification.
 */

// ---------------------------------------------------------------------------
// Shared, controllable mock state
// ---------------------------------------------------------------------------
const state = vi.hoisted(() => ({
  session: null as any,
  apiKeyResult: null as any,
  posts: [] as any[],
  pools: [] as any[],
  commentSaved: [] as any[],
}));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () => state.session),
}));

vi.mock("@/lib/api-key-auth", () => ({
  validateApiKey: vi.fn(async () => state.apiKeyResult),
  addRateLimitHeaders: (response: unknown) => response,
}));

vi.mock("@/lib/db/mongodb", () => ({
  default: vi.fn(async () => undefined),
}));

vi.mock("@/lib/services/notificationService", () => ({
  NotificationService: {
    notifyTagUpdate: vi.fn(async () => undefined),
    notifyNewComment: vi.fn(async () => undefined),
    notifyCommentReply: vi.fn(async () => undefined),
    notifyPostLike: vi.fn(async () => undefined),
    notifyPostFavorite: vi.fn(async () => undefined),
  },
}));

vi.mock("@/lib/services/commentStatsService", () => ({
  CommentStatsService: {
    updateUserCommentStats: vi.fn(async () => undefined),
    updatePostCommentStats: vi.fn(async () => undefined),
    updateStatsAfterCommentDeletion: vi.fn(async () => undefined),
  },
}));

vi.mock("isomorphic-dompurify", () => ({
  default: { sanitize: (input: string) => input },
}));

// ---------------------------------------------------------------------------
// Chainable mongoose query stub
// ---------------------------------------------------------------------------
function makeQuery<T>(result: T) {
  const query: any = Promise.resolve(result);
  query.populate = () => query;
  query.select = () => query;
  query.sort = () => query;
  query.skip = () => query;
  query.limit = () => query;
  query.lean = () => Promise.resolve(result);
  query.exec = () => Promise.resolve(result);
  query.distinct = () => Promise.resolve([]);
  return query;
}

function makeModel(docs: any[]) {
  return {
    find: vi.fn(() => makeQuery(docs)),
    findOne: vi.fn(() => makeQuery(docs[0] ?? null)),
    findById: vi.fn(() => makeQuery(docs[0] ?? null)),
    countDocuments: vi.fn(async () => docs.length),
    aggregate: vi.fn(async () => []),
    exists: vi.fn(async () => true),
    create: vi.fn(async (doc: any) => {
      const created = { _id: "aaaaaaaaaaaaaaaaaaaaaaaa", ...doc };
      docs.push(created);
      return created;
    }),
    findByIdAndUpdate: vi.fn(async () => null),
    findOneAndUpdate: vi.fn(async () => null),
    updateOne: vi.fn(async () => ({ acknowledged: true })),
    updateMany: vi.fn(async () => ({ acknowledged: true })),
    findByIdAndDelete: vi.fn(async () => null),
  };
}

vi.mock("@/models/User", () => ({
  default: makeModel([]),
}));
vi.mock("@/models/Post", () => ({
  default: makeModel([]),
}));
vi.mock("@/models/Pool", () => ({
  default: makeModel([]),
}));
vi.mock("@/models/Tag", () => ({
  default: makeModel([]),
}));
vi.mock("@/models/Comment", () => {
  const chain = () =>
    makeQuery({
      _id: "cccccccccccccccccccccccc",
      content: "nice",
      post: {
        _id: "abcdefabcdefabcdefabcdef",
        id: 42,
        numericId: 42,
        contentRating: "safe",
      },
      toObject() {
        return { ...this };
      },
    });

  class Comment {
    doc: any;
    constructor(doc: any) {
      this.doc = doc;
    }
    async save() {
      const stored = { ...this.doc, _id: "cccccccccccccccccccccccc" };
      state.commentSaved.push(stored);
      return stored;
    }
    toObject() {
      return { ...this.doc };
    }
  }
  Object.assign(Comment, {
    ...makeModel([]),
    find: vi.fn(() => chain()),
    findById: vi.fn(() => chain()),
  });
  return { default: Comment };
});

// Route modules are imported *after* the mocks above are registered.
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { GET as postsListGET, POST as postsListPOST } from "@/app/api/posts/route";
import { GET as postDetailGET } from "@/app/api/posts/[id]/route";
import { GET as poolsListGET } from "@/app/api/pools/route";
import { GET as poolDetailGET } from "@/app/api/pools/[id]/route";
import { POST as commentsPOST } from "@/app/api/comments/route";
import { POST as batchStatsPOST } from "@/app/api/posts/batch-stats/route";
import { POST as updateStatsPOST } from "@/app/api/posts/[id]/updateStats/route";
import {
  CONTENT_RATINGS,
  isRestrictedRating,
  isContentRating,
  normalizeContentRating,
  restrictedRatingsIn,
  validRatingsIn,
  readableRatings,
  writableRatings,
  canReadRating,
  canWriteRating,
  resolveContentAccess,
  type ContentAccessIdentity,
} from "@/lib/content-access";

import Post from "@/models/Post";
import Pool from "@/models/Pool";
import User from "@/models/User";
import { validateApiKey } from "@/lib/api-key-auth";

const API_KEY_USER_ID = "dddddddddddddddddddddddd";
const SESSION_USER_ID = "eeeeeeeeeeeeeeeeeeeeeeee";

let ipCounter = 0;
function nextIp(): string {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

function makeRequest(path: string, ip = nextIp()): Request {
  return new Request(`http://localhost${path}`, {
    headers: state.apiKeyResult
      ? { "x-forwarded-for": ip, "x-api-key": "f0ck_test" }
      : { "x-forwarded-for": ip },
  });
}

function makeSession(role = "user") {
  return {
    user: {
      id: SESSION_USER_ID,
      username: "viewer",
      role,
      name: "Viewer",
      email: "viewer@example.com",
    },
    expires: new Date(Date.now() + 60_000).toISOString(),
  };
}

function makeApiKeyAuth(role = "user", scope: "read" | "full" = "full") {
  return {
    authenticated: true,
    userId: API_KEY_USER_ID,
    role,
    scope,
    tier: "pro",
    rateLimit: 1000,
  };
}

const postDoc = (rating: string) => ({
  _id: "abcdefabcdefabcdefabcdef",
  id: 42,
  numericId: 42,
  title: "Test post",
  description: "",
  contentRating: rating,
  tags: [],
  author: {
    _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
    username: "uploader",
    avatar: null,
    role: "user",
  },
  createdAt: new Date(),
  stats: {},
  hasCommentsDisabled: false,
  isPinned: false,
  isAd: false,
  toObject() {
    return { ...this };
  },
});

const poolDoc = (rating: string) => ({
  _id: "abcdefabcdefabcdefabcdef",
  name: "Test pool",
  description: "",
  contentRating: rating,
  isPublic: true,
  posts: [],
  contributors: [],
  creator: { _id: "bbbbbbbbbbbbbbbbbbbbbbbb", username: "uploader" },
  stats: { views: 0 },
  createdAt: new Date(),
  updatedAt: new Date(),
});

beforeEach(() => {
  // Routes that reach for `mongoose.model("Post")` (comments) get the mocked
  // Post model instead of touching the (unregistered) real schema registry.
  vi.spyOn(mongoose, "model").mockImplementation(((name: string) =>
    name === "Post" ? (Post as any) : ({} as any)) as never);

  state.session = null;
  state.apiKeyResult = null;
  state.posts = [];
  state.pools = [];
  state.commentSaved = [];
  vi.mocked(validateApiKey).mockClear();
  (Post.find as any).mockClear();
  (Post.findOne as any).mockClear();
  (Post.countDocuments as any).mockClear();
  (Pool.find as any).mockClear();
  (Pool.countDocuments as any).mockClear();
  (Pool.findById as any).mockClear();
  (User.find as any).mockClear();
});

// ===========================================================================
// Pure helpers
// ===========================================================================
describe("content-access helpers", () => {
  it("classifies ratings", () => {
    expect(isContentRating("safe")).toBe(true);
    expect(isContentRating("sketchy")).toBe(true);
    expect(isContentRating("unsafe")).toBe(true);
    expect(isContentRating("nsfw")).toBe(false);
    expect(isContentRating(undefined)).toBe(false);

    expect(isRestrictedRating("safe")).toBe(false);
    expect(isRestrictedRating("sketchy")).toBe(true);
    expect(isRestrictedRating("unsafe")).toBe(true);
    expect(isRestrictedRating("garbage")).toBe(false);
    expect(isRestrictedRating(null)).toBe(false);
  });

  it("normalizes unknown ratings to safe (fail-safe, never leaks restricted)", () => {
    expect(normalizeContentRating("unsafe")).toBe("unsafe");
    expect(normalizeContentRating("nsfw")).toBe("safe");
    expect(normalizeContentRating(undefined)).toBe("safe");
    expect(normalizeContentRating(null)).toBe("safe");
  });

  it("splits raw rating lists into valid / restricted parts", () => {
    expect(validRatingsIn(["safe", "nsfw", "unsafe", "", null])).toEqual([
      "safe",
      "unsafe",
    ]);
    expect(restrictedRatingsIn(["safe", "sketchy", "junk"])).toEqual([
      "sketchy",
    ]);
    expect(CONTENT_RATINGS).toEqual(["safe", "sketchy", "unsafe"]);
  });

  it("read matrix: sketchy is public, unsafe stays session-only", () => {
    const anonymous = (
      extra: Partial<ContentAccessIdentity> = {},
    ): ContentAccessIdentity => ({
      authenticated: false,
      userId: null,
      role: null,
      source: "none",
      ageVerified: false,
      ...extra,
    });
    const session = (): ContentAccessIdentity => ({
      authenticated: true,
      userId: SESSION_USER_ID,
      role: "user",
      source: "session",
      ageVerified: false,
    });
    const apiKey = (): ContentAccessIdentity => ({
      authenticated: true,
      userId: API_KEY_USER_ID,
      role: "user",
      source: "api-key",
      ageVerified: false,
      apiKeyScope: "full",
    });

    // Reads: age cookie changes nothing any more.
    expect(readableRatings(anonymous())).toEqual(["safe", "sketchy"]);
    expect(readableRatings(anonymous({ ageVerified: true }))).toEqual([
      "safe",
      "sketchy",
    ]);
    expect(readableRatings(session())).toEqual([...CONTENT_RATINGS]);
    expect(readableRatings(apiKey())).toEqual([...CONTENT_RATINGS]);

    expect(canReadRating(anonymous(), "safe")).toBe(true);
    expect(canReadRating(anonymous(), "sketchy")).toBe(true);
    expect(canReadRating(anonymous(), "unsafe")).toBe(false);

    // Writes: unchanged — sketchy still needs the 18+ verification.
    expect(writableRatings(anonymous())).toEqual(["safe"]);
    expect(writableRatings(anonymous({ ageVerified: true }))).toEqual([
      "safe",
      "sketchy",
    ]);
    expect(canWriteRating(anonymous(), "sketchy")).toBe(false);
    expect(canWriteRating(anonymous({ ageVerified: true }), "sketchy")).toBe(
      true,
    );
    expect(canWriteRating(anonymous({ ageVerified: true }), "unsafe")).toBe(
      false,
    );
    expect(canWriteRating(apiKey(), "unsafe")).toBe(true);
  });
});

// ===========================================================================
// Identity resolution: anonymous / session / API key
// ===========================================================================
describe("resolveContentAccess", () => {
  it("reports anonymous when neither cookie nor key is present", async () => {
    const access = await resolveContentAccess(makeRequest("/api/posts"));
    expect(access.authenticated).toBe(false);
    expect(access.source).toBe("none");
    expect(access.userId).toBeNull();
  });

  it("prefers the session when a cookie is present", async () => {
    state.session = makeSession("moderator");
    const access = await resolveContentAccess(makeRequest("/api/posts"));
    expect(access).toMatchObject({
      authenticated: true,
      source: "session",
      userId: SESSION_USER_ID,
      role: "moderator",
    });
    expect(validateApiKey).not.toHaveBeenCalled();
  });

  it("falls back to a valid API key without a session", async () => {
    state.apiKeyResult = makeApiKeyAuth("user", "full");
    const req = new Request("http://localhost/api/posts", {
      headers: { "x-api-key": "f0ck_test" },
    });
    const access = await resolveContentAccess(req);
    expect(access).toMatchObject({
      authenticated: true,
      source: "api-key",
      userId: API_KEY_USER_ID,
      role: "user",
      apiKeyScope: "full",
    });
  });

  it("rejects a read-scope API key on write endpoints", async () => {
    state.apiKeyResult = makeApiKeyAuth("user", "read");
    const req = new Request("http://localhost/api/posts", {
      headers: { "x-api-key": "f0ck_test" },
    });
    const access = await resolveContentAccess(req, {
      allowApiKeyScopes: ["full"],
    });
    expect(access.authenticated).toBe(false);
    expect(access.apiKeyScope).toBe("read");
  });

  it("treats an invalid API key as anonymous", async () => {
    state.apiKeyResult = {
      authenticated: false,
      error: "Invalid API key",
    };
    const req = new Request("http://localhost/api/posts", {
      headers: { "x-api-key": "bad" },
    });
    const access = await resolveContentAccess(req);
    expect(access.authenticated).toBe(false);
  });
});

// ===========================================================================
// /api/posts — list
// ===========================================================================
describe("GET /api/posts rating matrix", () => {
  it("anonymous + no rating filter → 200 and query pinned to safe + sketchy", async () => {
    const res = await postsListGET(makeRequest("/api/posts"));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(Array.isArray(body.posts)).toBe(true);

    const query = (Post.find as any).mock.calls.at(-1)?.[0];
    expect(query.contentRating).toEqual({ $in: ["safe", "sketchy"] });
  });

  it("anonymous + contentRating=sketchy → 200 with the requested filter (public)", async () => {
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=sketchy"),
    );
    expect(res.status).toBe(200);

    const query = (Post.find as any).mock.calls.at(-1)?.[0];
    expect(query.contentRating).toEqual({ $in: ["sketchy"] });
  });

  it("anonymous + contentRating=unsafe → 401 (not an empty list)", async () => {
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=unsafe"),
    );
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/sign in/i);
    // No database work for a denied request.
    expect(Post.find).not.toHaveBeenCalled();
  });

  it("anonymous + mixed safe+sketchy filter → 200 (both are public)", async () => {
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=safe&contentRating=sketchy"),
    );
    expect(res.status).toBe(200);

    const query = (Post.find as any).mock.calls.at(-1)?.[0];
    expect(query.contentRating).toEqual({ $in: ["safe", "sketchy"] });
  });

  it("anonymous + garbage rating value → 200, pinned to safe + sketchy", async () => {
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=nsfw"),
    );
    expect(res.status).toBe(200);
    const query = (Post.find as any).mock.calls.at(-1)?.[0];
    expect(query.contentRating).toEqual({ $in: ["safe", "sketchy"] });
  });

  it("session + contentRating=sketchy → 200 with the requested filter", async () => {
    state.session = makeSession();
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=sketchy"),
    );
    expect(res.status).toBe(200);

    const query = (Post.find as any).mock.calls.at(-1)?.[0];
    expect(query.contentRating).toEqual({ $in: ["sketchy"] });
  });

  it("session + contentRating=unsafe → 200", async () => {
    state.session = makeSession();
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=unsafe"),
    );
    expect(res.status).toBe(200);
  });

  it("API key + contentRating=unsafe → 200 (key equals a session)", async () => {
    state.apiKeyResult = makeApiKeyAuth();
    const res = await postsListGET(
      makeRequest("/api/posts?contentRating=unsafe"),
    );
    expect(res.status).toBe(200);
    expect(validateApiKey).toHaveBeenCalled();
  });

  it("API key without a session cannot exceed its scope on writes", async () => {
    state.apiKeyResult = makeApiKeyAuth("user", "read");
    const res = (await postsListPOST(
      new NextRequest("http://localhost/api/posts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": nextIp(),
        },
        body: JSON.stringify({
          title: "t",
          content: "c",
          mediaUrl: "https://example.com/a.jpg",
          mediaType: "image",
          contentRating: "unsafe",
        }),
      }),
    )) as unknown as Response;
    expect(res.status).toBe(401);
  });
});

// ===========================================================================
// /api/posts/[id] — detail
// ===========================================================================
describe("GET /api/posts/[id] rating matrix", () => {
  const id = "abcdefabcdefabcdefabcdef";

  it("anonymous + safe post → 200", async () => {
    (Post.findOne as any).mockImplementation(() =>
      makeQuery(postDoc("safe")),
    );
    const res = await postDetailGET(makeRequest(`/api/posts/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).contentRating).toBe("safe");
  });

  it("anonymous + sketchy post → 200 (public, indexable)", async () => {
    (Post.findOne as any).mockImplementation(() =>
      makeQuery(postDoc("sketchy")),
    );
    const res = await postDetailGET(makeRequest(`/api/posts/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).contentRating).toBe("sketchy");
  });

  it("anonymous + unsafe post → 401", async () => {
    (Post.findOne as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );
    const res = await postDetailGET(makeRequest(`/api/posts/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(401);
  });

  it("session + unsafe post → 200", async () => {
    state.session = makeSession();
    (Post.findOne as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );
    const res = await postDetailGET(makeRequest(`/api/posts/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).contentRating).toBe("unsafe");
  });

  it("API key + unsafe post → 200", async () => {
    state.apiKeyResult = makeApiKeyAuth();
    (Post.findOne as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );
    const res = await postDetailGET(makeRequest(`/api/posts/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(res.status).toBe(200);
  });

  it("invalid id → 400", async () => {
    const res = await postDetailGET(makeRequest("/api/posts/not-an-id"), {
      params: Promise.resolve({ id: "not-an-id" }),
    });
    expect(res.status).toBe(400);
  });
});

// ===========================================================================
// /api/pools — list + detail
// ===========================================================================
describe("pools rating matrix", () => {
  const poolId = "abcdefabcdefabcdefabcdef";

  it("anonymous + no filter → 200 pinned to safe + sketchy", async () => {
    const res = await poolsListGET(makeRequest("/api/pools"));
    expect(res.status).toBe(200);
    expect((Pool.find as any).mock.calls.at(-1)?.[0].contentRating).toEqual({
      $in: ["safe", "sketchy"],
    });
  });

  it("anonymous + contentRating=sketchy → 200 (public)", async () => {
    const res = await poolsListGET(
      makeRequest("/api/pools?contentRating=sketchy"),
    );
    expect(res.status).toBe(200);
    expect((Pool.find as any).mock.calls.at(-1)?.[0].contentRating).toEqual({
      $in: ["sketchy"],
    });
  });

  it("anonymous + contentRating=unsafe → 401", async () => {
    const res = await poolsListGET(
      makeRequest("/api/pools?contentRating=unsafe"),
    );
    expect(res.status).toBe(401);
  });

  it("session + contentRating=unsafe → 200", async () => {
    state.session = makeSession();
    const res = await poolsListGET(
      makeRequest("/api/pools?contentRating=unsafe"),
    );
    expect(res.status).toBe(200);
  });

  it("anonymous + safe pool → 200", async () => {
    (Pool.findById as any).mockImplementation(() => makeQuery(poolDoc("safe")));
    const res = await poolDetailGET(makeRequest(`/api/pools/${poolId}`), {
      params: Promise.resolve({ id: poolId }),
    });
    expect(res.status).toBe(200);
  });

  it("anonymous + sketchy pool → 200 (public)", async () => {
    (Pool.findById as any).mockImplementation(() =>
      makeQuery(poolDoc("sketchy")),
    );
    const res = await poolDetailGET(makeRequest(`/api/pools/${poolId}`), {
      params: Promise.resolve({ id: poolId }),
    });
    expect(res.status).toBe(200);
  });

  it("session + unsafe pool → 200", async () => {
    state.session = makeSession();
    (Pool.findById as any).mockImplementation(() =>
      makeQuery(poolDoc("unsafe")),
    );
    const res = await poolDetailGET(makeRequest(`/api/pools/${poolId}`), {
      params: Promise.resolve({ id: poolId }),
    });
    expect(res.status).toBe(200);
  });
});

// ===========================================================================
// /api/comments — write policy
// ===========================================================================
describe("POST /api/comments write matrix", () => {
  const postId = "abcdefabcdefabcdefabcdef";

  function commentRequest(body: unknown, ip = nextIp()) {
    return new Request("http://localhost/api/comments", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
        ...(state.apiKeyResult ? { "x-api-key": "f0ck_test" } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it("anonymous + safe post → allowed (f0ck is an anonymous imageboard)", async () => {
    (Post.findById as any).mockImplementation(() => makeQuery(postDoc("safe")));
    (User.findById as any).mockImplementation(() => makeQuery(null));

    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect([200, 201]).toContain(res.status);
    expect(state.commentSaved).toHaveLength(1);
  });

  it("anonymous + sketchy post → 401 (writes still need the 18+ verification)", async () => {
    (Post.findById as any).mockImplementation(() =>
      makeQuery(postDoc("sketchy")),
    );
    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect(res.status).toBe(401);
    expect(state.commentSaved).toHaveLength(0);
  });

  it("anonymous + unsafe post → 401 (restricted writes stay behind login)", async () => {
    (Post.findById as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );
    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect(res.status).toBe(401);
    expect(state.commentSaved).toHaveLength(0);
  });

  it("session + safe post → allowed", async () => {
    state.session = makeSession();
    (Post.findById as any).mockImplementation(() => makeQuery(postDoc("safe")));
    (User.findById as any).mockImplementation(() =>
      makeQuery({ _id: SESSION_USER_ID, username: "viewer", role: "user" }),
    );

    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect([200, 201]).toContain(res.status);
    expect(state.commentSaved).toHaveLength(1);
  });

  it("session + unsafe post → allowed (same rule as reading)", async () => {
    state.session = makeSession();
    (Post.findById as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );
    (User.findById as any).mockImplementation(() =>
      makeQuery({ _id: SESSION_USER_ID, username: "viewer", role: "user" }),
    );

    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect([200, 201]).toContain(res.status);
    expect(state.commentSaved).toHaveLength(1);
  });

  it("full-scope API key + unsafe post → allowed", async () => {
    state.apiKeyResult = makeApiKeyAuth();
    (Post.findById as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );
    (User.findById as any).mockImplementation(() =>
      makeQuery({ _id: API_KEY_USER_ID, username: "apiuser", role: "user" }),
    );

    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect([200, 201]).toContain(res.status);
  });

  it("read-scope API key + safe post → 401 (write needs full scope)", async () => {
    state.apiKeyResult = makeApiKeyAuth("user", "read");
    (Post.findById as any).mockImplementation(() => makeQuery(postDoc("safe")));

    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect(res.status).toBe(401);
    expect(state.commentSaved).toHaveLength(0);
  });

  it("read-scope API key + unsafe post → 401", async () => {
    state.apiKeyResult = makeApiKeyAuth("user", "read");
    (Post.findById as any).mockImplementation(() =>
      makeQuery(postDoc("unsafe")),
    );

    const res = await commentsPOST(
      commentRequest({ content: "nice", postId }),
    );
    expect(res.status).toBe(401);
    expect(state.commentSaved).toHaveLength(0);
  });
});

// ===========================================================================
// Public write endpoints must require a session
// ===========================================================================
describe("other public write endpoints", () => {
  it("batch-stats: anonymous → 401, session → ok", async () => {
    const anon = await batchStatsPOST(
      new NextRequest("http://localhost/api/posts/batch-stats", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": nextIp() },
        body: JSON.stringify({ postIds: [] }),
      }),
    );
    expect(anon.status).toBe(401);
    expect((await anon.json()).error).toMatch(/sign in/i);

    state.session = makeSession();
    (Post.find as any).mockImplementation(() => makeQuery([]));
    const authed = await batchStatsPOST(
      new NextRequest("http://localhost/api/posts/batch-stats", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": nextIp() },
        body: JSON.stringify({ postIds: [] }),
      }),
    );
    expect(authed.status).toBe(400); // reached the handler (empty array guard)
  });

  it("posts/[id]/updateStats: anonymous → 401", async () => {
    const res = await updateStatsPOST(
      new NextRequest(
        "http://localhost/api/posts/abcdefabcdefabcdefabcdef/updateStats",
        { method: "POST", headers: { "x-forwarded-for": nextIp() } },
      ),
      { params: Promise.resolve({ id: "abcdefabcdefabcdefabcdef" }) },
    );
    expect(res.status).toBe(401);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Route-level checks for POST /api/ai/auto-tag: the 401/403/200 matrix, the
 * SSRF guard on the request body, the "unconfigured => 503" promise and the
 * per-user hourly rate limit.
 */

const state = vi.hoisted(() => ({
  session: null as any,
  premium: false,
  post: null as any,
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
  isPremiumUser: vi.fn(async () => state.premium),
}));

function makeQuery<T>(result: T) {
  const query: any = Promise.resolve(result);
  query.select = () => query;
  query.lean = () => Promise.resolve(result);
  query.exec = () => Promise.resolve(result);
  return query;
}

vi.mock("@/models/Post", () => ({
  default: {
    findOne: vi.fn(() => makeQuery(state.post)),
  },
}));

vi.mock("@/models/User", () => ({
  default: { find: vi.fn(() => makeQuery([])) },
}));

import { POST } from "@/app/api/ai/auto-tag/route";

let ipCounter = 0;

function request(body: unknown, ip?: string) {
  ipCounter += 1;
  return new NextRequest("http://localhost/api/ai/auto-tag", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": ip ?? `198.51.100.${ipCounter % 250}`,
    },
    body: JSON.stringify(body),
  });
}

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  state.session = null;
  state.premium = false;
  state.post = null;
  vi.stubEnv("AUTO_TAG_URL", "http://tagger.test:9100");
  vi.stubEnv("AUTO_TAG_TOKEN", "");
  vi.stubEnv("PUBLIC_URL", "https://f0ck.org");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/ai/auto-tag", () => {
  it("answers 503 when the service is not configured", async () => {
    vi.stubEnv("AUTO_TAG_URL", "");
    const response = await POST(request({ imageUrl: "/uploads/a.jpg" }));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body.code).toBe("AUTO_TAG_DISABLED");
  });

  it("rejects anonymous callers with 401", async () => {
    const response = await POST(request({ imageUrl: "/uploads/a.jpg" }));
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.code).toBe("AUTH_REQUIRED");
  });

  it("rejects signed-in non-premium users with 403", async () => {
    state.session = { user: { id: "user-1", username: "alice", role: "user" } };
    state.premium = false;

    const response = await POST(request({ imageUrl: "/uploads/a.jpg" }));

    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("PREMIUM_REQUIRED");
  });

  it("accepts premium users and returns suggestions", async () => {
    state.session = { user: { id: "user-2", username: "bob", role: "user" } };
    state.premium = true;

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ tags: [{ label: "Cats", score: 0.9 }, { label: "cats", score: 0.4 }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request({ imageUrl: "/uploads/original/a.jpg" }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.tags).toEqual([{ label: "cats", score: 0.9 }]);

    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sent).toEqual({ imageUrl: "https://f0ck.org/uploads/original/a.jpg" });
  });

  it("accepts staff without a premium subscription", async () => {
    state.session = { user: { id: "mod-1", username: "mod", role: "moderator" } };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, _init?: RequestInit) =>
        jsonResponse({ tags: [{ label: "cats" }] }),
      ),
    );

    const response = await POST(request({ imageUrl: "/uploads/a.jpg" }));

    expect(response.status).toBe(200);
  });

  it("rejects off-site image URLs (SSRF guard)", async () => {
    state.session = { user: { id: "user-3", username: "carl", role: "user" } };
    state.premium = true;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    for (const imageUrl of [
      "https://evil.example/a.jpg",
      "http://169.254.169.254/latest/meta-data/",
      "//evil.example/a.jpg",
      "/uploads/../../etc/passwd",
      "data:image/png;base64,AAAA",
    ]) {
      const response = await POST(request({ imageUrl }));
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe("IMAGE_NOT_ALLOWED");
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves a post image and rejects unknown posts", async () => {
    state.session = { user: { id: "user-4", username: "dora", role: "user" } };
    state.premium = true;

    const missing = await POST(request({ postId: 999 }));
    expect(missing.status).toBe(404);

    state.post = { id: 42, imageUrl: "/uploads/original/b.jpg", thumbnailUrl: "" };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ tags: [{ label: "dogs" }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const found = await POST(request({ postId: 42 }));
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual({ tags: [{ label: "dogs", score: 0 }] });
  });

  it("requires postId or imageUrl", async () => {
    state.session = { user: { id: "user-5", username: "erin", role: "user" } };
    state.premium = true;

    const response = await POST(request({}));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("MISSING_SOURCE");
  });

  it("answers 502 when the tagging service fails", async () => {
    state.session = { user: { id: "user-6", username: "finn", role: "user" } };
    state.premium = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "boom" }, false)),
    );

    const response = await POST(request({ imageUrl: "/uploads/a.jpg" }));

    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe("AUTO_TAG_UNAVAILABLE");
  });

  it("caps a user at 20 calls per hour", async () => {
    state.session = { user: { id: "user-7", username: "gina", role: "user" } };
    state.premium = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, _init?: RequestInit) =>
        jsonResponse({ tags: [] }),
      ),
    );

    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      statuses.push((await POST(request({ imageUrl: "/uploads/a.jpg" }))).status);
    }

    expect(statuses.slice(0, 20).every((status) => status === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

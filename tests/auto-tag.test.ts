import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_AUTO_TAG_SUGGESTIONS,
  autoTagAccessDecision,
  isAllowedAutoTagImageUrl,
  isAutoTagConfigured,
  requestAutoTags,
  sanitizeAutoTagSuggestions,
  toAbsoluteAutoTagImageUrl,
} from "@/lib/auto-tag";
import { resetWarnOnce } from "@/lib/embeddings/log";

/**
 * Auto-tagging is premium-only and the sidecar fetches the image itself, so the
 * URL allow-list is the SSRF boundary. Both the gating matrix and that
 * allow-list are pure and pinned here.
 */

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  } as unknown as Response;
}

beforeEach(() => {
  resetWarnOnce();
  vi.stubEnv("AUTO_TAG_URL", "http://tagger.test:9100");
  vi.stubEnv("AUTO_TAG_TOKEN", "");
  vi.stubEnv("PUBLIC_URL", "https://f0ck.org");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetWarnOnce();
});

describe("isAllowedAutoTagImageUrl (SSRF guard)", () => {
  it("accepts same-origin upload paths", () => {
    expect(isAllowedAutoTagImageUrl("/uploads/original/a.jpg")).toBe(true);
    expect(isAllowedAutoTagImageUrl("/uploads/thumbs/ab-cd_1.webp")).toBe(true);
  });

  it("accepts https f0ck.org URLs and subdomains", () => {
    expect(isAllowedAutoTagImageUrl("https://f0ck.org/uploads/a.jpg")).toBe(true);
    expect(isAllowedAutoTagImageUrl("https://cdn.f0ck.org/a.jpg")).toBe(true);
    expect(isAllowedAutoTagImageUrl("https://F0CK.ORG/a.jpg")).toBe(true);
  });

  it("rejects other hosts and look-alike domains", () => {
    expect(isAllowedAutoTagImageUrl("https://evil.example/a.jpg")).toBe(false);
    expect(isAllowedAutoTagImageUrl("https://f0ck.org.evil.example/a.jpg")).toBe(
      false,
    );
    expect(isAllowedAutoTagImageUrl("https://f0ck.orgg/a.jpg")).toBe(false);
    expect(isAllowedAutoTagImageUrl("https://notf0ck.org/a.jpg")).toBe(false);
    expect(isAllowedAutoTagImageUrl("https://localhost:3000/a.jpg")).toBe(false);
    expect(isAllowedAutoTagImageUrl("https://127.0.0.1/a.jpg")).toBe(false);
    expect(
      isAllowedAutoTagImageUrl("https://169.254.169.254/latest/meta-data/"),
    ).toBe(false);
  });

  it("rejects non-https schemes and credentialed URLs", () => {
    expect(isAllowedAutoTagImageUrl("http://f0ck.org/a.jpg")).toBe(false);
    expect(isAllowedAutoTagImageUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedAutoTagImageUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isAllowedAutoTagImageUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedAutoTagImageUrl("https://user:pass@f0ck.org/a.jpg")).toBe(
      false,
    );
  });

  it("rejects protocol-relative, traversal and non-upload paths", () => {
    expect(isAllowedAutoTagImageUrl("//evil.example/a.jpg")).toBe(false);
    expect(isAllowedAutoTagImageUrl("/uploads/../../etc/passwd")).toBe(false);
    expect(isAllowedAutoTagImageUrl("/uploads/a.jpg?x=1")).toBe(false);
    expect(isAllowedAutoTagImageUrl("/uploads/a.jpg#frag")).toBe(false);
    expect(isAllowedAutoTagImageUrl("/api/user/1")).toBe(false);
    expect(isAllowedAutoTagImageUrl("/uploads/")).toBe(false);
  });

  it("rejects empty, non-string and oversized input", () => {
    expect(isAllowedAutoTagImageUrl("")).toBe(false);
    expect(isAllowedAutoTagImageUrl("   ")).toBe(false);
    expect(isAllowedAutoTagImageUrl(null)).toBe(false);
    expect(isAllowedAutoTagImageUrl(42)).toBe(false);
    expect(
      isAllowedAutoTagImageUrl(`/uploads/${"a".repeat(2100)}.jpg`),
    ).toBe(false);
  });
});

describe("toAbsoluteAutoTagImageUrl", () => {
  it("joins upload paths with the public origin", () => {
    expect(toAbsoluteAutoTagImageUrl("/uploads/a.jpg")).toBe(
      "https://f0ck.org/uploads/a.jpg",
    );
  });

  it("prefers the configured public URL over the request origin", () => {
    expect(
      toAbsoluteAutoTagImageUrl("/uploads/a.jpg", { origin: "http://localhost:3001" }),
    ).toBe("https://f0ck.org/uploads/a.jpg");
  });

  it("falls back to the request origin when nothing is configured", () => {
    vi.stubEnv("PUBLIC_URL", "");
    expect(
      toAbsoluteAutoTagImageUrl("/uploads/a.jpg", { origin: "http://localhost:3001" }),
    ).toBe("http://localhost:3001/uploads/a.jpg");
  });

  it("keeps absolute f0ck.org URLs untouched", () => {
    expect(toAbsoluteAutoTagImageUrl("https://f0ck.org/uploads/a.jpg")).toBe(
      "https://f0ck.org/uploads/a.jpg",
    );
  });

  it("returns null for disallowed input or a missing origin", () => {
    vi.stubEnv("PUBLIC_URL", "");
    expect(toAbsoluteAutoTagImageUrl("/uploads/a.jpg")).toBeNull();
    expect(toAbsoluteAutoTagImageUrl("https://evil.example/a.jpg")).toBeNull();
  });
});

describe("sanitizeAutoTagSuggestions", () => {
  it("normalizes labels, dedupes and clamps scores", () => {
    const tags = sanitizeAutoTagSuggestions([
      { label: "Big Cats", score: 0.9 },
      { label: "big cats", score: 0.5 },
      { label: "cat", score: 4 },
      { label: "dog", score: -2 },
      { label: "  " },
      { nope: true },
      null,
    ]);

    expect(tags).toEqual([
      { label: "big_cats", score: 0.9 },
      { label: "cat", score: 1 },
      { label: "dog", score: 0 },
    ]);
  });

  it("caps the number of suggestions", () => {
    const tags = sanitizeAutoTagSuggestions(
      Array.from({ length: 20 }, (_, index) => ({ label: `tag${index}`, score: 0.5 })),
    );
    expect(tags).toHaveLength(MAX_AUTO_TAG_SUGGESTIONS);
  });

  it("accepts the legacy key names and returns [] for junk", () => {
    expect(sanitizeAutoTagSuggestions([{ tag: "cats" }])).toEqual([
      { label: "cats", score: 0 },
    ]);
    expect(sanitizeAutoTagSuggestions(null)).toEqual([]);
    expect(sanitizeAutoTagSuggestions({ tags: [] })).toEqual([]);
  });
});

describe("autoTagAccessDecision", () => {
  it("rejects anonymous callers", () => {
    expect(autoTagAccessDecision({ authenticated: false })).toBe(
      "unauthenticated",
    );
    expect(
      autoTagAccessDecision({ authenticated: false, role: "admin", premium: true }),
    ).toBe("unauthenticated");
  });

  it("rejects signed-in non-premium users", () => {
    expect(autoTagAccessDecision({ authenticated: true, role: "user" })).toBe(
      "forbidden",
    );
    expect(
      autoTagAccessDecision({ authenticated: true, role: "user", premium: false }),
    ).toBe("forbidden");
  });

  it("allows premium users", () => {
    expect(
      autoTagAccessDecision({ authenticated: true, role: "user", premium: true }),
    ).toBe("ok");
  });

  it("allows staff regardless of billing state", () => {
    expect(
      autoTagAccessDecision({ authenticated: true, role: "admin", premium: false }),
    ).toBe("ok");
    expect(
      autoTagAccessDecision({
        authenticated: true,
        role: "moderator",
        premium: false,
      }),
    ).toBe("ok");
  });
});

describe("requestAutoTags", () => {
  it("posts the image URL and returns sanitized tags", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ tags: [{ label: "Cats", score: 0.88 }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const tags = await requestAutoTags("https://f0ck.org/uploads/a.jpg");

    expect(tags).toEqual([{ label: "cats", score: 0.88 }]);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://tagger.test:9100/tags",
    );
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toEqual({ imageUrl: "https://f0ck.org/uploads/a.jpg" });
  });

  it("sends the bearer token and tolerates a full endpoint URL", async () => {
    vi.stubEnv("AUTO_TAG_TOKEN", "secret-token");
    vi.stubEnv("AUTO_TAG_URL", "http://tagger.test:9100/tags");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ tags: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await requestAutoTags("https://f0ck.org/uploads/a.jpg");

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "http://tagger.test:9100/tags",
    );
    expect(
      (fetchMock.mock.calls[0][1]?.headers as Record<string, string>).authorization,
    ).toBe("Bearer secret-token");
  });

  it("returns null when the service fails or answers junk", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({}, { ok: false, status: 500 })),
    );
    expect(await requestAutoTags("https://f0ck.org/a.jpg")).toBeNull();

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ tags: "nope" })));
    expect(await requestAutoTags("https://f0ck.org/a.jpg")).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw Object.assign(new Error("aborted"), { name: "TimeoutError" });
      }),
    );
    expect(await requestAutoTags("https://f0ck.org/a.jpg")).toBeNull();
  });

  it("is a no-op without AUTO_TAG_URL", async () => {
    vi.stubEnv("AUTO_TAG_URL", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(isAutoTagConfigured()).toBe(false);
    expect(await requestAutoTags("https://f0ck.org/a.jpg")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

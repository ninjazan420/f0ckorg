import { describe, expect, it } from "vitest";
import { checkCsrf, hasSessionCookie } from "@/lib/csrf";

const SESSION_COOKIE = "__Secure-next-auth.session-token=abc";

function base(overrides: Partial<Parameters<typeof checkCsrf>[0]> = {}) {
  return {
    method: "POST",
    path: "/api/comments",
    cookieHeader: SESSION_COOKIE,
    apiKeyHeader: null,
    originHeader: "https://f0ck.org",
    refererHeader: null,
    hostHeader: "f0ck.org",
    forwardedHostHeader: null,
    forwardedProtoHeader: "https",
    trustedOrigins: [],
    ...overrides,
  };
}

describe("hasSessionCookie", () => {
  it("detects secure, insecure and chunked NextAuth session cookies", () => {
    expect(hasSessionCookie("__Secure-next-auth.session-token=abc")).toBe(true);
    expect(hasSessionCookie("next-auth.session-token=abc")).toBe(true);
    expect(
      hasSessionCookie("next-auth.session-token.0=abc; other=1"),
    ).toBe(true);
    expect(hasSessionCookie("other=1; __Host-next-auth.session-token=abc")).toBe(
      true,
    );
  });

  it("ignores unrelated cookies and empty headers", () => {
    expect(hasSessionCookie("next-auth.csrf-token=abc")).toBe(false);
    expect(hasSessionCookie("f0ck_age_ok=1")).toBe(false);
    expect(hasSessionCookie(null)).toBe(false);
    expect(hasSessionCookie("")).toBe(false);
  });
});

describe("checkCsrf", () => {
  it("allows a same-origin cookie mutation", () => {
    expect(checkCsrf(base())).toEqual({ allowed: true, enforced: true });
  });

  it("rejects a foreign Origin even with a valid session cookie", () => {
    expect(
      checkCsrf(base({ originHeader: "http://evil.example" })),
    ).toEqual({ allowed: false, enforced: true });
  });

  it("falls back to the Referer origin", () => {
    expect(
      checkCsrf(
        base({ originHeader: null, refererHeader: "https://f0ck.org/post/1" }),
      ),
    ).toEqual({ allowed: true, enforced: true });
    expect(
      checkCsrf(
        base({
          originHeader: null,
          refererHeader: "https://f0ck.org@evil.example/x",
        }),
      ),
    ).toEqual({ allowed: false, enforced: true });
  });

  it("fails closed when Origin and Referer are both missing", () => {
    expect(
      checkCsrf(base({ originHeader: null, refererHeader: null })),
    ).toEqual({ allowed: false, enforced: true });
    expect(
      checkCsrf(base({ originHeader: "null", refererHeader: null })),
    ).toEqual({ allowed: false, enforced: true });
  });

  it("does not enforce on X-API-Key-only requests (no session cookie)", () => {
    expect(
      checkCsrf(
        base({
          cookieHeader: null,
          apiKeyHeader: "f0ck_key",
          originHeader: "http://evil.example",
        }),
      ),
    ).toEqual({ allowed: true, enforced: false });
  });

  it("still enforces Origin when a session cookie AND X-API-Key are sent", () => {
    expect(
      checkCsrf(
        base({ apiKeyHeader: "f0ck_key", originHeader: "http://evil.example" }),
      ),
    ).toEqual({ allowed: false, enforced: true });
    expect(
      checkCsrf(base({ apiKeyHeader: "f0ck_key" })),
    ).toEqual({ allowed: true, enforced: true });
  });

  it("does not enforce on requests without a session cookie", () => {
    expect(
      checkCsrf(
        base({ cookieHeader: null, originHeader: "http://evil.example" }),
      ),
    ).toEqual({ allowed: true, enforced: false });
  });

  it("only checks mutating methods under /api/", () => {
    expect(
      checkCsrf(base({ method: "GET", originHeader: "http://evil.example" })),
    ).toEqual({ allowed: true, enforced: false });
    expect(
      checkCsrf(base({ path: "/post/1", originHeader: "http://evil.example" })),
    ).toEqual({ allowed: true, enforced: false });
  });

  it("lets NextAuth manage CSRF on its own /api/auth/* endpoints", () => {
    expect(
      checkCsrf(
        base({
          path: "/api/auth/signout",
          originHeader: "http://evil.example",
        }),
      ),
    ).toEqual({ allowed: true, enforced: false });
  });

  it("accepts explicit trusted origins (www / configured public origin)", () => {
    expect(
      checkCsrf(
        base({
          originHeader: "https://www.f0ck.org",
          hostHeader: "internal:3000",
          forwardedHostHeader: null,
          trustedOrigins: ["https://www.f0ck.org"],
        }),
      ),
    ).toEqual({ allowed: true, enforced: true });
  });

  it("rejects a mismatched origin when host and trusted list do not match", () => {
    expect(
      checkCsrf(
        base({
          originHeader: "https://evil.example",
          hostHeader: "localhost:3000",
          trustedOrigins: [],
        }),
      ),
    ).toEqual({ allowed: false, enforced: true });
  });

  it("covers PUT, PATCH and DELETE mutations", () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect(
        checkCsrf(base({ method, originHeader: "http://evil.example" })),
      ).toEqual({ allowed: false, enforced: true });
    }
  });
});

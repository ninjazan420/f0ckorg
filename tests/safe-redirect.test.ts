import { describe, expect, it } from "vitest";
import { resolveSafeRedirect } from "@/lib/safe-redirect";

const BASE = "https://f0ck.org";

describe("resolveSafeRedirect", () => {
  it("accepts relative paths on the trusted origin", () => {
    expect(resolveSafeRedirect("/post/123", BASE)).toBe(
      "https://f0ck.org/post/123",
    );
    expect(resolveSafeRedirect("/account?tab=security", BASE)).toBe(
      "https://f0ck.org/account?tab=security",
    );
  });

  it("accepts absolute URLs on the same origin", () => {
    expect(resolveSafeRedirect("https://f0ck.org/account", BASE)).toBe(
      "https://f0ck.org/account",
    );
  });

  it("rejects the userinfo trick that startsWith(baseUrl) accepted", () => {
    expect(
      resolveSafeRedirect("https://f0ck.org@evil.example/steal", BASE),
    ).toBe("https://f0ck.org/");
    expect(
      resolveSafeRedirect("https://user:pass@f0ck.org/account", BASE),
    ).toBe("https://f0ck.org/");
  });

  it("rejects protocol-relative and backslash open redirects", () => {
    expect(resolveSafeRedirect("//evil.example/x", BASE)).toBe(
      "https://f0ck.org/",
    );
    expect(resolveSafeRedirect("/\\evil.example/x", BASE)).toBe(
      "https://f0ck.org/",
    );
  });

  it("rejects foreign origins, prefix lookalikes and scheme changes", () => {
    expect(resolveSafeRedirect("https://evil.example/", BASE)).toBe(
      "https://f0ck.org/",
    );
    expect(resolveSafeRedirect("https://f0ck.org.evil.example/", BASE)).toBe(
      "https://f0ck.org/",
    );
    expect(resolveSafeRedirect("http://f0ck.org/post/1", BASE)).toBe(
      "https://f0ck.org/",
    );
    expect(resolveSafeRedirect("javascript:alert(1)", BASE)).toBe(
      "https://f0ck.org/",
    );
  });

  it("falls back to base for empty / malformed values", () => {
    expect(resolveSafeRedirect("", BASE)).toBe("https://f0ck.org/");
    expect(resolveSafeRedirect("http://[::1", BASE)).toBe("https://f0ck.org/");
    expect(resolveSafeRedirect("https://f0ck.org/", "not a url")).toBe("/");
  });
});

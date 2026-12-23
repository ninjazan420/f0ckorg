import { describe, expect, it } from "vitest";
import { shouldUseSecureCookies } from "@/lib/auth-cookie-policy";
import { getPublicOrigin, getPublicUrl } from "@/lib/public-url";

describe("shouldUseSecureCookies", () => {
  it("always enforces Secure/auth-cookie prefixes in production", () => {
    expect(
      shouldUseSecureCookies({
        NODE_ENV: "production",
        NEXTAUTH_URL: "http://localhost:3000",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe(true);
    expect(
      shouldUseSecureCookies({ NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it("opts in on https URLs outside production and stays false for plain dev", () => {
    expect(
      shouldUseSecureCookies({
        NODE_ENV: "development",
        NEXTAUTH_URL: "https://f0ck.org",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe(true);
    expect(
      shouldUseSecureCookies({
        NODE_ENV: "development",
        NEXTAUTH_URL: "http://localhost:3000",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe(false);
    expect(
      shouldUseSecureCookies({ NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv),
    ).toBe(false);
  });
});

describe("getPublicOrigin / getPublicUrl", () => {
  it("uses the configured public https origin in production", () => {
    expect(
      getPublicOrigin({
        NODE_ENV: "production",
        NEXTAUTH_URL: "https://f0ck.org",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe("https://f0ck.org");
    expect(
      getPublicUrl("/login", {
        NODE_ENV: "production",
        AUTH_URL: "https://f0ck.org",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe("https://f0ck.org/login");
  });

  it("ignores localhost / http config in production (never leaks internal origin)", () => {
    expect(
      getPublicOrigin({
        NODE_ENV: "production",
        NEXTAUTH_URL: "http://localhost:3000",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe("https://f0ck.org");
    expect(
      getPublicOrigin({
        NODE_ENV: "production",
        NEXTAUTH_URL: "http://127.0.0.1:3000",
        NEXT_PUBLIC_BASE_URL: "http://f0ck.org",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe("https://f0ck.org");
  });

  it("falls back to the canonical origin in production and localhost in dev", () => {
    expect(getPublicOrigin({ NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBe(
      "https://f0ck.org",
    );
    expect(getPublicOrigin({ NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv)).toBe(
      "http://localhost:3000",
    );
  });

  it("keeps explicit dev origins for local testing", () => {
    expect(
      getPublicUrl("/login", {
        NODE_ENV: "development",
        NEXTAUTH_URL: "http://localhost:3001",
      } as unknown as NodeJS.ProcessEnv),
    ).toBe("http://localhost:3001/login");
  });
});

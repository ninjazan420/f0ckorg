import { describe, expect, it } from "vitest";
import {
  buildLoginRateLimitKeys,
  checkLoginRateLimit,
  clearLoginRateLimit,
} from "@/lib/login-rate-limit";

function request(headers: Record<string, string>) {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  return {
    headers: {
      get(name: string): string | null {
        return lower[name.toLowerCase()] ?? null;
      },
    },
  };
}

describe("login lockout keys", () => {
  it("uses the last X-Forwarded-For hop, never the client-supplied first hop", () => {
    const keys = buildLoginRateLimitKeys(
      request({ "x-forwarded-for": "9.9.9.9, 203.0.113.7" }),
      "Alice",
    );
    expect(keys.ip).toBe("203.0.113.7");
    expect(keys.ipKey).toBe("login_ip_203.0.113.7_alice");
    expect(keys.accountKey).toBe("login_acct_alice");
  });

  it("prefers cf-connecting-ip when behind Cloudflare", () => {
    const keys = buildLoginRateLimitKeys(
      request({
        "cf-connecting-ip": "198.51.100.20",
        "x-forwarded-for": "1.1.1.1, 203.0.113.7",
      }),
      "bob",
    );
    expect(keys.ip).toBe("198.51.100.20");
  });

  it("normalizes the account key case-insensitively", () => {
    const a = buildLoginRateLimitKeys(request({}), "Alice ");
    const b = buildLoginRateLimitKeys(request({}), "aLiCe");
    expect(a.accountKey).toBe(b.accountKey);
  });

  it("keeps the same account key across different IPs (rotation cannot help)", () => {
    const a = buildLoginRateLimitKeys(
      request({ "x-forwarded-for": "203.0.113.1" }),
      "carol",
    );
    const b = buildLoginRateLimitKeys(
      request({ "x-forwarded-for": "203.0.113.2" }),
      "carol",
    );
    expect(a.accountKey).toBe(b.accountKey);
    expect(a.ipKey).not.toBe(b.ipKey);
  });
});

describe("checkLoginRateLimit", () => {
  it("blocks the account after 5 attempts even with rotating XFF headers", () => {
    const username = `lockout-rotate-${Date.now()}`;
    const results: boolean[] = [];
    for (let i = 0; i < 6; i += 1) {
      const req = request({
        "x-forwarded-for": `${i + 1}.${i + 2}.${i + 3}.${i + 4}, 203.0.113.${i + 10}`,
      });
      results.push(checkLoginRateLimit(req, username).limited);
    }
    expect(results.slice(0, 5)).toEqual([false, false, false, false, false]);
    expect(results[5]).toBe(true);
  });

  it("blocks a single IP+account after 5 attempts too", () => {
    const username = `lockout-ip-${Date.now()}`;
    const req = request({ "x-forwarded-for": "198.51.100.9" });
    for (let i = 0; i < 5; i += 1) {
      expect(checkLoginRateLimit(req, username).limited).toBe(false);
    }
    expect(checkLoginRateLimit(req, username).limited).toBe(true);
  });

  it("clears both counters after a successful login", () => {
    const username = `lockout-clear-${Date.now()}`;
    const req = request({ "x-forwarded-for": "198.51.100.10" });
    for (let i = 0; i < 5; i += 1) {
      checkLoginRateLimit(req, username);
    }
    expect(checkLoginRateLimit(req, username).limited).toBe(true);
    clearLoginRateLimit(req, username);
    expect(checkLoginRateLimit(req, username).limited).toBe(false);
  });
});

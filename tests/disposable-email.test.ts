import { describe, it, expect, afterEach, vi } from "vitest";
import {
  checkEmailReputation,
  isDisposableEmail,
} from "@/lib/disposable-email";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.EMAIL_REPUTATION_URL;
  delete process.env.EMAIL_REPUTATION_TOKEN;
});

describe("isDisposableEmail", () => {
  it("flags well-known throwaway providers", () => {
    expect(isDisposableEmail("someone@mailinator.com")).toBe(true);
    expect(isDisposableEmail("someone@yopmail.fr")).toBe(true);
    expect(isDisposableEmail("someone@guerrillamail.de")).toBe(true);
    expect(isDisposableEmail("someone@sharklasers.com")).toBe(true);
  });

  it("flags subdomains of a disposable provider", () => {
    expect(isDisposableEmail("someone@inbox.mailinator.com")).toBe(true);
    expect(isDisposableEmail("someone@a.b.yopmail.com")).toBe(true);
  });

  it("is case-insensitive and ignores a trailing dot", () => {
    expect(isDisposableEmail("SOMEONE@Mailinator.COM")).toBe(true);
    expect(isDisposableEmail("someone@mailinator.com.")).toBe(true);
  });

  it("accepts ordinary providers", () => {
    expect(isDisposableEmail("someone@gmail.com")).toBe(false);
    expect(isDisposableEmail("someone@protonmail.com")).toBe(false);
    expect(isDisposableEmail("someone@gmail.com.evil.example")).toBe(false);
  });

  it("is defensive about non-strings and malformed values", () => {
    expect(isDisposableEmail(undefined)).toBe(false);
    expect(isDisposableEmail(null)).toBe(false);
    expect(isDisposableEmail(42)).toBe(false);
    expect(isDisposableEmail("")).toBe(false);
    expect(isDisposableEmail("@mailinator.com")).toBe(false);
    expect(isDisposableEmail("someone@")).toBe(false);
  });
});

describe("checkEmailReputation", () => {
  it("answers from the local list without calling the network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";

    const result = await checkEmailReputation("spam@mailinator.com");

    expect(result).toEqual({
      disposable: true,
      source: "local",
      reason: "disposable domain",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 'none' for a normal address when no service is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkEmailReputation("someone@gmail.com");

    expect(result).toEqual({ disposable: false, source: "none" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks when the remote service reports a disposable address", async () => {
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";
    process.env.EMAIL_REPUTATION_TOKEN = "token-abc";
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ disposable: true, reason: "aliased mailbox" }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkEmailReputation("temp@some-new-provider.dev");

    expect(result).toEqual({
      disposable: true,
      source: "remote",
      reason: "aliased mailbox",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, any];
    expect(url).toBe("https://reputation.example/check");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer token-abc");
    expect(JSON.parse(init.body)).toEqual({ email: "temp@some-new-provider.dev" });
  });

  it("treats the remote `block` flag like `disposable`", async () => {
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ block: true }) })),
    );

    const result = await checkEmailReputation("blocked@example.com");

    expect(result.disposable).toBe(true);
    expect(result.source).toBe("remote");
  });

  it("passes when the service says the address is fine", async () => {
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ disposable: false, block: false }),
      })),
    );

    const result = await checkEmailReputation("someone@corp.example");

    expect(result.disposable).toBe(false);
    expect(result.source).toBe("remote");
  });

  it("fails open on a non-2xx response", async () => {
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkEmailReputation("someone@corp.example");

    expect(result).toEqual({ disposable: false, source: "none" });
  });

  it("fails open when the request throws (timeout, DNS, offline)", async () => {
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );

    const result = await checkEmailReputation("someone@corp.example");

    expect(result).toEqual({ disposable: false, source: "none" });
  });

  it("fails open when the response body is not JSON", async () => {
    process.env.EMAIL_REPUTATION_URL = "https://reputation.example/check";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      })),
    );

    const result = await checkEmailReputation("someone@corp.example");

    expect(result).toEqual({ disposable: false, source: "none" });
  });
});

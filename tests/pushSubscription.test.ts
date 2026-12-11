import { describe, it, expect } from "vitest";
import {
  AUTH_KEY_LENGTH,
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  P256DH_KEY_LENGTH,
  extractEndpoint,
  isValidPushEndpoint,
  isValidPushKey,
  removePushSubscription,
  sanitizePushSubscription,
  upsertPushSubscription,
} from "@/lib/pushSubscription";

/** Real-size browser keys (base64url, exact length). */
const P256DH = "B".repeat(P256DH_KEY_LENGTH);
const AUTH = "a".repeat(AUTH_KEY_LENGTH);

const validSubscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  expirationTime: null,
  keys: { p256dh: P256DH, auth: AUTH },
};

describe("isValidPushEndpoint", () => {
  it("accepts https endpoints", () => {
    expect(isValidPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123")).toBe(true);
  });

  it("rejects plain http (SSRF guard - push endpoints are always https)", () => {
    expect(isValidPushEndpoint("http://example.com/push")).toBe(false);
    expect(isValidPushEndpoint("http://localhost:3000/push")).toBe(false);
  });

  it("rejects anything that is not an absolute URL", () => {
    expect(isValidPushEndpoint("/api/push")).toBe(false);
    expect(isValidPushEndpoint("foo")).toBe(false);
    expect(isValidPushEndpoint("")).toBe(false);
    expect(isValidPushEndpoint("   ")).toBe(false);
  });

  it("rejects non-strings and oversized endpoints", () => {
    expect(isValidPushEndpoint(null)).toBe(false);
    expect(isValidPushEndpoint(42)).toBe(false);
    expect(isValidPushEndpoint(`https://example.com/${"a".repeat(3000)}`)).toBe(false);
  });

  it("accepts a trailing-slash trimmed https URL", () => {
    expect(isValidPushEndpoint("  https://example.com/push  ")).toBe(true);
  });
});

describe("isValidPushKey", () => {
  it("accepts base64url keys of the exact expected length", () => {
    expect(isValidPushKey(P256DH, P256DH_KEY_LENGTH)).toBe(true);
    expect(isValidPushKey(AUTH, AUTH_KEY_LENGTH)).toBe(true);
    expect(isValidPushKey("A-_9", 4)).toBe(true);
  });

  it("rejects padding, invalid characters and wrong lengths", () => {
    expect(isValidPushKey(`${P256DH}=`, P256DH_KEY_LENGTH)).toBe(false);
    expect(isValidPushKey(`${P256DH.slice(0, -1)}+`, P256DH_KEY_LENGTH)).toBe(false);
    expect(isValidPushKey(P256DH.slice(0, 87), P256DH_KEY_LENGTH)).toBe(false);
    expect(isValidPushKey(`${P256DH}x`, P256DH_KEY_LENGTH)).toBe(false);
    expect(isValidPushKey("hello world", 11)).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(isValidPushKey(undefined, AUTH_KEY_LENGTH)).toBe(false);
    expect(isValidPushKey({ value: AUTH }, AUTH_KEY_LENGTH)).toBe(false);
  });
});

describe("sanitizePushSubscription", () => {
  it("normalizes a complete browser subscription", () => {
    const result = sanitizePushSubscription(
      { ...validSubscription, expirationTime: 1735689600000 },
      "Mozilla/5.0 (TestBrowser)",
    );

    expect(result).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
      expirationTime: 1735689600000,
      keys: { p256dh: P256DH, auth: AUTH },
      userAgent: "Mozilla/5.0 (TestBrowser)",
    });
  });

  it("drops unknown fields and defaults expirationTime to null", () => {
    const result = sanitizePushSubscription({
      ...validSubscription,
      evil: "payload",
      expirationTime: "not-a-number",
    });

    expect(result).not.toBeNull();
    expect(result).not.toHaveProperty("evil");
    expect(result?.expirationTime).toBeNull();
    expect(result?.userAgent).toBe("");
  });

  it("trims the endpoint and caps the user agent", () => {
    const result = sanitizePushSubscription(
      { ...validSubscription, endpoint: "  https://example.com/push  " },
      "x".repeat(1000),
    );

    expect(result?.endpoint).toBe("https://example.com/push");
    expect(result?.userAgent).toHaveLength(300);
  });

  it("returns null when endpoint, keys or key material are invalid", () => {
    expect(sanitizePushSubscription(null)).toBeNull();
    expect(sanitizePushSubscription("https://example.com/push")).toBeNull();
    expect(sanitizePushSubscription([])).toBeNull();
    expect(sanitizePushSubscription({ keys: validSubscription.keys })).toBeNull();
    expect(
      sanitizePushSubscription({
        ...validSubscription,
        endpoint: "http://example.com/push",
      }),
    ).toBeNull();
    expect(
      sanitizePushSubscription({
        ...validSubscription,
        keys: { p256dh: "short", auth: AUTH },
      }),
    ).toBeNull();
    expect(
      sanitizePushSubscription({
        ...validSubscription,
        keys: { p256dh: P256DH },
      }),
    ).toBeNull();
    expect(
      sanitizePushSubscription({
        ...validSubscription,
        keys: { p256dh: P256DH, auth: "!!!not-base64!!!" },
      }),
    ).toBeNull();
  });
});

describe("extractEndpoint", () => {
  it("reads the endpoint from the body or a nested subscription object", () => {
    expect(extractEndpoint({ endpoint: "https://example.com/push" })).toBe(
      "https://example.com/push",
    );
    expect(
      extractEndpoint({ subscription: { endpoint: "https://example.com/push" } }),
    ).toBe("https://example.com/push");
  });

  it("returns null for missing or invalid endpoints", () => {
    expect(extractEndpoint({})).toBeNull();
    expect(extractEndpoint({ endpoint: "nope" })).toBeNull();
    expect(extractEndpoint(null)).toBeNull();
    expect(extractEndpoint({ subscription: "nope" })).toBeNull();
  });
});

describe("upsertPushSubscription", () => {
  const sub = (endpoint: string) => ({ endpoint });

  it("adds a new subscription", () => {
    expect(upsertPushSubscription([], sub("https://a.example/1"))).toEqual([
      { endpoint: "https://a.example/1" },
    ]);
  });

  it("refreshes an existing endpoint instead of duplicating it", () => {
    const existing = [
      { endpoint: "https://a.example/1", userAgent: "old" },
      { endpoint: "https://b.example/2" },
    ];
    // A refreshed subscription moves to the end (newest-last ordering,
    // which is what the device cap relies on).
    const next = upsertPushSubscription(existing, {
      endpoint: "https://a.example/1",
      userAgent: "new",
    } as never);

    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ endpoint: "https://a.example/1", userAgent: "new" });
    expect(next.filter((s) => s.endpoint === "https://a.example/1")).toHaveLength(1);
  });

  it(`caps the list at ${MAX_PUSH_SUBSCRIPTIONS_PER_USER} devices, newest last`, () => {
    const existing = Array.from(
      { length: MAX_PUSH_SUBSCRIPTIONS_PER_USER },
      (_, i) => sub(`https://device-${i}.example/push`),
    );

    const next = upsertPushSubscription(
      existing,
      sub("https://device-new.example/push"),
    );

    expect(next).toHaveLength(MAX_PUSH_SUBSCRIPTIONS_PER_USER);
    expect(next[next.length - 1].endpoint).toBe("https://device-new.example/push");
    // Oldest device was dropped
    expect(next.some((s) => s.endpoint === "https://device-0.example/push")).toBe(false);
  });

  it("tolerates null/undefined/garbage input", () => {
    expect(upsertPushSubscription(null, sub("https://a.example/1"))).toHaveLength(1);
    expect(upsertPushSubscription(undefined, sub("https://a.example/1"))).toHaveLength(1);
    expect(
      upsertPushSubscription([null as never, { endpoint: "" }], sub("https://a.example/1")),
    ).toEqual([{ endpoint: "https://a.example/1" }]);
  });
});

describe("removePushSubscription", () => {
  it("removes one endpoint and keeps the others", () => {
    const existing = [
      { endpoint: "https://a.example/1" },
      { endpoint: "https://b.example/2" },
    ];
    expect(removePushSubscription(existing, "https://a.example/1")).toEqual([
      { endpoint: "https://b.example/2" },
    ]);
  });

  it("returns an empty array for missing input and unknown endpoints", () => {
    expect(removePushSubscription(undefined, "https://a.example/1")).toEqual([]);
    expect(
      removePushSubscription([{ endpoint: "https://a.example/1" }], "https://zzz.example/9"),
    ).toEqual([{ endpoint: "https://a.example/1" }]);
  });
});

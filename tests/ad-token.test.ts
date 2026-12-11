import crypto from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Ad tokens: rotating, opaque URLs for ad posts.
 *
 * Current format: AES-256-GCM blob encoded in a base32-like alphabet that
 * contains neither `a` nor `d`, so a token can never contain the substring
 * "ad" (case-insensitive) and the bare `/post/<token>` URL looks like a
 * normal post link to an ad blocker.
 *
 * The module reads AD_TOKEN_SECRET lazily, but the env is stubbed before the
 * import anyway so the legacy helpers below and the module agree.
 */

const TEST_SECRET = "ad-token-test-secret";
const LEGACY_EPOCH_MS = 5 * 60 * 1000; // old format: 5-minute epochs

let adToken: typeof import("@/lib/ad-token");

beforeAll(async () => {
  vi.stubEnv("AD_TOKEN_SECRET", TEST_SECRET);
  vi.resetModules();
  adToken = await import("@/lib/ad-token");
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Builds a token exactly like the pre-rotation implementation did. */
function legacyToken(numericId: number, epoch: number): string {
  const payload = `${numericId}:${epoch}`;
  const sig = crypto
    .createHmac("sha256", TEST_SECRET)
    .update(payload)
    .digest("base64url")
    .slice(0, 16);
  return Buffer.from(`${payload}:${sig}`).toString("base64url");
}

/**
 * Builds a token in the *previous* rotated format (base64url of the AES-GCM
 * blob). Links of that shape are already out in the wild and must keep
 * resolving after the alphabet switch.
 */
function base64urlRotatedToken(
  numericId: number,
  issuedAt: number = Date.now(),
): string {
  const key = crypto
    .createHash("sha256")
    .update(`ad-token:v2:${TEST_SECRET}`)
    .digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const payload = `2:${numericId}:${issuedAt}:${crypto
    .randomBytes(9)
    .toString("base64url")}`;
  const ciphertext = Buffer.concat([
    cipher.update(payload, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([
    Buffer.from([2]),
    iv,
    cipher.getAuthTag(),
    ciphertext,
  ]).toString("base64url");
}

describe("bare ad tokens (current format)", () => {
  it("produces a different URL for every render of the same ad", () => {
    const first = adToken.generateAdToken(42);
    const second = adToken.generateAdToken(42);

    expect(first).not.toBe(second);
    expect(adToken.resolveAdToken(first)).toBe(42);
    expect(adToken.resolveAdToken(second)).toBe(42);
  });

  it("resolves a bare token and the bare post URL has no ad marker", () => {
    const token = adToken.generateAdToken(42);

    expect(adToken.resolveAdToken(token)).toBe(42);
    expect(adToken.resolvePostRouteId(token)).toBe("42");
    expect(`/post/${token}`).not.toContain("ad-");
  });

  it("never contains the substring 'ad' (case-insensitive)", () => {
    const tokens = Array.from({ length: 32 }, (_, id) =>
      adToken.generateAdToken(id + 1),
    );

    for (const token of tokens) {
      expect(token.toLowerCase()).not.toContain("ad");
      expect(token.length).toBeGreaterThanOrEqual(20);
      for (const char of token) {
        expect(adToken.AD_TOKEN_ALPHABET).toContain(char);
      }
      // The alphabet itself must never be able to form the marker.
      expect(adToken.AD_TOKEN_ALPHABET.toLowerCase()).not.toContain("ad");
      expect(token).not.toContain("-");
      expect(token).not.toContain("+");
      expect(token).not.toContain("/");
    }
  });

  it("keeps the numeric post id out of the token", () => {
    const numericId = 987654321;
    const token = adToken.generateAdToken(numericId);

    expect(token).not.toContain(String(numericId));
  });

  it("expires rotated tokens after the validity window", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const token = adToken.generateAdToken(7);
      expect(adToken.resolveAdToken(token)).toBe(7);

      vi.setSystemTime(Date.now() + adToken.AD_TOKEN_MAX_AGE_MS + 1000);
      expect(adToken.resolveAdToken(token)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a tampered rotated token", () => {
    const token = adToken.generateAdToken(42);
    const chars = token.split("");
    // Flip one character in the middle of the blob to another valid alphabet
    // character: the GCM tag must still reject it.
    const replacement =
      adToken.AD_TOKEN_ALPHABET[0] === chars[20]
        ? adToken.AD_TOKEN_ALPHABET[1]
        : adToken.AD_TOKEN_ALPHABET[0];
    chars[20] = replacement;

    expect(adToken.resolveAdToken(chars.join(""))).toBeNull();
  });

  it("rejects a truncated rotated token", () => {
    const token = adToken.generateAdToken(42);

    expect(adToken.resolveAdToken(token.slice(0, 12))).toBeNull();
    expect(adToken.resolveAdToken(token.slice(0, 40))).toBeNull();
  });
});

describe("legacy ad tokens", () => {
  it("resolves the legacy ad-<token> form of a current token", () => {
    const token = adToken.generateAdToken(42);

    expect(adToken.resolveAdToken(`ad-${token}`)).toBe(42);
    expect(adToken.resolvePostRouteId(`ad-${token}`)).toBe("42");
  });

  it("still resolves pre-alphabet rotated (base64url) tokens", () => {
    const token = base64urlRotatedToken(77);

    expect(adToken.resolveAdToken(token)).toBe(77);
    expect(adToken.resolveAdToken(`ad-${token}`)).toBe(77);
    expect(adToken.resolvePostRouteId(`ad-${token}`)).toBe("77");
  });

  it("still resolves tokens issued in the old HMAC format", () => {
    const epoch = Math.floor(Date.now() / LEGACY_EPOCH_MS);
    const token = legacyToken(7, epoch);

    expect(adToken.resolveAdToken(token)).toBe(7);
    expect(adToken.resolveAdToken(`ad-${token}`)).toBe(7);
    expect(adToken.resolvePostRouteId(`ad-${token}`)).toBe("7");
  });

  it("still resolves old links long after their 5-minute epoch passed", () => {
    const ancientEpoch = Math.floor(Date.now() / LEGACY_EPOCH_MS) - 100_000;
    expect(adToken.resolveAdToken(legacyToken(123, ancientEpoch))).toBe(123);
  });

  it("rejects a legacy token whose id was swapped without re-signing", () => {
    const epoch = Math.floor(Date.now() / LEGACY_EPOCH_MS);
    const [id, epochStr, sig] = Buffer.from(
      legacyToken(7, epoch),
      "base64url",
    )
      .toString()
      .split(":");
    const forged = Buffer.from(
      `${Number(id) + 1}:${epochStr}:${sig}`,
    ).toString("base64url");

    expect(adToken.resolveAdToken(forged)).toBeNull();
  });
});

describe("resolvePostRouteId", () => {
  it("maps ad-<token> and the bare token to the canonical numeric id", () => {
    const token = adToken.generateAdToken(42);
    expect(adToken.resolvePostRouteId(`ad-${token}`)).toBe("42");
    expect(adToken.resolvePostRouteId(token)).toBe("42");

    const legacy = legacyToken(9, Math.floor(Date.now() / LEGACY_EPOCH_MS));
    expect(adToken.resolvePostRouteId(`ad-${legacy}`)).toBe("9");
  });

  it("passes regular ids through unchanged", () => {
    expect(adToken.resolvePostRouteId("42")).toBe("42");
    // Mongo ObjectId route ids are never mistaken for a token — even one that
    // happens to use only characters from the token alphabet.
    expect(adToken.resolvePostRouteId("6bc8e9f7b2c4e9f2c2333444")).toBe(
      "6bc8e9f7b2c4e9f2c2333444",
    );
  });

  it("rejects broken or expired ad tokens", () => {
    expect(adToken.resolvePostRouteId("ad-not-a-token")).toBeNull();
    expect(adToken.resolvePostRouteId("bcdefghjkmnpqrstuvwxyz23456789")).toBeNull();
    expect(adToken.resolvePostRouteId(null)).toBeNull();
    expect(adToken.resolvePostRouteId("")).toBeNull();
  });
});

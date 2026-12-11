import { describe, it, expect, beforeAll, vi } from "vitest";

/**
 * Contact crypto: AES-256-GCM at rest, hashed IPs, ticket numbers, tokens.
 * The module caches the key, so tests that need a different environment
 * re-import it with `vi.resetModules()`.
 */

const KEY_HEX = "a".repeat(64); // 32 bytes
const KEY_ALT = "b".repeat(64);

let cryptoLib: typeof import("@/lib/contact-crypto");

beforeAll(async () => {
  vi.stubEnv("CONTACT_ENCRYPTION_KEY", KEY_HEX);
  vi.stubEnv("CONTACT_IP_SALT", "test-pepper");
  cryptoLib = await import("@/lib/contact-crypto");
});

describe("contact encryption", () => {
  it("round-trips a secret", () => {
    const payload = cryptoLib.encryptSecret("hello moderation 🛡️");
    expect(payload.startsWith("v1:")).toBe(true);
    expect(payload.split(":").length).toBe(4);
    expect(payload).not.toContain("hello");

    expect(cryptoLib.decryptSecret(payload)).toBe("hello moderation 🛡️");
  });

  it("uses a fresh IV per record (same plaintext → different ciphertext)", () => {
    const a = cryptoLib.encryptSecret("same input");
    const b = cryptoLib.encryptSecret("same input");
    expect(a).not.toBe(b);
    expect(cryptoLib.decryptSecret(a)).toBe("same input");
    expect(cryptoLib.decryptSecret(b)).toBe("same input");
  });

  it("never stores plaintext for long messages with line breaks", () => {
    const message = "line one\nline two   with   spaces\n\nfinal";
    const payload = cryptoLib.encryptSecret(message);
    expect(payload).not.toContain("line one");
    expect(cryptoLib.decryptSecret(payload)).toBe(message);
  });

  it("detects tampering (GCM auth failure) instead of returning garbage", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const payload = cryptoLib.encryptSecret("do not touch");
    const parts = payload.split(":");
    const flipped = Buffer.from(parts[3], "base64");
    flipped[0] ^= 0xff; // flip one ciphertext bit
    parts[3] = flipped.toString("base64");

    expect(cryptoLib.decryptSecret(parts.join(":"))).toBeNull();
    errorSpy.mockRestore();
  });

  it("returns null for an empty / malformed payload", () => {
    expect(cryptoLib.decryptSecret(null)).toBeNull();
    expect(cryptoLib.decryptSecret("")).toBeNull();
    expect(cryptoLib.decryptSecret("plaintext-no-version-prefix")).toBeNull();
    expect(cryptoLib.decryptSecret("v1:only:three")).toBeNull();
  });

  it("refuses to decrypt with a different key", () => {
    const payload = cryptoLib.encryptSecret("written with key A");
    vi.stubEnv("CONTACT_ENCRYPTION_KEY", KEY_ALT);
    vi.resetModules();
    return import("@/lib/contact-crypto").then((otherKey) => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(otherKey.decryptSecret(payload)).toBeNull();
      errorSpy.mockRestore();
      vi.stubEnv("CONTACT_ENCRYPTION_KEY", KEY_HEX);
    });
  });

  it("is fail-closed on write when the key is missing", async () => {
    vi.stubEnv("CONTACT_ENCRYPTION_KEY", "");
    vi.resetModules();
    const broken = await import("@/lib/contact-crypto");

    expect(broken.isContactEncryptionConfigured()).toBe(false);
    expect(() => broken.encryptSecret("anything")).toThrow(/CONTACT_ENCRYPTION_KEY/);
    expect(broken.decryptSecret("v1:aaaa:bbbb:cccc")).toBeNull();

    vi.stubEnv("CONTACT_ENCRYPTION_KEY", KEY_HEX);
    vi.resetModules();
    cryptoLib = await import("@/lib/contact-crypto");
    expect(cryptoLib.isContactEncryptionConfigured()).toBe(true);
  });

  it("rejects keys of the wrong length instead of truncating them", () => {
    vi.stubEnv("CONTACT_ENCRYPTION_KEY", "too-short");
    vi.resetModules();
    return import("@/lib/contact-crypto").then((broken) => {
      expect(broken.isContactEncryptionConfigured()).toBe(false);
      expect(() => broken.encryptSecret("x")).toThrow(/32 bytes/);
      vi.stubEnv("CONTACT_ENCRYPTION_KEY", KEY_HEX);
    });
  });
});

describe("ip + token hashing", () => {
  it("never stores the plaintext IP", () => {
    const hash = cryptoLib.hashIp("203.0.113.42");
    expect(hash).not.toContain("203");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("salts the hash (same IP, different salt → different hash)", () => {
    const first = cryptoLib.hashIp("203.0.113.42");
    vi.stubEnv("CONTACT_IP_SALT", "other-pepper");
    const second = cryptoLib.hashIp("203.0.113.42");
    expect(second).not.toBe(first);
    vi.stubEnv("CONTACT_IP_SALT", "test-pepper");
  });

  it("hashes reply tokens so only the digest is stored", () => {
    const token = "fkr_abc123";
    const hash = cryptoLib.hashToken(token);
    expect(hash).not.toContain("fkr_");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(cryptoLib.hashToken("fkr_abc124")).not.toBe(hash);
  });
});

describe("ticket numbers", () => {
  it("matches the F0CK-XXXXXX shape", () => {
    for (let i = 0; i < 200; i++) {
      expect(cryptoLib.generateTicketNumber()).toMatch(/^F0CK-[0-9A-HJ-KM-NP-TV-Z]{6}$/);
    }
  });

  it("contains no ambiguous characters (0/O, 1/I/L, U)", () => {
    for (let i = 0; i < 500; i++) {
      const suffix = cryptoLib.generateTicketNumber().slice(5);
      expect(suffix).not.toMatch(/[OILU]/);
    }
  });

  it("does not collide across 500 samples", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(cryptoLib.generateTicketNumber());
    expect(seen.size).toBe(500);
  });

  it("validates and normalizes user input", () => {
    expect(cryptoLib.isTicketNumber("F0CK-7F3K9Q")).toBe(true);
    expect(cryptoLib.isTicketNumber(" f0ck-7f3k9q ")).toBe(false); // raw input checked as-is
    expect(cryptoLib.isTicketNumber("F0CK-7F3K9")).toBe(false); // too short
    expect(cryptoLib.isTicketNumber("F0CK-7F3K9QEXTRA")).toBe(false);
    expect(cryptoLib.isTicketNumber("XXXX-7F3K9Q")).toBe(false);
    expect(cryptoLib.normalizeTicketNumber(" f0ck-7f3k9q ")).toBe("F0CK-7F3K9Q");
    expect(cryptoLib.isTicketNumber(cryptoLib.normalizeTicketNumber(" f0ck-7f3k9q "))).toBe(true);
  });

  it("generates unguessable reply tokens", () => {
    const a = cryptoLib.generateReplyToken();
    const b = cryptoLib.generateReplyToken();
    expect(a).toMatch(/^fkr_[a-f0-9]{48}$/);
    expect(a).not.toBe(b);
  });
});

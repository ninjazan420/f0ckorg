import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MESSAGE_ENCRYPTION_KEY_ENV } from "@/lib/message-crypto";

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);

/**
 * Each scenario loads its own module instance, so `instanceof` against a
 * single imported class is meaningless — assert on the error name instead.
 */
function expectCryptoError(fn: () => unknown): void {
  try {
    fn();
  } catch (error) {
    expect((error as Error)?.name).toBe("MessageCryptoError");
    return;
  }
  throw new Error("expected a MessageCryptoError, but nothing was thrown");
}

function setKey(value: string | undefined) {
  if (value === undefined) delete process.env[MESSAGE_ENCRYPTION_KEY_ENV];
  else process.env[MESSAGE_ENCRYPTION_KEY_ENV] = value;
}

/**
 * The helper caches the resolved key per module instance, so every scenario
 * loads a fresh instance under the env it needs.
 */
async function loadModule() {
  vi.resetModules();
  return import("@/lib/message-crypto");
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  setKey(undefined);
});

describe("key resolution", () => {
  it("is disabled without an env key", async () => {
    setKey(undefined);
    const mod = await loadModule();
    expect(mod.isMessageEncryptionEnabled()).toBe(false);
    expect(mod.encryptMessage("secret")).toBeNull();
    expect(mod.isMessageEncryptionRequired()).toBe(false);
  });

  it("enables encryption with a 64-char hex key", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expect(mod.isMessageEncryptionEnabled()).toBe(true);
    const payload = mod.encryptMessage("hello");
    expect(payload).not.toBeNull();
    expect(payload!.startsWith("v1.")).toBe(true);
  });

  it("accepts a base64 key", async () => {
    setKey(Buffer.alloc(32, 7).toString("base64"));
    const mod = await loadModule();
    expect(mod.isMessageEncryptionEnabled()).toBe(true);
    expect(mod.encryptMessage("x")).not.toBeNull();
  });

  it("stretches a passphrase with scrypt into a usable key", async () => {
    setKey("correct horse battery staple");
    const mod = await loadModule();
    const payload = mod.encryptMessage("passphrase mode")!;
    expect(mod.decryptMessage(payload)).toBe("passphrase mode");
  });
});

describe("encrypt/decrypt round-trip", () => {
  it("recovers the original plaintext", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    const payload = mod.encryptMessage("hällo wörld 🔐 ünïcode")!;
    expect(payload).not.toContain("hällo");
    expect(mod.decryptMessage(payload)).toBe("hällo wörld 🔐 ünïcode");
  });

  it("uses a fresh IV per call (same plaintext ≠ same ciphertext)", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expect(mod.encryptMessage("same")).not.toBe(mod.encryptMessage("same"));
  });

  it("treats empty and missing payloads as empty text", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expect(mod.decryptMessage(null)).toBe("");
    expect(mod.decryptMessage("")).toBe("");
  });

  it("handles text that spans cipher buffer boundaries", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    const text = "x".repeat(5000);
    expect(mod.decryptMessage(mod.encryptMessage(text)!)).toBe(text);
  });
});

describe("tamper and key-rotation detection", () => {
  it("throws on a wrong key (GCM authentication failure)", async () => {
    setKey(KEY_A);
    const payload = (await loadModule()).encryptMessage("top secret")!;

    setKey(KEY_B);
    const rotated = await loadModule();
    expectCryptoError(() => rotated.decryptMessage(payload));
    expect(rotated.tryDecryptMessage(payload)).toBeNull();
  });

  it("throws when a single payload byte is flipped", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    const payload = mod.encryptMessage("integrity matters")!;
    const raw = Buffer.from(payload.slice(3), "base64url");
    raw[raw.length - 1] ^= 0x01;
    expectCryptoError(() =>
      mod.decryptMessage("v1." + raw.toString("base64url")),
    );
  });

  it("throws on a truncated payload instead of returning garbage", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expectCryptoError(() => mod.decryptMessage("v1.AAAA"));
  });

  it("throws when decrypting without a configured key", async () => {
    setKey(KEY_A);
    const payload = (await loadModule()).encryptMessage("x")!;
    setKey(undefined);
    const keyless = await loadModule();
    expectCryptoError(() => keyless.decryptMessage(payload));
  });
});

describe("readMessageContent", () => {
  it("prefers the ciphertext field over a legacy leftover", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    const payload = mod.encryptMessage("private text")!;
    expect(
      mod.readMessageContent({ contentEncrypted: payload, content: "legacy leftover" }),
    ).toBe("private text");
  });

  it("falls back to the legacy plaintext field for pre-migration documents", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expect(
      mod.readMessageContent({ contentEncrypted: null, content: "old message" }),
    ).toBe("old message");
  });

  it("returns a neutral placeholder when a payload cannot be authenticated", async () => {
    setKey(KEY_A);
    const payload = (await loadModule()).encryptMessage("lost")!;
    setKey(KEY_B);
    const rotated = await loadModule();
    const out = rotated.readMessageContent({ contentEncrypted: payload, content: "" });
    expect(out).not.toContain("lost");
    expect(out).toMatch(/cannot be decrypted/);
  });
});

describe("encryptContentForStorage", () => {
  it("stores ciphertext only and clears the plaintext field", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    const stored = mod.encryptContentForStorage("secret body");
    expect(stored.content).toBe("");
    expect(stored.contentEncrypted).toContain("v1.");
    expect(JSON.stringify(stored)).not.toContain("secret body");
  });

  it("stores nothing at all for attachment-only messages", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expect(mod.encryptContentForStorage("")).toEqual({
      content: "",
      contentEncrypted: null,
    });
  });

  it("keeps legacy plaintext when encryption is disabled", async () => {
    setKey(undefined);
    const mod = await loadModule();
    expect(mod.encryptContentForStorage("plain")).toEqual({
      content: "plain",
      contentEncrypted: null,
    });
  });
});

describe("isEncryptedPayload", () => {
  it("only recognises our own payload shape", async () => {
    setKey(KEY_A);
    const mod = await loadModule();
    expect(mod.isEncryptedPayload(mod.encryptMessage("x"))).toBe(true);
    expect(mod.isEncryptedPayload("v2.abc")).toBe(false);
    expect(mod.isEncryptedPayload("plain text")).toBe(false);
    expect(mod.isEncryptedPayload(null)).toBe(false);
  });
});

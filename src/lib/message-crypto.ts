/**
 * Message content encryption at rest — AES-256-GCM.
 *
 * Threat model / layers (see the implementation report):
 *   • at rest   — this module. Message text is never written to MongoDB in
 *                 the clear; only an authenticated ciphertext blob is stored
 *                 in `Message.contentEncrypted`.
 *   • in transit — TLS (HTTPS) covers client ⇄ Next.js server and
 *                 server ⇄ MongoDB (mongodb+srv). Nothing in this module can
 *                 or should replace TLS.
 *
 * Payload format (self-describing, so the algorithm can be rotated later):
 *   "v1." + base64url( iv[12] || authTag[16] || ciphertext[n] )
 *
 * The key comes from `MESSAGE_ENCRYPTION_KEY`. Accepted forms:
 *   • 64 hex chars            → used as the raw 32-byte key
 *   • 44-char base64 (32 B)   → used as the raw 32-byte key
 *   • anything else           → treated as a passphrase and stretched with
 *                               scrypt (deterministic salt) to 32 bytes
 *
 * `MESSAGE_ENCRYPTION_REQUIRED=true` turns a missing/invalid key into a hard
 * failure instead of the plaintext fallback. Without it we degrade to the
 * legacy plaintext field so an existing deployment keeps working, and the
 * read path transparently handles both.
 *
 * Nothing here ever logs plaintext content — failures return a neutral
 * placeholder instead.
 */

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12; // 96-bit nonce: the size GCM is optimised for
const TAG_BYTES = 16;
const PAYLOAD_VERSION = "v1";
const PAYLOAD_PREFIX = `${PAYLOAD_VERSION}.`;
const SCRYPT_SALT = "f0ck:message-content:v1";
const UNDECRYPTABLE_PLACEHOLDER = "[Encrypted message — cannot be decrypted]";

export const MESSAGE_ENCRYPTION_KEY_ENV = "MESSAGE_ENCRYPTION_KEY";
export const MESSAGE_ENCRYPTION_REQUIRED_ENV = "MESSAGE_ENCRYPTION_REQUIRED";

/** Raised for a malformed payload or a wrong/rotated key. Never carries plaintext. */
export class MessageCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageCryptoError";
  }
}

let cachedKey: Buffer | null | undefined;

function looksLike(value: string, encoding: "hex" | "base64"): boolean {
  const decoded = Buffer.from(value, encoding);
  if (decoded.length !== KEY_BYTES) return false;
  const trimmed = value.replace(/=+$/, "");
  return decoded.toString(encoding).replace(/=+$/, "") === trimmed;
}

/**
 * Resolves the 32-byte AES key from the environment. Cached after the first
 * call; returns `null` when no usable key is configured (encryption off).
 */
function resolveKey(): Buffer | null {
  if (cachedKey !== undefined) return cachedKey;

  const raw = process.env[MESSAGE_ENCRYPTION_KEY_ENV];
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) {
    cachedKey = null;
    return cachedKey;
  }

  if (looksLike(trimmed, "hex")) {
    cachedKey = Buffer.from(trimmed, "hex");
  } else if (looksLike(trimmed, "base64")) {
    cachedKey = Buffer.from(trimmed, "base64");
  } else {
    // Passphrase mode: deterministic so every process derives the same key.
    cachedKey = scryptSync(trimmed, SCRYPT_SALT, KEY_BYTES);
  }
  return cachedKey;
}

/** True when a usable key is configured and content will be encrypted on write. */
export function isMessageEncryptionEnabled(): boolean {
  return resolveKey() !== null;
}

/** True when a missing key must fail the request instead of falling back. */
export function isMessageEncryptionRequired(): boolean {
  // Fail closed by default in production: a deployment that forgets
  // MESSAGE_ENCRYPTION_KEY must not silently store DMs in cleartext.
  // Operators can still opt into the legacy plaintext fallback with
  // MESSAGE_ENCRYPTION_REQUIRED=false during a migration window.
  if (process.env.MESSAGE_ENCRYPTION_REQUIRED?.trim().toLowerCase() === "false") {
    return false;
  }
  if (process.env.MESSAGE_ENCRYPTION_REQUIRED?.trim().toLowerCase() === "true") {
    return true;
  }
  return process.env.NODE_ENV === "production";
}

/** True when a value looks like one of our own ciphertext payloads. */
export function isEncryptedPayload(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(PAYLOAD_PREFIX);
}

/**
 * Encrypts UTF-8 plaintext. Returns `null` when encryption is disabled — the
 * caller decides between the plaintext fallback and a hard error.
 */
export function encryptMessage(plaintext: string): string | null {
  const key = resolveKey();
  if (!key) return null;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(plaintext, "utf8")),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return PAYLOAD_PREFIX + Buffer.concat([iv, authTag, ciphertext]).toString("base64url");
}

/**
 * Decrypts a payload produced by `encryptMessage`.
 * @throws {MessageCryptoError} on a malformed payload or a wrong key
 *         (GCM authentication failure) — never on missing plaintext.
 */
export function decryptMessage(payload: string | null | undefined): string {
  if (payload === null || payload === undefined || payload === "") return "";

  const key = resolveKey();
  if (!key) {
    throw new MessageCryptoError(
      `${MESSAGE_ENCRYPTION_KEY_ENV} is not configured; cannot decrypt message content.`,
    );
  }

  const body = payload.startsWith(PAYLOAD_PREFIX)
    ? payload.slice(PAYLOAD_PREFIX.length)
    : payload;
  const raw = Buffer.from(body, "base64url");
  if (raw.length <= IV_BYTES + TAG_BYTES) {
    throw new MessageCryptoError("Encrypted message payload is truncated");
  }

  const iv = raw.subarray(0, IV_BYTES);
  const authTag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(IV_BYTES + TAG_BYTES);

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    // Authenticated decryption failed: wrong/rotated key or tampered data.
    throw new MessageCryptoError("Message content could not be authenticated");
  }
}

/** Non-throwing variant: returns `null` instead of raising. */
export function tryDecryptMessage(
  payload: string | null | undefined,
): string | null {
  try {
    return decryptMessage(payload);
  } catch {
    return null;
  }
}

export interface MessageContentFields {
  content?: string | null;
  contentEncrypted?: string | null;
}

/**
 * Reads message text from a stored document. New documents carry only
 * `contentEncrypted`; pre-migration documents still carry plaintext
 * `content` and are handed back as-is (they get re-encrypted lazily by
 * `reencryptLegacyMessage`).
 */
export function readMessageContent(doc: MessageContentFields | null | undefined): string {
  if (!doc) return "";
  if (isEncryptedPayload(doc.contentEncrypted)) {
    const plain = tryDecryptMessage(doc.contentEncrypted);
    // Never fall back to the legacy field: if the ciphertext is present it
    // is the only source of truth.
    return plain ?? UNDECRYPTABLE_PLACEHOLDER;
  }
  return typeof doc.content === "string" ? doc.content : "";
}

/**
 * Prepares a document for storage. Empty text (attachment-only messages)
 * stores no ciphertext at all. When encryption is off the legacy plaintext
 * field is kept so behaviour is unchanged.
 */
export function encryptContentForStorage(plaintext: string): {
  content: string;
  contentEncrypted: string | null;
} {
  if (!plaintext) return { content: "", contentEncrypted: null };
  const payload = encryptMessage(plaintext);
  if (!payload) return { content: plaintext, contentEncrypted: null };
  return { content: "", contentEncrypted: payload };
}

/**
 * One-shot, best-effort migration of a legacy plaintext document: encrypts
 * the text and drops the plaintext field. The `$set`/`$unset` pair runs under
 * the `contentEncrypted: null` condition so a concurrent writer cannot clobber
 * a newer value.
 */
export async function reencryptLegacyMessage(
  messageId: unknown,
  plaintext: string,
): Promise<boolean> {
  if (!plaintext) return false;
  const payload = encryptMessage(plaintext);
  if (!payload) return false;

  try {
    const Message = (await import("@/models/Message")).default;
    await Message.updateOne(
      { _id: messageId, contentEncrypted: null },
      { $set: { contentEncrypted: payload }, $unset: { content: "" } },
    );
    return true;
  } catch {
    // Best effort: a failed migration just means the plaintext stays put.
    return false;
  }
}

/** Short, content-free status line for UIs and reports. */
export function describeMessageEncryption(): string {
  if (isMessageEncryptionEnabled()) return "aes-256-gcm";
  return isMessageEncryptionRequired() ? "required-but-unconfigured" : "disabled";
}

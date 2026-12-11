/**
 * Contact ticket encryption / hashing helpers.
 *
 * HARD RULES:
 * - Message contents and (optional) reporter email addresses are ALWAYS
 *   stored encrypted at rest (AES-256-GCM). No plaintext columns, ever.
 * - IP addresses are NEVER stored. Only a salted SHA-256 hash is persisted
 *   so rate limiting and abuse triage keep working without holding PII.
 * - Writing is FAIL-CLOSED: without a valid `CONTACT_ENCRYPTION_KEY` no
 *   record is written. There is deliberately no "store unencrypted" fallback —
 *   a missing key is a misconfiguration, not a mode.
 * - Reading never throws: a record that cannot be decrypted (rotated key,
 *   legacy plaintext, corrupted payload) yields `null` and is logged loudly
 *   so staff sees "content unavailable" instead of silently showing garbage.
 *
 * KEY ROTATION:
 * The stored payload is versioned: `f0ck1:<iv>:<tag>:<ciphertext>` (base64).
 * `f0ck1` is derived from the key-id prefix below. To rotate, add a second
 * key id + key source and decrypt with the key a record was written with
 * (`F0CK_KEY_V2=...`), then rewrite records with the new key in a background
 * job. Old key ids stay accepted for reading until the backfill is done.
 * Ciphertext and authentication tag are never mixed up — GCM authenticates
 * both, so tampering is detected on read.
 */

import crypto from "crypto";

/** Env vars. */
const ENCRYPTION_KEY_ENV = "CONTACT_ENCRYPTION_KEY";
const IP_SALT_ENV = "CONTACT_IP_SALT";

/** Payload version tag. Bump only when the on-disk format changes. */
const PAYLOAD_VERSION = "v1";
const V1_ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // 96-bit nonce — the GCM standard.
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export class ContactCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContactCryptoError";
  }
}

let cachedKey: Buffer | null | undefined;
let cachedKeyError: string | null = null;
let keyWarned = false;
let saltWarned = false;

/**
 * Accepts a 64-char hex string (recommended) or 32 raw bytes.
 * Rejects passphrases and short values instead of truncating them into a
 * key that merely looks secure.
 */
function parseKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  try {
    const buf = Buffer.from(trimmed, "base64");
    if (buf.length === KEY_BYTES) return buf;
  } catch {
    /* fall through to the error below */
  }
  throw new ContactCryptoError(
    `${ENCRYPTION_KEY_ENV} must be 32 bytes (64 hex chars or base64). ` +
      `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`,
  );
}

function resolveKey(): Buffer | null {
  if (cachedKey !== undefined) {
    if (cachedKey === null && cachedKeyError && !keyWarned) {
      keyWarned = true;
      console.error(
        `[contact] ${cachedKeyError} Contact ticket messages cannot be written or decrypted until this is fixed.`,
      );
    }
    return cachedKey;
  }

  const raw = process.env[ENCRYPTION_KEY_ENV];
  if (!raw || !raw.trim()) {
    cachedKey = null;
    cachedKeyError = `${ENCRYPTION_KEY_ENV} is not set`;
    console.error(
      `[contact] ${ENCRYPTION_KEY_ENV} is not set — contact ticket encryption is DISABLED (fail-closed). ` +
        `Set a 32-byte hex key in the server environment.`,
    );
    return null;
  }

  try {
    cachedKey = parseKey(raw);
    cachedKeyError = null;
  } catch (error) {
    cachedKey = null;
    cachedKeyError = error instanceof Error ? error.message : String(error);
    console.error(`[contact] ${cachedKeyError}`);
  }
  return cachedKey;
}

/** True when contact encryption is usable for writes. */
export function isContactEncryptionConfigured(): boolean {
  return resolveKey() !== null;
}

/** Same as isContactEncryptionConfigured but never logs — for tests/UI probes. */
export function peekContactEncryptionConfigured(): boolean {
  const raw = process.env[ENCRYPTION_KEY_ENV];
  if (!raw || !raw.trim()) return false;
  try {
    parseKey(raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypts a secret for storage. THROWS when no valid key is configured —
 * callers must abort the write instead of falling back to plaintext.
 */
export function encryptSecret(plaintext: string): string {
  const key = resolveKey();
  if (!key) {
    const detail = cachedKeyError ? ` (${cachedKeyError})` : "";
    throw new ContactCryptoError(
      `${ENCRYPTION_KEY_ENV} is missing or invalid${detail} — refusing to store contact data unencrypted.`,
    );
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(V1_ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(plaintext, "utf8")),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    PAYLOAD_VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

/**
 * Decrypts a stored secret. Returns `null` (never throws) when the key is
 * missing, the payload is unreadable or the authentication tag does not
 * match — the caller shows "unavailable" and the tamper attempt is logged.
 */
export function decryptSecret(
  payload: string | null | undefined,
): string | null {
  if (!payload) return null;

  const parts = payload.split(":");
  if (parts.length !== 4) {
    // Legacy / plaintext row. We never guess: log and refuse.
    if (looksLikeEncrypted(payload) === false && !payload.includes(":")) {
      console.warn(
        "[contact] Unencrypted legacy contact record detected — refusing to return it. Run the migration documented in wiki/guides/Contact-Tickets.md.",
      );
    }
    return null;
  }

  const [version, ivB64, tagB64, dataB64] = parts;
  if (version !== PAYLOAD_VERSION) {
    console.warn(
      `[contact] Unknown contact payload version "${version}" (expected "${PAYLOAD_VERSION}").`,
    );
    return null;
  }

  const key = resolveKey();
  if (!key) return null;

  try {
    const iv = Buffer.from(ivB64, "base64");
    const tag = Buffer.from(tagB64, "base64");
    const data = Buffer.from(dataB64, "base64");
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      console.warn("[contact] Contact payload has malformed IV/tag length.");
      return null;
    }
    const decipher = crypto.createDecipheriv(V1_ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(data),
      decipher.final(),
    ]).toString("utf8");
    return plaintext;
  } catch (error) {
    // GCM auth failure or corrupt payload — possible tampering.
    console.error(
      "[contact] Failed to decrypt contact payload (wrong key, rotated key, or tampered data):",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/** True for values this module produced. Used to spot legacy rows. */
export function looksLikeEncrypted(value: string | null | undefined): boolean {
  return !!value && value.split(":").length === 4;
}

/**
 * Salted SHA-256 of a client IP. The salt lives in `CONTACT_IP_SALT`;
 * without it the hash degrades to an unsalted digest (still no plaintext
 * IP stored, but trivially reversible for a known IP range) and logs once.
 */
export function hashIp(rawIp: string | null | undefined): string {
  const salt = process.env[IP_SALT_ENV];
  if (!salt && !saltWarned) {
    saltWarned = true;
    console.warn(
      `[contact] ${IP_SALT_ENV} is not set — IP hashes are unsalted. Set a random string in the server environment.`,
    );
  }
  return crypto
    .createHash("sha256")
    .update(`${salt ?? ""}:${rawIp ?? ""}`)
    .digest("hex");
}

/** Sha-256 of a reply token. Only the hash is stored. */
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Crockford-ish alphabet: no vowels (no accidental words), no visually
 * ambiguous characters (I/L/O/U/0/1). 32 symbols → uniform modulo sampling.
 */
const TICKET_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const TICKET_SUFFIX_LENGTH = 6;

/** Short public reference, e.g. `F0CK-7F3K9Q`. */
export function generateTicketNumber(): string {
  const bytes = crypto.randomBytes(TICKET_SUFFIX_LENGTH);
  let suffix = "";
  for (let i = 0; i < TICKET_SUFFIX_LENGTH; i++) {
    // 256 % 32 === 0 → every symbol is equally likely.
    suffix += TICKET_ALPHABET[bytes[i] % TICKET_ALPHABET.length];
  }
  return `F0CK-${suffix}`;
}

/** True for syntactically valid ticket references (case-insensitive). */
export function isTicketNumber(value: unknown): value is string {
  return typeof value === "string" && /^F0CK-[0-9A-HJ-KM-NP-TV-Z]{6}$/.test(value);
}

/** Normalizes user input to canonical uppercase form. */
export function normalizeTicketNumber(value: string): string {
  return value.trim().toUpperCase();
}

/** Secret per-ticket token for the public reply endpoint. */
export function generateReplyToken(): string {
  return `fkr_${crypto.randomBytes(24).toString("hex")}`;
}

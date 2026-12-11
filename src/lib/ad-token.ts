/**
 * Shared AD-token helpers (single source of truth, server-only).
 *
 * AD posts are linked via rotating URLs (`/post/<token>`) while the
 * canonical URL stays stable (`/post/<id>`). The URL deliberately looks like
 * a normal post URL: there is no `ad-` marker any more, so an ad blocker
 * cannot match the link by name.
 *
 * Every server route that accepts a post route id MUST resolve the token via
 * `resolvePostRouteId()` / `resolveAdToken()` before doing a DB lookup —
 * otherwise comment lists, comment creation and status checks silently break
 * on AD pages (empty lists / 404s / dead buttons) and the advertising loses
 * its value.
 *
 * Token formats
 * -------------
 * Rotated (current): version byte + random IV + AES-256-GCM tag + ciphertext.
 * The ciphertext holds `<version>:<numericId>:<issuedAt>:<nonce>`. Every call
 * to `generateAdToken()` uses a fresh IV and nonce, so the same ad yields a
 * different, opaque URL on every render and an ad blocker cannot pin one.
 *
 * The binary blob is encoded in `AD_TOKEN_ALPHABET`, a base32-like radix-29
 * alphabet that contains neither `a` nor `d` (and no `i`, `l`, `o`, `0`, `1`).
 * A token can therefore never contain the substring "ad" (case-insensitive),
 * which is what the ad-blocker resistance of the bare `/post/<token>` URL
 * relies on.
 *
 * Legacy (still accepted, never broken):
 *   - pre-alphabet rotated tokens: base64url of the same AES-GCM blob
 *     (issued before the alphabet change; links stay valid until they age out)
 *   - `ad-<token>` prefixed URLs of every generation
 *   - the very old `base64url(<id>:<epoch>:<hmac>)` format, verified by
 *     signature only: the old 5-minute epoch window is deliberately NOT
 *     enforced anymore, otherwise links that are already out in the wild
 *     would stop working.
 */

import crypto from "crypto";

/** How long a rotated ad token stays valid after it was issued. */
export const AD_TOKEN_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Radix-29 alphabet for the URL token. Contains no `a` and no `d` (so the
 * string "ad" can never appear), and no `i`/`l`/`o`/`0`/`1` look-alikes.
 */
export const AD_TOKEN_ALPHABET = "bcdefghjkmnpqrstuvwxyz23456789";

/** Shortest string that can still be a token (tokens are ~110 chars). */
export const AD_TOKEN_MIN_LENGTH = 20;

/** Tolerated clock skew for tokens minted "in the future". */
const AD_TOKEN_CLOCK_SKEW_MS = 5 * 60 * 1000;

const AD_TOKEN_VERSION = 2;
const AD_TOKEN_IV_BYTES = 12;
const AD_TOKEN_TAG_BYTES = 16;
const LEGACY_TOKEN_SIG_LENGTH = 16;
const AD_TOKEN_RADIX = BigInt(AD_TOKEN_ALPHABET.length);

function adSecret(): string {
  return process.env.AD_TOKEN_SECRET || "f0ck-ad-default-secret";
}

function adEncryptionKey(): Buffer {
  return crypto
    .createHash("sha256")
    .update(`ad-token:v${AD_TOKEN_VERSION}:${adSecret()}`)
    .digest();
}

function legacySignature(payload: string): string {
  return crypto
    .createHmac("sha256", adSecret())
    .update(payload)
    .digest("base64url")
    .slice(0, LEGACY_TOKEN_SIG_LENGTH);
}

/**
 * BigInt helpers as constructor calls — the repo compiles with
 * `target: "ES2017"`, where BigInt *literals* (`0n`) are a compile error.
 */
const BIG_ZERO = BigInt(0);
const BIG_BITS_PER_BYTE = BigInt(8);
const BIG_HEX_RADIX = BigInt(16);

/** Encodes the binary blob as a big-endian number in `AD_TOKEN_ALPHABET`. */
function encodeAdTokenBytes(bytes: Buffer): string {
  let value = BIG_ZERO;
  for (const byte of bytes) {
    value = (value << BIG_BITS_PER_BYTE) | BigInt(byte);
  }

  let out = "";
  while (value > BIG_ZERO) {
    const remainder = Number(value % AD_TOKEN_RADIX);
    out = AD_TOKEN_ALPHABET[remainder] + out;
    value /= AD_TOKEN_RADIX;
  }
  // The first byte is always AD_TOKEN_VERSION (non-zero), so no leading
  // zero padding is needed for a lossless round-trip.
  return out;
}

/** Inverse of `encodeAdTokenBytes`. Returns null for foreign characters. */
function decodeAdTokenString(token: string): Buffer | null {
  let value = BIG_ZERO;
  for (const char of token) {
    const index = AD_TOKEN_ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = value * AD_TOKEN_RADIX + BigInt(index);
  }
  if (value === BIG_ZERO) return null;

  let hex = value.toString(Number(BIG_HEX_RADIX));
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  return Buffer.from(hex, "hex");
}

/** True when the string could be one of our current-format tokens. */
function hasAdTokenShape(value: string): boolean {
  if (value.length < AD_TOKEN_MIN_LENGTH) return false;
  for (const char of value) {
    if (AD_TOKEN_ALPHABET.indexOf(char) === -1) return false;
  }
  return true;
}

/**
 * Mints a fresh ad token. The numeric post id is encrypted (never present
 * in the URL), and IV + nonce make every token unique.
 */
export function generateAdToken(numericId: number): string {
  const issuedAt = Date.now();
  const nonce = crypto.randomBytes(9).toString("base64url");
  const iv = crypto.randomBytes(AD_TOKEN_IV_BYTES);
  const payload = `${AD_TOKEN_VERSION}:${numericId}:${issuedAt}:${nonce}`;

  const cipher = crypto.createCipheriv("aes-256-gcm", adEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(payload, "utf8"),
    cipher.final(),
  ]);

  return encodeAdTokenBytes(
    Buffer.concat([
      Buffer.from([AD_TOKEN_VERSION]),
      iv,
      cipher.getAuthTag(),
      ciphertext,
    ]),
  );
}

function resolveRotatedToken(raw: Buffer): number | null {
  const headerLength = 1 + AD_TOKEN_IV_BYTES + AD_TOKEN_TAG_BYTES;
  if (raw.length <= headerLength) return null;

  const iv = raw.subarray(1, 1 + AD_TOKEN_IV_BYTES);
  const tag = raw.subarray(1 + AD_TOKEN_IV_BYTES, headerLength);
  const ciphertext = raw.subarray(headerLength);

  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      adEncryptionKey(),
      iv,
    );
    decipher.setAuthTag(tag);
    const payload = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");

    const parts = payload.split(":");
    if (parts.length !== 4) return null;
    const [version, idStr, issuedStr, nonce] = parts;
    if (version !== String(AD_TOKEN_VERSION) || !nonce) return null;
    if (!/^\d+$/.test(idStr) || !/^\d+$/.test(issuedStr)) return null;

    const numericId = Number(idStr);
    const issuedAt = Number(issuedStr);
    if (!Number.isSafeInteger(numericId) || !Number.isSafeInteger(issuedAt)) {
      return null;
    }

    const age = Date.now() - issuedAt;
    if (age > AD_TOKEN_MAX_AGE_MS || age < -AD_TOKEN_CLOCK_SKEW_MS) {
      return null;
    }
    return numericId;
  } catch {
    return null;
  }
}

/**
 * Pre-rotation token: `<id>:<epoch>:<sig>`. Signature is checked with a
 * constant-time compare; the epoch is intentionally not re-checked so every
 * already-issued link keeps resolving.
 */
function resolveLegacyToken(decoded: string): number | null {
  const parts = decoded.split(":");
  if (parts.length !== 3) return null;
  const [idStr, epochStr, sig] = parts;
  if (!/^\d+$/.test(idStr) || !/^\d+$/.test(epochStr)) return null;

  const expected = Buffer.from(legacySignature(`${idStr}:${epochStr}`));
  const actual = Buffer.from(sig);
  if (
    actual.length !== expected.length ||
    !crypto.timingSafeEqual(actual, expected)
  ) {
    return null;
  }

  const numericId = Number(idStr);
  return Number.isSafeInteger(numericId) ? numericId : null;
}

/**
 * Resolves an ad token to the numeric post id.
 *
 * Accepts the current bare token (`/post/<token>`), the legacy
 * `ad-<token>` form and pre-alphabet base64url tokens. The alphabet form is
 * tried first; both formats are authenticated (GCM tag / HMAC), so falling
 * back is safe and cannot turn a forged token into a hit.
 */
export function resolveAdToken(token: string): number | null {
  if (typeof token !== "string") return null;
  let value = token.trim();
  // Old links kept the `ad-` marker — they must never break.
  if (value.startsWith("ad-")) value = value.slice(3).trim();
  if (!value) return null;

  const packed = decodeAdTokenString(value);
  if (packed) {
    const fromAlphabet = resolveRotatedToken(packed);
    if (fromAlphabet !== null) return fromAlphabet;
  }

  try {
    const raw = Buffer.from(value, "base64url");
    if (raw.length === 0) return null;
    // Legacy tokens decode to ASCII starting with the numeric id (a digit),
    // so the binary version byte reliably separates the two formats.
    if (raw[0] === AD_TOKEN_VERSION) return resolveRotatedToken(raw);
    return resolveLegacyToken(raw.toString("utf-8"));
  } catch {
    return null;
  }
}

/**
 * Maps a post route id to a canonical lookup id.
 * - `"ad-<token>"`        → numeric id string (null when the token is invalid/expired)
 * - bare token            → numeric id string (null when invalid/expired)
 * - numeric / ObjectId    → trimmed passthrough
 * - anything else         → trimmed passthrough (legacy behaviour)
 *
 * The numeric/ObjectId checks run FIRST so a hex post id can never be
 * mistaken for a token.
 */
export function resolvePostRouteId(
  rawId: string | number | null | undefined,
): string | null {
  if (rawId === null || rawId === undefined) return null;
  const v = String(rawId).trim();
  if (!v) return null;

  if (v.startsWith("ad-")) {
    const numericId = resolveAdToken(v.slice(3));
    return numericId === null ? null : String(numericId);
  }

  // Numeric post id (`id` / `numericId`).
  if (/^\d+$/.test(v)) return v;
  // Mongo ObjectId — checked before the token shape so 24-char hex ids that
  // happen to use only token-alphabet characters are never decoded.
  if (/^[0-9a-f]{24}$/i.test(v)) return v;

  if (hasAdTokenShape(v)) {
    const numericId = resolveAdToken(v);
    return numericId === null ? null : String(numericId);
  }

  return v;
}

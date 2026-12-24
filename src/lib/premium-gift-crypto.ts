import crypto from "node:crypto";
import {
  PREMIUM_GIFT_TOKEN_HEX_LENGTH,
  PREMIUM_GIFT_TOKEN_PREFIX,
  isGiftLinkToken,
} from "@/lib/premium-gifts";

const PASS_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function giftKey(): Buffer {
  const secret =
    process.env.NEXTAUTH_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.CONTACT_ENCRYPTION_KEY ||
    "";
  if (!secret) {
    throw new Error("NEXTAUTH_SECRET is required to create or decrypt Premium gift links");
  }
  return crypto
    .createHash("sha256")
    .update(`f0ck-premium-gift:${secret}`)
    .digest();
}

export function generateGiftToken(): string {
  return `${PREMIUM_GIFT_TOKEN_PREFIX}${crypto
    .randomBytes(PREMIUM_GIFT_TOKEN_HEX_LENGTH / 2)
    .toString("hex")}`;
}

export function hashGiftToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function encryptGiftToken(token: string): string {
  const key = giftKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    PASS_VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

export function decryptGiftToken(payload: unknown): string | null {
  if (typeof payload !== "string" || !payload.startsWith(`${PASS_VERSION}:`)) {
    return null;
  }
  try {
    const [version, ivB64, tagB64, dataB64] = payload.split(":");
    if (version !== PASS_VERSION || !ivB64 || !tagB64 || !dataB64) return null;
    const key = giftKey();
    const iv = Buffer.from(ivB64, "base64");
    const tag = Buffer.from(tagB64, "base64");
    const data = Buffer.from(dataB64, "base64");
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const token = Buffer.concat([decipher.update(data), decipher.final()]).toString(
      "utf8",
    );
    return isGiftLinkToken(token) ? token : null;
  } catch {
    return null;
  }
}

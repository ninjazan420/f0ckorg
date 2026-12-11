/**
 * Pure tier helpers for Private Messaging (no I/O — safe for vitest).
 *
 * Tier model:
 *  - Free: max 10 conversations, max 50 sent messages/day,
 *    attachments up to 10 MB each, max 5 per message.
 *  - Premium-like roles (premium / moderator / admin): unlimited
 *    conversations, unlimited messages/day, attachments up to 50 MB each.
 *
 * Server enforcement lives in `src/app/api/conversations/**` and checks
 * REAL state (conversation count, messages sent today, real upload bytes
 * verified via magic bytes). This module only computes the limits so the
 * client UI and the server agree on one source of truth.
 */

export const FREE_MAX_CONVERSATIONS = 10;
export const FREE_DAILY_MESSAGE_LIMIT = 50;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;

export const FREE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024; // 10MB
export const PREMIUM_ATTACHMENT_MAX_BYTES = 50 * 1024 * 1024; // 50MB

/** MIME types accepted as message attachments (magic-byte verified server-side). */
export const ALLOWED_ATTACHMENT_MIMES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "video/mp4",
  "video/webm",
] as const;

export type AttachmentMeta = {
  url: string;
  name: string;
  size: number;
  mime: string;
};

/** Max attachment bytes for the tier. */
export function attachmentSizeLimitBytes(isPremium: boolean): number {
  return isPremium ? PREMIUM_ATTACHMENT_MAX_BYTES : FREE_ATTACHMENT_MAX_BYTES;
}

/** May this user open another conversation? Premium (-1) is unlimited. */
export function canCreateConversation(
  currentCount: number,
  isPremium: boolean,
): { allowed: boolean; reason?: string } {
  if (isPremium) return { allowed: true };
  if (currentCount >= FREE_MAX_CONVERSATIONS) {
    return {
      allowed: false,
      reason: `Free accounts are limited to ${FREE_MAX_CONVERSATIONS} conversations. Upgrade to Premium for unlimited conversations.`,
    };
  }
  return { allowed: true };
}

/** May this user send another message today? Premium is unlimited. */
export function canSendMessage(
  sentToday: number,
  isPremium: boolean,
): { allowed: boolean; reason?: string } {
  if (isPremium) return { allowed: true };
  if (sentToday >= FREE_DAILY_MESSAGE_LIMIT) {
    return {
      allowed: false,
      reason: `Free accounts are limited to ${FREE_DAILY_MESSAGE_LIMIT} messages per day. Upgrade to Premium for unlimited messaging.`,
    };
  }
  return { allowed: true };
}

/**
 * Validates attachment metadata against tier caps. Pure: checks count,
 * declared size, MIME whitelist and URL shape. The API route additionally
 * verifies real bytes (size + magic bytes) for direct uploads.
 */
export function validateAttachments(
  attachments: unknown,
  isPremium: boolean,
): { ok: true; value: AttachmentMeta[] } | { ok: false; error: string } {
  if (attachments === undefined || attachments === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(attachments)) {
    return { ok: false, error: "Attachments must be an array." };
  }
  if (attachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return {
      ok: false,
      error: `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`,
    };
  }
  const limit = attachmentSizeLimitBytes(isPremium);
  const out: AttachmentMeta[] = [];
  for (const a of attachments) {
    const rec = a as Record<string, unknown>;
    const url = typeof rec?.url === "string" ? rec.url : "";
    const name = typeof rec?.name === "string" ? rec.name.slice(0, 120) : "attachment";
    const size = typeof rec?.size === "number" ? rec.size : NaN;
    const mime = typeof rec?.mime === "string" ? rec.mime : "";
    if (!url || (!url.startsWith("https://") && !url.startsWith("/uploads/"))) {
      return {
        ok: false,
        error: "Attachment URLs must be https:// or app-hosted /uploads/ paths.",
      };
    }
    if (!(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(mime)) {
      return { ok: false, error: `Attachment type "${mime || "unknown"}" is not allowed.` };
    }
    if (!Number.isFinite(size) || size <= 0 || size > limit) {
      const mb = Math.round(limit / (1024 * 1024));
      return {
        ok: false,
        error: `Attachment "${name}" exceeds the ${mb}MB ${isPremium ? "Premium" : "free"} limit.`,
      };
    }
    out.push({ url, name, size, mime });
  }
  return { ok: true, value: out };
}

/** Validates message text. Returns the trimmed content or an error. */
export function validateMessageContent(
  content: unknown,
  attachmentCount: number,
): { ok: true; value: string } | { ok: false; error: string } {
  const text = typeof content === "string" ? content.trim() : "";
  if (text.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Message must be at most ${MAX_MESSAGE_LENGTH} characters.`,
    };
  }
  if (!text && attachmentCount === 0) {
    return { ok: false, error: "Message must contain text or an attachment." };
  }
  return { ok: true, value: text };
}

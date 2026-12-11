/**
 * Pure validation / classification helpers for the contact ticket system.
 * No mongoose, no Next.js — importable from API routes and unit tests.
 */

import {
  CONTACT_CATEGORIES,
  type ContactCategory,
  type ContactPriority,
} from "@/models/ContactTicket";

export { CONTACT_CATEGORIES };
export type { ContactCategory, ContactPriority };

export const SUBJECT_MIN = 5;
export const SUBJECT_MAX = 120;
export const MESSAGE_MIN = 20;
export const MESSAGE_MAX = 5000;

/** Labels are user-facing — keep them in English like the rest of the site. */
export const CATEGORY_LABELS: Record<ContactCategory, string> = {
  general: "General question",
  bug: "Bug report",
  abuse: "Abuse or rule violation",
  dmca: "DMCA / legal takedown",
  appeal: "Moderation appeal",
  other: "Other",
};

export const CATEGORY_DESCRIPTIONS: Record<ContactCategory, string> = {
  general: "Questions about the site, features or your account",
  bug: "Something is broken, slow or looks wrong",
  abuse: "Report illegal content, CSAM, doxxing or harassment",
  dmca: "Copyright or trademark takedown request",
  appeal: "Appeal a ban, removal or moderation decision",
  other: "Anything that does not fit the categories above",
};

/**
 * DMCA and abuse must never sit at the bottom of the queue: legal clocks
 * run, and CSAM/abuse escalations are time-critical.
 */
export function priorityForCategory(category: ContactCategory): ContactPriority {
  return category === "dmca" || category === "abuse" ? "high" : "normal";
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

export function isValidEmail(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length > 254) return false;
  if (trimmed.includes("\n") || trimmed.includes("\r")) return false;
  return EMAIL_RE.test(trimmed);
}

export function isContactCategory(value: unknown): value is ContactCategory {
  return (
    typeof value === "string" &&
    (CONTACT_CATEGORIES as readonly string[]).includes(value)
  );
}

export type ContactInput = {
  category: ContactCategory;
  email: string | null;
  subject: string;
  message: string;
};

export type ValidationResult =
  | { ok: true; value: ContactInput }
  | { ok: false; error: string; field?: string };

/**
 * Collapses whitespace-only padding and normalizes newlines. CRLF is
 * normalized so stored messages are stable across clients.
 */
export function normalizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n?/g, "\n").trim();
}

/** Validates a public contact submission. Never throws. */
export function validateContactInput(body: unknown): ValidationResult {
  const raw = (body ?? {}) as Record<string, unknown>;

  const category = raw.category;
  if (!isContactCategory(category)) {
    return {
      ok: false,
      error: "Please pick a category.",
      field: "category",
    };
  }

  const subject = normalizeText(raw.subject);
  if (subject.length < SUBJECT_MIN) {
    return {
      ok: false,
      error: `The subject needs at least ${SUBJECT_MIN} characters.`,
      field: "subject",
    };
  }
  if (subject.length > SUBJECT_MAX) {
    return {
      ok: false,
      error: `The subject may not exceed ${SUBJECT_MAX} characters.`,
      field: "subject",
    };
  }

  const message = normalizeText(raw.message);
  if (message.length < MESSAGE_MIN) {
    return {
      ok: false,
      error: `The message needs at least ${MESSAGE_MIN} characters so a moderator can act on it.`,
      field: "message",
    };
  }
  if (message.length > MESSAGE_MAX) {
    return {
      ok: false,
      error: `The message may not exceed ${MESSAGE_MAX} characters.`,
      field: "message",
    };
  }

  // Email is optional. An invalid address is rejected rather than silently
  // dropped: a reporter who expects an answer must not be ignored.
  let email: string | null = null;
  if (typeof raw.email === "string" && raw.email.trim() !== "") {
    if (!isValidEmail(raw.email)) {
      return {
        ok: false,
        error: "That email address does not look valid.",
        field: "email",
      };
    }
    email = raw.email.trim();
  }

  return { ok: true, value: { category, email, subject, message } };
}

/**
 * Honeypot: a hidden input only bots fill in. Anything other than an empty
 * string means "drop it" — we answer 200 so the bot learns nothing.
 */
export function isHoneypotClean(body: unknown): boolean {
  const raw = (body ?? {}) as Record<string, unknown>;
  return normalizeText(raw.website) === "";
}

/**
 * Sub-second form submissions are scripts, not humans. The value is a
 * client-side timestamp; the server only rejects absurdly fast fills.
 */
export const MIN_FORM_FILL_MS = 2000;

export function isFillTimePlausible(
  startedAt: unknown,
  now: number = Date.now(),
): boolean {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return true;
  if (startedAt <= 0 || startedAt > now) return true; // broken clock → don't block
  return now - startedAt >= MIN_FORM_FILL_MS;
}

/** Shortens a User-Agent for storage (no full fingerprints kept). */
export function truncateUserAgent(userAgent: string | null): string {
  if (!userAgent) return "";
  const cleaned = userAgent.replace(/[\r\n]+/g, " ").trim();
  return cleaned.slice(0, 200);
}

/** Preview used in staff mails and the queue list. */
export function previewText(text: string, max = 200): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= max) return singleLine;
  return `${singleLine.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Client-side rules for the premium "Suggest tags" button (pure, no I/O).
 *
 * The server owns the truth (`POST /api/ai/auto-tag` gates on premium/staff and
 * rate-limits per user), but the UI must decide three things without an extra
 * round-trip:
 *
 *   1. whether to render the button at all,
 *   2. which suggestions to show as chips (never touching the saved tags),
 *   3. what to do with an error status (hide, disable, or just toast).
 *
 * Keeping that in one pure module makes the 401/403/429/502/503 matrix testable
 * without React, a route or a database.
 */

import { isPremiumRole } from "@/lib/premium-limits";

/** Hard cap of chips the sidecar may return (mirrors `MAX_AUTO_TAG_SUGGESTIONS`). */
export const AUTO_TAG_MAX_CHIPS = 8;
/** Longest accepted suggestion label (mirrors the upload tag limit). */
export const AUTO_TAG_MAX_LABEL_LENGTH = 50;

export interface TagSuggestion {
  label: string;
  score?: number;
}

/**
 * Normalises one suggestion label the way tags are stored: lowercase, trimmed,
 * spaces as underscores. Returns null for unusable input.
 */
export function normalizeSuggestedTagLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (!value || value.length > AUTO_TAG_MAX_LABEL_LENGTH) return null;
  return value;
}

/**
 * Builds the chip list for the tag editor: suggestions that are not already on
 * the post, de-duplicated, order preserved (relevance), capped at `limit`.
 *
 * Accepts strings or `{ label }` / `{ tag }` / `{ name }` objects so the
 * component never has to trust the exact sidecar shape.
 */
export function mergeTagSuggestions(
  current: readonly string[],
  suggestions: readonly unknown[] | null | undefined,
  limit: number = AUTO_TAG_MAX_CHIPS,
): string[] {
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : AUTO_TAG_MAX_CHIPS;

  const taken = new Set<string>();
  for (const tag of current) {
    const normalized = normalizeSuggestedTagLabel(String(tag ?? ""));
    if (normalized) taken.add(normalized);
  }

  const merged: string[] = [];
  for (const entry of suggestions ?? []) {
    if (merged.length >= max) break;

    let rawLabel: unknown = entry;
    if (entry && typeof entry === "object") {
      const record = entry as { label?: unknown; tag?: unknown; name?: unknown };
      rawLabel = record.label ?? record.tag ?? record.name;
    }

    const label = normalizeSuggestedTagLabel(rawLabel);
    if (!label || taken.has(label)) continue;
    taken.add(label);
    merged.push(label);
  }

  return merged;
}

export interface AutoTagOfferingInput {
  authenticated?: boolean;
  role?: string | null;
  /** Server-verified premium flag when the caller already has it. */
  premium?: boolean;
  /** True when the viewer uploaded the post they are looking at. */
  isUploader?: boolean;
}

/**
 * Whether the "Suggest tags" button may be rendered.
 *
 * Premium/staff always, the post's uploader always (their own content), nobody
 * else. A signed-in user without premium who is not the uploader never sees it;
 * if the server still answers 403 the button is hidden after the first click.
 */
export function canOfferAutoTag(input: AutoTagOfferingInput): boolean {
  if (input.authenticated !== true) return false;
  if (input.isUploader === true) return true;
  if (input.premium === true) return true;
  return isPremiumRole(input.role);
}

/**
 * What the UI does with a failed auto-tag call:
 *
 *   - 401 / 403 → hide the button (session expired, or not entitled),
 *   - 502 / 503 → keep it rendered but disabled ("unavailable right now"),
 *   - everything else (400, 404, 429, 500, …) → keep it usable, show a toast.
 */
export type AutoTagErrorAction = "hide" | "disable" | "toast";

export function autoTagErrorDisposition(status: number): AutoTagErrorAction {
  if (status === 401 || status === 403) return "hide";
  if (status === 502 || status === 503) return "disable";
  return "toast";
}

/** Cleanup message for a failed suggestion call (English, actionable). */
export function autoTagErrorMessage(status: number): string {
  switch (status) {
    case 429:
      return "Too many tag suggestions. Please try again in a bit.";
    case 503:
      return "Auto-tagging is not available on this server.";
    case 502:
      return "The tagging service is unavailable right now.";
    case 401:
      return "Sign in to use auto-tagging.";
    case 403:
      return "Auto-tagging is a premium feature.";
    default:
      return "Could not load tag suggestions.";
  }
}

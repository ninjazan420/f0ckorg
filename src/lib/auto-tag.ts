/**
 * Premium auto-tagging (suggestions only).
 *
 * The sidecar receives an image URL and answers with tag chips; nothing is ever
 * written to the post. Because the sidecar performs the fetch, the API must not
 * become an SSRF proxy: only same-origin `/uploads/...` paths and `f0ck.org`
 * URLs are allowed through (`isAllowedAutoTagImageUrl`).
 *
 * Contract (see docs/ops/7.0.0-search-architecture.md):
 *
 *   POST {AUTO_TAG_URL}/tags
 *   body    { imageUrl }
 *   headers Authorization: Bearer {AUTO_TAG_TOKEN}   (optional)
 *   reply   { tags: [{ label: string, score?: number }] }
 */

import { fetchJson } from "@/lib/http-json";
import { isStaffRole } from "@/lib/premium-entitlement";
import { sidecarEndpoint } from "@/lib/embeddings/clip";
import { hasControlCharacters, normalizeSearchTag } from "@/lib/search";
import { warnOnce } from "./embeddings/log";

const DEFAULT_TIMEOUT_MS = 8_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 30_000;

/** Hard cap on returned suggestions. */
export const MAX_AUTO_TAG_SUGGESTIONS = 8;
/** Longest accepted label (matches the upload tag limit). */
const MAX_TAG_LABEL_LENGTH = 50;
/** Longest accepted image URL before it is rejected outright. */
const MAX_IMAGE_URL_LENGTH = 2_048;

/** Hosts (and their subdomains) the sidecar may fetch from. */
const ALLOWED_IMAGE_HOSTS = ["f0ck.org"] as const;

export interface AutoTagSuggestion {
  label: string;
  score: number;
}

export function autoTagBaseUrl(): string | null {
  const raw = (process.env.AUTO_TAG_URL || "").trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function isAutoTagConfigured(): boolean {
  return autoTagBaseUrl() !== null;
}

export function autoTagTimeoutMs(): number {
  const parsed = Number(process.env.AUTO_TAG_TIMEOUT_MS);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(parsed)));
}

/**
 * SSRF guard. Accepts exactly two shapes:
 *
 *   - a same-origin upload path: `/uploads/<...>` (no traversal, no scheme,
 *     no query/hash);
 *   - an `https://` URL on `f0ck.org` or one of its subdomains.
 *
 * Everything else — private IPs, localhost, metadata endpoints, other hosts,
 * `data:`/`file:`/`javascript:` schemes, protocol-relative URLs — is rejected.
 */
export function isAllowedAutoTagImageUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const value = raw.trim();
  if (!value || value.length > MAX_IMAGE_URL_LENGTH) return false;
  if (hasControlCharacters(value)) return false;
  // Protocol-relative ("//evil.example/x.png") looks like a path but is not.
  if (value.startsWith("//")) return false;

  if (value.startsWith("/")) {
    if (!value.startsWith("/uploads/")) return false;
    if (value.includes("..") || value.includes("\\")) return false;
    if (value.includes("#") || value.includes("?")) return false;
    // Conservative allow-list for the path segment.
    return /^\/uploads\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/.test(value);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  return ALLOWED_IMAGE_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/**
 * Absolute URL handed to the sidecar. Relative `/uploads/...` paths are joined
 * with the public origin (`PUBLIC_URL` / `NEXT_PUBLIC_SITE_URL`, falling back to
 * the request origin). Returns null when no absolute URL can be built.
 */
export function toAbsoluteAutoTagImageUrl(
  raw: unknown,
  options: { origin?: string | null } = {},
): string | null {
  if (!isAllowedAutoTagImageUrl(raw)) return null;
  const value = (raw as string).trim();
  if (/^https:\/\//i.test(value)) return value;

  const base = (
    process.env.PUBLIC_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    options.origin ||
    ""
  ).trim();
  if (!/^https?:\/\//i.test(base)) return null;

  return `${base.replace(/\/+$/, "")}${value}`;
}

/**
 * Normalizes the sidecar reply into at most {@link MAX_AUTO_TAG_SUGGESTIONS}
 * chips: labels are tag-normalized (lowercase, underscores), de-duplicated and
 * length-checked, scores are clamped to 0..1. Input order (= relevance) is kept.
 */
export function sanitizeAutoTagSuggestions(
  input: unknown,
): AutoTagSuggestion[] {
  if (!Array.isArray(input)) return [];

  const seen = new Set<string>();
  const suggestions: AutoTagSuggestion[] = [];

  for (const entry of input) {
    if (suggestions.length >= MAX_AUTO_TAG_SUGGESTIONS) break;
    if (!entry || typeof entry !== "object") continue;

    const record = entry as {
      label?: unknown;
      tag?: unknown;
      name?: unknown;
      score?: unknown;
    };
    const rawLabel = record.label ?? record.tag ?? record.name;
    const label = normalizeSearchTag(rawLabel);
    if (!label || label.length > MAX_TAG_LABEL_LENGTH) continue;
    if (seen.has(label)) continue;
    seen.add(label);

    const parsedScore = Number(record.score);
    const score = Number.isFinite(parsedScore)
      ? Math.min(1, Math.max(0, parsedScore))
      : 0;

    suggestions.push({ label, score });
  }

  return suggestions;
}

export type AutoTagAccessDecision = "ok" | "unauthenticated" | "forbidden";

/**
 * Gating rule: signed-in AND (premium or staff). Kept pure so the 401/403/200
 * matrix can be unit-tested without a route or a database.
 */
export function autoTagAccessDecision(input: {
  authenticated: boolean;
  role?: string | null;
  premium?: boolean;
}): AutoTagAccessDecision {
  if (!input.authenticated) return "unauthenticated";
  if (isStaffRole(input.role) || input.premium === true) return "ok";
  return "forbidden";
}

/**
 * Calls the sidecar. Returns the sanitized suggestions, or null when the
 * service is unconfigured/unreachable/answered junk (the route then answers
 * 503/502 instead of pretending it worked).
 */
async function requestTags(
  payload: Record<string, string>,
): Promise<AutoTagSuggestion[] | null> {
  const base = autoTagBaseUrl();
  if (!base) return null;

  const token = (process.env.AUTO_TAG_TOKEN || "").trim();
  const result = await fetchJson(
    sidecarEndpoint(base, "/tags"),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    },
    autoTagTimeoutMs(),
  );

  if (result.status === 0) {
    warnOnce("auto-tag:unreachable", "auto-tag service unreachable", result.error);
    return null;
  }
  if (!result.ok) {
    warnOnce("auto-tag:status", `auto-tag service returned ${result.status}`);
    return null;
  }

  const tags = (result.data as { tags?: unknown } | null)?.tags;
  if (!Array.isArray(tags)) {
    warnOnce("auto-tag:shape", "auto-tag service returned a malformed reply");
    return null;
  }

  return sanitizeAutoTagSuggestions(tags);
}

export async function requestAutoTags(
  imageUrl: string,
): Promise<AutoTagSuggestion[] | null> {
  if (typeof imageUrl !== "string" || !imageUrl.trim()) return null;
  return requestTags({ imageUrl: imageUrl.trim() });
}

/** In-memory preview for the upload pipeline (the file has no URL yet). */
const MAX_AUTO_TAG_BUFFER_BYTES = 8 * 1024 * 1024;

export async function requestAutoTagsFromBuffer(
  image: Buffer,
  mimeType = "image/jpeg",
): Promise<AutoTagSuggestion[] | null> {
  if (
    !Buffer.isBuffer(image) ||
    image.length === 0 ||
    image.length > MAX_AUTO_TAG_BUFFER_BYTES
  ) {
    return null;
  }
  return requestTags({
    imageBase64: image.toString("base64"),
    mimeType,
  });
}

/**
 * User tags first, then the model suggestions, de-duplicated and capped. The
 * user's own tags always win the position (and the cap).
 */
export function mergeAutoTagLabels(
  userTags: readonly string[],
  suggestions: readonly AutoTagSuggestion[],
  max: number,
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const tag of [
    ...userTags,
    ...suggestions.map((suggestion) => suggestion.label),
  ]) {
    const value = typeof tag === "string" ? tag.trim() : "";
    if (!value || seen.has(value)) continue;
    seen.add(value);
    merged.push(value);
    if (merged.length >= max) break;
  }
  return merged;
}

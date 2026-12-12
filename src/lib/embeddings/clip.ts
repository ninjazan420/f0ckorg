/**
 * CLIP embedding sidecar client (text → vector, image URL → vector).
 *
 * Server-only. `SEARCH_EMBEDDINGS_URL` must never be exposed to the client: the
 * browser always talks to `/api/search`, never to the sidecar.
 *
 * Contract (see docs/ops/7.0.0-search-architecture.md):
 *
 *   POST {SEARCH_EMBEDDINGS_URL}/embed
 *   body    { text?: string, imageUrl?: string }
 *   headers Authorization: Bearer {SEARCH_EMBEDDINGS_TOKEN}   (optional)
 *   reply   { embedding: number[], model?: string }
 *
 * Every function is a no-op that returns null when the service is not
 * configured, and every failure (unreachable, timeout, non-2xx, malformed
 * vector) also returns null after logging once — callers must fall back to text
 * search, never fail the request.
 */

import { fetchJson } from "../http-json";
import { warnOnce } from "./log";

const DEFAULT_TIMEOUT_MS = 5_000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 30_000;
/** Upper bound for a text query sent to the sidecar (characters). */
const MAX_TEXT_LENGTH = 500;
/** Guard against a pathological vector (a CLIP model emits 512–1024). */
const MAX_VECTOR_SIZE = 8_192;

/** Base URL without a trailing slash, or null when unconfigured. */
export function embeddingsBaseUrl(): string | null {
  const raw = (process.env.SEARCH_EMBEDDINGS_URL || "").trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function isEmbeddingsConfigured(): boolean {
  return embeddingsBaseUrl() !== null;
}

/** Timeout for one sidecar call, clamped to a sane range. */
export function embeddingsTimeoutMs(): number {
  const parsed = Number(process.env.SEARCH_EMBEDDINGS_TIMEOUT_MS);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(parsed)));
}

/**
 * Joins the base URL with a path, tolerating a base that already ends with it
 * (operators often paste the full endpoint into the env var).
 */
export function sidecarEndpoint(base: string, path: string): string {
  const cleanBase = base.replace(/\/+$/, "");
  return cleanBase.endsWith(path) ? cleanBase : `${cleanBase}${path}`;
}

function headersFor(serviceToken: string | undefined): Record<string, string> {
  const token = (serviceToken ?? "").trim();
  return {
    "content-type": "application/json",
    accept: "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

/** Validates a raw `embedding` value into a finite, non-empty vector. */
export function parseEmbedding(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length === 0 || value.length > MAX_VECTOR_SIZE) return null;

  const vector: number[] = [];
  for (const entry of value) {
    const parsed = typeof entry === "number" ? entry : Number(entry);
    if (!Number.isFinite(parsed)) return null;
    vector.push(parsed);
  }
  return vector;
}

async function requestEmbedding(
  body: Record<string, string>,
  warnKey: string,
  label: string,
): Promise<number[] | null> {
  const base = embeddingsBaseUrl();
  if (!base) return null;

  const result = await fetchJson(
    sidecarEndpoint(base, "/embed"),
    {
      method: "POST",
      headers: headersFor(process.env.SEARCH_EMBEDDINGS_TOKEN),
      body: JSON.stringify(body),
    },
    embeddingsTimeoutMs(),
  );

  if (result.status === 0) {
    warnOnce(warnKey, `${label} embedding service unreachable`, result.error);
    return null;
  }
  if (!result.ok) {
    warnOnce(warnKey, `${label} embedding service returned ${result.status}`);
    return null;
  }

  const embedding = parseEmbedding(
    (result.data as { embedding?: unknown } | null)?.embedding,
  );
  if (!embedding) {
    warnOnce(warnKey, `${label} embedding service returned a malformed vector`);
    return null;
  }
  return embedding;
}

/** Embeds a search query. Null when unconfigured, empty or on any failure. */
export async function embedText(text: string): Promise<number[] | null> {
  if (typeof text !== "string") return null;
  const value = text.trim().slice(0, MAX_TEXT_LENGTH);
  if (!value) return null;
  return requestEmbedding({ text: value }, "embeddings:text", "text");
}

/**
 * Embeds an image by URL. The sidecar fetches the image itself, so only
 * absolute http(s) URLs are accepted here — callers validate origin/SSRF
 * separately (`isAllowedAutoTagImageUrl` for the auto-tag path).
 */
export async function embedImage(
  imageUrl: string,
): Promise<number[] | null> {
  if (typeof imageUrl !== "string") return null;
  const value = imageUrl.trim();
  if (!/^https?:\/\//i.test(value)) return null;
  return requestEmbedding(
    { imageUrl: value },
    "embeddings:image",
    "image",
  );
}

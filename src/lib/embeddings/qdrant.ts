/**
 * Qdrant client (REST only, no SDK) for the optional semantic search.
 *
 * The collection is created lazily with the vector size taken from the actual
 * embedding response, distance `Cosine`, and one point per post whose payload
 * carries the fields the API filters on:
 *
 *   { postId: number, rating: "safe"|"sketchy"|"unsafe", mediaType, createdAt }
 *
 * Every function returns null/false instead of throwing when Qdrant is not
 * configured or the call fails: the search route then falls back to Mongo.
 */

import { fetchJson } from "../http-json";
import { warnOnce } from "./log";

const DEFAULT_COLLECTION = "f0ck_posts";
const DEFAULT_TIMEOUT_MS = 5_000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 30_000;

export type MediaType = "image" | "gif" | "video";

/** Filter applied inside Qdrant (so the vector pass never widens access). */
export interface VectorFilter {
  /** Restrict to these post ids (already access-filtered by the caller). */
  postIds?: readonly number[];
  /** Readable ratings. */
  ratings?: readonly string[];
  mediaType?: MediaType;
}

export interface PostVectorPayload {
  postId: number;
  rating: string;
  mediaType: MediaType;
  createdAt?: string;
}

export interface VectorHit {
  postId: number;
  score: number;
}

/** Base URL without a trailing slash, or null when unconfigured. */
export function qdrantBaseUrl(): string | null {
  const raw = (process.env.QDRANT_URL || "").trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function qdrantCollectionName(): string {
  const raw = (process.env.QDRANT_COLLECTION || "").trim();
  return raw || DEFAULT_COLLECTION;
}

export function isQdrantConfigured(): boolean {
  return qdrantBaseUrl() !== null;
}

export function qdrantTimeoutMs(): number {
  const parsed = Number(process.env.QDRANT_TIMEOUT_MS);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(parsed)));
}

function headers(): Record<string, string> {
  const key = (process.env.QDRANT_API_KEY || "").trim();
  return {
    "content-type": "application/json",
    accept: "application/json",
    ...(key ? { "api-key": key } : {}),
  };
}

function collectionUrl(base: string): string {
  return `${base}/collections/${encodeURIComponent(qdrantCollectionName())}`;
}

/**
 * Translates the API filter into Qdrant's filter DSL. An explicitly empty id or
 * rating list becomes `match: { any: [] }`, which matches nothing — the same
 * "deny" semantics as the Mongo builder.
 */
export function buildQdrantFilter(
  filter?: VectorFilter,
): Record<string, unknown> | undefined {
  const must: Record<string, unknown>[] = [];

  if (filter?.postIds) {
    must.push({ key: "postId", match: { any: [...filter.postIds] } });
  }
  if (filter?.ratings) {
    must.push({ key: "rating", match: { any: [...filter.ratings] } });
  }
  if (filter?.mediaType) {
    must.push({ key: "mediaType", match: { value: filter.mediaType } });
  }

  return must.length > 0 ? { must } : undefined;
}

/** Per-process cache: avoids one PUT per indexed post. */
let readyCollection = false;
let readySize: number | null = null;

/** Test helper: forget the ensure-collection state. */
export function resetCollectionState(): void {
  readyCollection = false;
  readySize = null;
}

function readConfiguredSize(data: unknown): number | null {
  const size = (
    data as {
      result?: {
        config?: { params?: { vectors?: { size?: unknown } | number } };
      };
    } | null
  )?.result?.config?.params?.vectors;
  const value = typeof size === "number" ? size : size?.size;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Creates the collection on first use (idempotent).
 *
 * Returns false when the collection exists with a different vector size — that
 * means the embedding model changed and a re-index is required, so silently
 * upserting into it would be worse than failing loudly.
 */
export async function ensureCollection(size: number): Promise<boolean> {
  if (!isQdrantConfigured()) return false;
  if (!Number.isInteger(size) || size <= 0) return false;
  if (readyCollection && readySize === size) return true;

  const base = qdrantBaseUrl();
  if (!base) return false;
  const url = collectionUrl(base);
  const timeout = qdrantTimeoutMs();

  const created = await fetchJson(
    url,
    {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({ vectors: { size, distance: "Cosine" } }),
    },
    timeout,
  );

  if (created.ok) {
    readyCollection = true;
    readySize = size;
    return true;
  }

  // Already exists (409 / "already exists") or a version-specific 400: probe it.
  const info = await fetchJson(url, { method: "GET", headers: headers() }, timeout);
  if (!info.ok) {
    warnOnce(
      "qdrant:collection",
      "could not create or read the vector collection",
      created.error ?? `status ${created.status}`,
    );
    return false;
  }

  const existingSize = readConfiguredSize(info.data);
  if (existingSize !== null && existingSize !== size) {
    warnOnce(
      "qdrant:size",
      `vector collection "${qdrantCollectionName()}" has size ${existingSize}, expected ${size} — re-index required`,
    );
    return false;
  }

  readyCollection = true;
  readySize = size;
  return true;
}

/** Upserts (or overwrites) one post vector. Idempotent by point id. */
export async function upsertPoint(
  vector: number[],
  payload: PostVectorPayload,
): Promise<boolean> {
  const base = qdrantBaseUrl();
  if (!base) return false;
  if (!Array.isArray(vector) || vector.length === 0) return false;
  if (!Number.isFinite(payload.postId)) return false;

  const result = await fetchJson(
    `${collectionUrl(base)}/points?wait=false`,
    {
      method: "PUT",
      headers: headers(),
      body: JSON.stringify({
        points: [{ id: payload.postId, vector, payload }],
      }),
    },
    qdrantTimeoutMs(),
  );

  if (!result.ok) {
    warnOnce(
      "qdrant:upsert",
      "could not upsert a post vector",
      result.error ?? `status ${result.status}`,
    );
    return false;
  }
  return true;
}

/** Deletes one post vector (hidden/deleted posts). */
export async function deletePoint(postId: number): Promise<boolean> {
  const base = qdrantBaseUrl();
  if (!base) return false;
  if (!Number.isFinite(postId)) return false;

  const result = await fetchJson(
    `${collectionUrl(base)}/points/delete?wait=false`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ points: [postId] }),
    },
    qdrantTimeoutMs(),
  );

  if (!result.ok) {
    warnOnce(
      "qdrant:delete",
      "could not delete a post vector",
      result.error ?? `status ${result.status}`,
    );
    return false;
  }
  return true;
}

/**
 * true/false when Qdrant answered, null when it could not be asked (so the
 * backfill script can tell "not indexed" from "service down").
 */
export async function hasPoint(postId: number): Promise<boolean | null> {
  const base = qdrantBaseUrl();
  if (!base) return null;
  if (!Number.isFinite(postId)) return false;

  const result = await fetchJson(
    `${collectionUrl(base)}/points`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        ids: [postId],
        with_payload: false,
        with_vector: false,
      }),
    },
    qdrantTimeoutMs(),
  );

  if (!result.ok) return null;

  const points = (result.data as { result?: unknown } | null)?.result;
  if (!Array.isArray(points)) return null;
  return points.length > 0;
}

/**
 * Stored vector for one post (point id = numeric post id), or null when the
 * post is not indexed / Qdrant cannot be asked. Used by related-posts so a
 * page view never pays a fresh CLIP embed (~3 s via the sidecar).
 */
export async function getPointVector(postId: number): Promise<number[] | null> {
  const base = qdrantBaseUrl();
  if (!base) return null;
  if (!Number.isFinite(postId)) return null;

  const result = await fetchJson(
    `${collectionUrl(base)}/points`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        ids: [postId],
        with_payload: false,
        with_vector: true,
      }),
    },
    qdrantTimeoutMs(),
  );

  if (!result.ok) return null;

  const points = (result.data as { result?: unknown } | null)?.result;
  if (!Array.isArray(points) || points.length === 0) return null;
  const vector = (points[0] as { vector?: unknown })?.vector;
  if (!Array.isArray(vector) || vector.length === 0) return null;
  const numbers = vector.filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  return numbers.length === vector.length ? numbers : null;
}

/**
 * Nearest-neighbour search. Returns hits in Qdrant order (closest first) or
 * null when the service is unavailable/answered junk.
 */
export async function searchVectors(
  vector: number[],
  options: { limit: number; offset?: number; filter?: VectorFilter },
): Promise<VectorHit[] | null> {
  const base = qdrantBaseUrl();
  if (!base) return null;
  if (!Array.isArray(vector) || vector.length === 0) return null;

  const limit = Math.max(1, Math.floor(options.limit));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const qdrantFilter = buildQdrantFilter(options.filter);

  const result = await fetchJson(
    `${collectionUrl(base)}/points/search`,
    {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        vector,
        limit,
        offset,
        with_payload: true,
        with_vector: false,
        ...(qdrantFilter ? { filter: qdrantFilter } : {}),
      }),
    },
    qdrantTimeoutMs(),
  );

  if (!result.ok) {
    warnOnce(
      "qdrant:search",
      "vector search failed",
      result.error ?? `status ${result.status}`,
    );
    return null;
  }

  const points = (result.data as { result?: unknown } | null)?.result;
  if (!Array.isArray(points)) {
    warnOnce("qdrant:search-shape", "vector search returned a malformed reply");
    return null;
  }

  const hits: VectorHit[] = [];
  for (const point of points) {
    const record = point as {
      id?: unknown;
      score?: unknown;
      payload?: { postId?: unknown } | null;
    };
    const parsed = Number(record?.payload?.postId ?? record?.id);
    if (!Number.isFinite(parsed)) continue;
    const score = Number(record?.score);
    hits.push({
      postId: parsed,
      score: Number.isFinite(score) ? score : 0,
    });
  }
  return hits;
}

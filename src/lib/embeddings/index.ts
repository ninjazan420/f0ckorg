/**
 * Optional semantic search (CLIP embeddings + Qdrant) — the only module the
 * rest of the app should import.
 *
 * Design rules:
 *  - Nothing here may throw or block: every entry point degrades to
 *    null/false/`"skipped"` and logs once, so a missing or broken sidecar can
 *    never take search down.
 *  - All functions are no-ops while `isSemanticSearchEnabled()` is false, which
 *    is the default deployment (no `QDRANT_URL` / `SEARCH_EMBEDDINGS_URL`).
 *  - Vectors are keyed by the numeric post id (`Post.id`), so hydration can put
 *    Mongo documents back into vector order.
 */

import {
  embedImage,
  embedText,
  embeddingsBaseUrl,
  isEmbeddingsConfigured,
} from "./clip";
import {
  deletePoint,
  ensureCollection,
  getPointVector,
  hasPoint,
  isQdrantConfigured,
  qdrantCollectionName,
  searchVectors as searchVectorPoints,
  upsertPoint,
  type MediaType,
  type PostVectorPayload,
  type VectorFilter,
  type VectorHit,
} from "./qdrant";
import { warnOnce } from "./log";

export { embedImage, embedText } from "./clip";
export { searchVectors, getPointVector } from "./qdrant";
export type { MediaType, PostVectorPayload, VectorFilter, VectorHit };

/** Loose post shape accepted by the indexing helpers (lean or hydrated). */
export interface PostVectorInput {
  id?: unknown;
  numericId?: unknown;
  imageUrl?: unknown;
  thumbnailUrl?: unknown;
  contentRating?: unknown;
  createdAt?: unknown;
  meta?: { isVideo?: unknown; format?: unknown } | null;
}

/**
 * Semantic mode is on only when BOTH services are configured and nobody
 * explicitly disabled it (`SEARCH_SEMANTIC_DISABLED=true`, e.g. for a rollback
 * without redeploying).
 */
export function isSemanticSearchEnabled(): boolean {
  if ((process.env.SEARCH_SEMANTIC_DISABLED || "").trim() === "true") {
    return false;
  }
  return isEmbeddingsConfigured() && isQdrantConfigured();
}

/** Public origin used to turn `/uploads/...` into an absolute image URL. */
export function publicMediaBaseUrl(): string | null {
  const raw = (
    process.env.PUBLIC_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    ""
  ).trim();
  if (!raw) return null;
  const trimmed = raw.replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

/** Absolutizes a stored media path for the sidecar (which fetches it itself). */
export function absoluteMediaUrl(
  imageUrl: unknown,
  base: string | null = publicMediaBaseUrl(),
): string | null {
  if (typeof imageUrl !== "string") return null;
  const value = imageUrl.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  return base ? `${base}${value}` : null;
}

/** Media type exactly as the API/grid labels it. */
export function mediaTypeOfPost(post: PostVectorInput): MediaType {
  if (post?.meta?.isVideo) return "video";
  if (post?.meta?.format === "gif") return "gif";
  return "image";
}

/** Numeric vector id (Qdrant point id) for a post, or null when unusable. */
export function postVectorId(post: PostVectorInput): number | null {
  const raw = post?.id ?? post?.numericId;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function payloadFor(
  postId: number,
  post: PostVectorInput,
): PostVectorPayload {
  const rating =
    post?.contentRating === "sketchy" || post?.contentRating === "unsafe"
      ? post.contentRating
      : "safe";

  const created = post?.createdAt;
  const date =
    created instanceof Date
      ? created
      : typeof created === "string" || typeof created === "number"
        ? new Date(created)
        : null;

  return {
    postId,
    rating,
    mediaType: mediaTypeOfPost(post),
    ...(date && !Number.isNaN(date.getTime())
      ? { createdAt: date.toISOString() }
      : {}),
  };
}

/**
 * Media URL used for the visual embedding. CLIP only needs a small image, so
 * the 400px thumbnail is preferred for every media type: it is faster, avoids
 * huge originals (the sidecar caps at 12 MB) and is always an image - video
 * posts would otherwise hand the sidecar an MP4.
 */
export function postEmbeddingMediaUrl(post: PostVectorInput): string | null {
  const media = post?.thumbnailUrl ?? post?.imageUrl;
  return absoluteMediaUrl(media);
}

/**
 * Embeds + upserts one post. Returns false when disabled or on any failure.
 * Safe to call fire-and-forget (e.g. after an upload) - it never rejects.
 */
export async function upsertPostVector(
  post: PostVectorInput,
): Promise<boolean> {
  if (!isSemanticSearchEnabled()) return false;

  try {
    const postId = postVectorId(post);
    if (postId === null) return false;

    const imageUrl = postEmbeddingMediaUrl(post);
    if (!imageUrl) {
      warnOnce(
        "embeddings:index-url",
        "cannot index a post without an absolute public image URL (set PUBLIC_URL)",
      );
      return false;
    }

    const vector = await embedImage(imageUrl);
    if (!vector) return false;

    const ready = await ensureCollection(vector.length);
    if (!ready) return false;

    return await upsertPoint(vector, payloadFor(postId, post));
  } catch (error) {
    warnOnce("embeddings:index", "failed to index a post", error);
    return false;
  }
}

/** Removes a post from the vector index (deleted or hidden). */
export async function deletePostVector(
  postOrId: PostVectorInput | number,
): Promise<boolean> {
  if (!isSemanticSearchEnabled()) return false;
  const postId =
    typeof postOrId === "number" ? postOrId : postVectorId(postOrId);
  if (postId === null || !Number.isInteger(postId)) return false;

  try {
    return await deletePoint(postId);
  } catch (error) {
    warnOnce("embeddings:delete", "failed to delete a post vector", error);
    return false;
  }
}

/** true/false when Qdrant answered, null when it could not be asked. */
/** Stored vector for a post, or null when not indexed/unavailable. */
export async function getPostVector(postId: number): Promise<number[] | null> {
  if (!isSemanticSearchEnabled()) return null;
  if (!Number.isFinite(postId)) return null;
  return getPointVector(postId);
}

export async function hasPostVector(postId: number): Promise<boolean | null> {
  if (!isSemanticSearchEnabled()) return null;
  try {
    return await hasPoint(postId);
  } catch {
    return null;
  }
}

export type BackfillOutcome = "indexed" | "skipped" | "failed";

/**
 * One idempotent backfill step: indexes the post only if it has no vector yet
 * (unless `force`). Never throws.
 */
export async function backfillPost(
  post: PostVectorInput,
  options: { force?: boolean } = {},
): Promise<BackfillOutcome> {
  if (!isSemanticSearchEnabled()) return "skipped";

  const postId = postVectorId(post);
  if (postId === null) return "skipped";

  try {
    if (!options.force) {
      const indexed = await hasPoint(postId);
      if (indexed === true) return "skipped";
      // indexed === null means Qdrant could not be asked; try the upsert anyway.
    }
    return (await upsertPostVector(post)) ? "indexed" : "failed";
  } catch (error) {
    warnOnce("embeddings:backfill", "backfill failed for a post", error);
    return "failed";
  }
}

/**
 * Semantic ranking pass: embeds `query`, asks Qdrant for the nearest post ids
 * (with the access filter applied inside Qdrant) and returns them in vector
 * order. `null` means "use text search instead" — disabled, empty query or any
 * sidecar problem.
 */
export async function searchPostIds(
  query: string,
  options: { limit: number; offset?: number; filter?: VectorFilter },
): Promise<VectorHit[] | null> {
  if (!isSemanticSearchEnabled()) return null;
  if (typeof query !== "string" || !query.trim()) return null;

  try {
    const embedding = await embedText(query);
    if (!embedding) return null;
    return await searchVectorPoints(embedding, options);
  } catch (error) {
    warnOnce("embeddings:search", "semantic search failed", error);
    return null;
  }
}

function embeddingsHostFor(base: string | null): string | null {
  if (!base) return null;
  try {
    return new URL(base).host;
  } catch {
    return null;
  }
}

/**
 * Diagnostics for the health/debug surface (never includes secrets): which
 * services are reachable-by-configuration, not whether they are up.
 */
export function semanticSearchStatus(): {
  enabled: boolean;
  embeddingsConfigured: boolean;
  qdrantConfigured: boolean;
  collection: string;
  embeddingsHost: string | null;
} {
  return {
    enabled: isSemanticSearchEnabled(),
    embeddingsConfigured: isEmbeddingsConfigured(),
    qdrantConfigured: isQdrantConfigured(),
    collection: qdrantCollectionName(),
    embeddingsHost: embeddingsHostFor(embeddingsBaseUrl()),
  };
}

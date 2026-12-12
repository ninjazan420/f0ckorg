/**
 * Pure helpers for dynamic OpenGraph images and video link previews.
 *
 * These functions are intentionally dependency-free (no mongoose, no
 * `next/server`) so they can be unit-tested and imported by the metadata
 * builders, the embed route and the `/api/posts/[id]/og` card route alike.
 *
 * Two problems this module solves:
 *
 *  1. `og:image` — every post used to share the same static
 *     `/default-og.png`, so Telegram/Discord/X previews looked identical.
 *     `selectPostOgImage()` decides between the per-post card route and the
 *     neutral default (gated / unreadable posts must never leak media).
 *  2. `og:video:type` — video previews were hardcoded to `video/mp4` even for
 *     `.webm`/`.mov` uploads, which breaks the scraper's inline player.
 *     `resolveVideoMimeType()` derives the type from the real file URL and
 *     the stored `meta.format`, with `video/mp4` as the historic fallback.
 */

/** Card dimensions of `/api/posts/[id]/og` (and of `/default-og.png`). */
export const OG_CARD_WIDTH = 1200;
export const OG_CARD_HEIGHT = 630;

/** Neutral fallback image shipped in `public/`. */
export const DEFAULT_OG_IMAGE_PATH = "/default-og.png";

/** Used when neither the URL nor `meta.format` names a known video type. */
export const FALLBACK_VIDEO_MIME_TYPE = "video/mp4";

/** Extensions the upload pipeline can produce (`meta.format`) plus legacy. */
const VIDEO_MIME_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
};

/**
 * Lowercase file extension of a path or URL, without query/hash.
 * Returns "" when there is none (e.g. `/api/posts/12/og`).
 */
export function extensionOf(value: unknown): string {
  if (typeof value !== "string") return "";
  const cleaned = value.split(/[?#]/, 1)[0];
  const match = /\.([a-z0-9]{2,5})$/i.exec(cleaned);
  return match ? match[1].toLowerCase() : "";
}

export interface VideoMimeInput {
  /** Media URL (`Post.imageUrl` — for videos this is the video file). */
  url?: unknown;
  /** Stored `Post.meta.format` ("mp4" | "webm" | "mov" | ...). */
  format?: unknown;
  /** Explicit MIME type, when a caller already knows it. */
  mimeType?: unknown;
}

/** True for any `video/*` MIME string. */
export function isVideoMimeType(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value.trim().toLowerCase().startsWith("video/")
  );
}

/**
 * MIME type for `og:video:type`.
 *
 * Precedence: explicit MIME → `meta.format` → URL extension → `video/mp4`.
 * `video/mp4` is the historic default because the upload pipeline transcodes
 * to MP4 and Telegram only plays MP4 inline.
 */
export function resolveVideoMimeType(input: VideoMimeInput = {}): string {
  const explicit =
    typeof input.mimeType === "string" ? input.mimeType.trim().toLowerCase() : "";
  if (isVideoMimeType(explicit)) return explicit;

  const format =
    typeof input.format === "string"
      ? input.format.trim().toLowerCase().replace(/^\./, "")
      : "";
  if (format && VIDEO_MIME_TYPES[format]) return VIDEO_MIME_TYPES[format];

  const fromUrl = VIDEO_MIME_TYPES[extensionOf(input.url)];
  if (fromUrl) return fromUrl;

  return FALLBACK_VIDEO_MIME_TYPE;
}

export interface VideoMediaInput extends VideoMimeInput {
  /** Explicit flag from the DB (`meta.isVideo`). */
  declared?: unknown;
  /** `mediaType` / `type` field of legacy documents. */
  mediaType?: unknown;
}

/**
 * True when a post's media is a video.
 *
 * Deliberately broader than `meta.isVideo` alone: legacy posts exist that
 * carry only an `.mp4`/`.webm`/`.mov` URL, and video previews must still be
 * emitted for them (otherwise the link falls back to a plain image card).
 */
export function isVideoMedia(media: VideoMediaInput | null | undefined): boolean {
  if (!media) return false;
  if (media.declared === true) return true;
  if (isVideoMimeType(media.mimeType)) return true;

  const declaredKind =
    typeof media.mediaType === "string" ? media.mediaType.trim().toLowerCase() : "";
  if (declaredKind === "video" || declaredKind === "movie") return true;

  const format =
    typeof media.format === "string" ? media.format.trim().toLowerCase() : "";
  if (format && VIDEO_MIME_TYPES[format]) return true;

  return !!VIDEO_MIME_TYPES[extensionOf(media.url)];
}

/**
 * Path of the per-post OG card route, or `null` for an unusable id.
 * The id is URL-encoded, so a malformed route param cannot escape the path.
 */
export function postOgImagePath(
  postId: string | number | null | undefined,
): string | null {
  if (postId === null || postId === undefined) return null;
  const id = String(postId).trim();
  if (!id) return null;
  return `/api/posts/${encodeURIComponent(id)}/og`;
}

export type PostOgImageKind = "post" | "default";

export interface PostOgImageSelection {
  /** Path or absolute URL of the selected image. */
  path: string;
  kind: PostOgImageKind;
  width: number;
  height: number;
}

/**
 * Picks the social preview image for a post.
 *
 * `readable` must already be the result of `canReadRating()` (plus the
 * `unsafe` media rule): gated or unsafe posts get the neutral default image
 * and never the per-post card, because the card renders the post thumbnail.
 */
export function selectPostOgImage(params: {
  postId?: string | number | null;
  readable: boolean;
}): PostOgImageSelection {
  const card = params.readable ? postOgImagePath(params.postId) : null;
  if (card) {
    return {
      path: card,
      kind: "post",
      width: OG_CARD_WIDTH,
      height: OG_CARD_HEIGHT,
    };
  }
  return {
    path: DEFAULT_OG_IMAGE_PATH,
    kind: "default",
    width: OG_CARD_WIDTH,
    height: OG_CARD_HEIGHT,
  };
}

/** Makes a path-or-absolute image reference absolute against `baseUrl`. */
export function absoluteImageUrl(value: string, baseUrl: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}${value.startsWith("/") ? "" : "/"}${value}`;
}

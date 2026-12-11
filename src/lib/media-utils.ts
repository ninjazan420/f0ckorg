/**
 * Pure media helpers for the GIF/animation pipeline.
 *
 * LIVE-Befund (Post 368): an animated GIF upload ended up as a STATIC .jpg —
 * `imageUrl` pointed at a jpg, so no setting in the world could make it play.
 * Root causes fixed alongside this module:
 *  1. `sharp(buffer)` without `{ animated: true }` flattens animated inputs
 *     to their first frame.
 *  2. The file-extension mapping in `processUpload` had no `.gif` case and
 *     fell through to the `.jpg` default.
 *  3. `Post.isAnimated` was read by the frontend but never written by the
 *     backend (no schema field), so the animated branch never rendered.
 *
 * Documented upload limits (see `src/lib/upload.ts`):
 *  - GIF: 10 MB free / 50 MB premium (`PREMIUM_GIF_SIZE` / `FREE_GIF_SIZE`)
 *  - Video: max 300 s, transcoded to mp4 (720p free, original quality premium)
 *  - Grid thumbnails stay STATIC jpg on purpose (28 autoplaying GIFs would
 *    destroy Core Web Vitals); detail/lightbox views play the animated file.
 */

/** Content types that can carry animation. */
const ANIMATED_FORMATS = new Set(["gif", "apng", "webp"]);

/**
 * Decide whether an uploaded image is animated.
 * `pages` comes from `sharp.metadata()` (frame count for animated inputs).
 * Single-frame GIF/APNG files are still flagged: they ARE gif files and must
 * keep the `.gif` extension + animated render path (never the jpg fallback).
 */
export function detectIsAnimated(
  format: string | undefined,
  pages?: number,
): boolean {
  const fmt = (format || "").toLowerCase();
  if ((pages ?? 1) > 1) return true;
  return fmt === "gif" || fmt === "apng";
}

/** True when a sharp format string can hold multiple frames. */
export function isAnimationCapableFormat(
  format: string | undefined,
): boolean {
  return ANIMATED_FORMATS.has((format || "").toLowerCase());
}

/**
 * File extension (with leading dot) for a processed upload.
 * Never falls back to `.jpg` for animated formats — that fallback is what
 * killed GIF playback (static jpg served for a gif upload).
 */
export function extensionForContentType(
  contentType: string,
  sharpFormat?: string,
  originalFilename?: string,
): string {
  switch (contentType) {
    case "video/webm":
      return ".webm";
    case "video/mp4":
      return ".mp4";
    case "video/quicktime":
    case "video/x-mov":
      return ".mov";
    case "image/webp":
      return ".webp";
    case "image/gif":
      return ".gif";
    case "image/png":
    case "image/x-png":
      return ".png";
    case "image/apng":
      return ".apng";
    case "image/avif":
      return ".avif";
    case "image/heif":
    case "image/heic":
      return ".heic";
    case "image/bmp":
      return ".bmp";
    case "image/tiff":
      return ".tiff";
    case "image/svg+xml":
      return ".svg";
    case "image/jpeg":
      return ".jpg";
    default: {
      // Unknown type: trust sharp's detected format, then the original
      // filename, and only then fall back to .jpg (static images only —
      // callers must resolve animated inputs before reaching this).
      const fmt = (sharpFormat || "").toLowerCase();
      if (fmt === "gif") return ".gif";
      if (fmt && /^[a-z0-9]+$/.test(fmt)) return `.${fmt}`;
      const fromName = (originalFilename || "").split(".").pop()?.toLowerCase();
      if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return `.${fromName}`;
      return ".jpg";
    }
  }
}

/**
 * Frontend fallback: derive `isAnimated` from whatever the API returned,
 * so legacy posts (stored before the flag existed) still play when their
 * URL/format says gif.
 */
export function deriveIsAnimated(post: {
  isAnimated?: unknown;
  meta?: { isAnimated?: unknown; format?: unknown } | null;
  imageUrl?: unknown;
  mediaType?: unknown;
}): boolean {
  if (typeof post.isAnimated === "boolean") return post.isAnimated;
  if ((post.meta as any)?.isAnimated === true) return true;
  if (
    typeof (post.meta as any)?.format === "string" &&
    ["gif", "apng"].includes(
      ((post.meta as any).format as string).toLowerCase(),
    )
  )
    return true;
  if (post.mediaType === "gif") return true;
  if (typeof post.imageUrl === "string" && /\.gif$/i.test(post.imageUrl))
    return true;
  return false;
}

/**
 * Media kinds exactly as the activity API ships them:
 * video / gif / image (never "image" for an animation).
 */
export type PostMediaKind = "image" | "video" | "gif";

/**
 * Everything a post document can carry to describe its media type. The
 * schema only defines `meta.isVideo` / `meta.format` / `meta.isAnimated`
 * plus the top-level `isAnimated` mirror; `type` / `mediaType` are read
 * too because older/foreign post documents carry them.
 */
export interface PostMediaLike {
  type?: unknown;
  mediaType?: unknown;
  meta?: {
    isVideo?: unknown;
    format?: unknown;
    isAnimated?: unknown;
  } | null;
  isAnimated?: unknown;
  imageUrl?: unknown;
}

/** Lowercased string or "" — tolerates numbers/null/undefined. */
function kindToken(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isVideoPost(post: PostMediaLike): boolean {
  if ((post.meta as { isVideo?: unknown } | null | undefined)?.isVideo === true)
    return true;
  const declared = kindToken(post.mediaType) || kindToken(post.type);
  return declared === "video" || declared === "movie" || declared === "mp4";
}

/**
 * KANONISCHE Media-Typisierung eines Posts (single source of truth für
 * Activity-Labels, Thumbnails-Badges und API-Antworten):
 *
 *  1. `video` — `meta.isVideo`, bzw. `mediaType`/`type` = video
 *     (winnt IMMER, auch wenn zusätzlich `isAnimated` gesetzt ist:
 *     ein Video ist kein GIF)
 *  2. `gif`   — `isAnimated` (top-level oder `meta.isAnimated`),
 *     animiertes Format (`gif`/`apng`), `mediaType`/`type` = gif,
 *     oder eine `.gif`-URL (Legacy-Posts ohne Flag)
 *  3. `image` — alles andere
 *
 * WICHTIG: statisches WebP zählt NICHT als gif. jpeg/png-Uploads werden zu
 * WebP konvertiert, ein WebP-Format allein sagt also nichts über Animation
 * aus — nur das explizite `isAnimated`-Flag (animiertes WebP) ODER ein
 * animiertes Format (`gif`/`apng`) hebt ein Bild auf "gif" an.
 */
export function resolvePostMediaKind(
  post: PostMediaLike | null | undefined,
): PostMediaKind {
  if (!post) return "image";
  if (isVideoPost(post)) return "video";
  if (deriveIsAnimated(post)) return "gif";
  const declared = kindToken(post.mediaType) || kindToken(post.type);
  if (declared === "gif" || declared === "animation" || declared === "animated")
    return "gif";
  return "image";
}

/** "You uploaded a video" / "You uploaded a GIF" / "You uploaded an image" */
export function uploadActivityLabel(kind: PostMediaKind): string {
  switch (kind) {
    case "video":
      return "You uploaded a video";
    case "gif":
      return "You uploaded a GIF";
    default:
      return "You uploaded an image";
  }
}

/** "You liked a video" / "You liked a GIF" / "You liked an image" */
export function likeActivityLabel(kind: PostMediaKind): string {
  switch (kind) {
    case "video":
      return "You liked a video";
    case "gif":
      return "You liked a GIF";
    default:
      return "You liked an image";
  }
}

/** Emoji je Media-Typ (Audit-Hinweis: Videos/GIFs waren "🖼️"-Bilder). */
export function mediaKindEmoji(kind: PostMediaKind): string {
  switch (kind) {
    case "video":
      return "🎬";
    case "gif":
      return "🎞️";
    default:
      return "🖼️";
  }
}

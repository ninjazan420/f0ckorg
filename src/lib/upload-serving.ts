import { isAbsolute, relative, resolve } from "path";

/**
 * Helpers for the dynamic `/uploads/[...path]` fallback route.
 *
 * `next start` snapshots `public/` at boot. Files uploaded after the last
 * restart therefore miss the static handler and land here, so this route has
 * to serve media with the same MIME types, byte-range support and caching
 * headers as the built-in static handler. Without that, freshly uploaded
 * videos were sent as chunked `application/octet-stream` without ranges and
 * could not be played or seeked in browsers that enforce media MIME types.
 */

const UPLOAD_MIME_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  apng: "image/apng",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  ogv: "video/ogg",
  ogg: "video/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
};

/** Browser-playable media MIME type derived from the stored file extension. */
export function contentTypeForUploadPath(filePath: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(filePath);
  const extension = match?.[1]?.toLowerCase();
  return (extension && UPLOAD_MIME_TYPES[extension]) || "application/octet-stream";
}

/**
 * Validate path segments before they touch the filesystem.
 *
 * Rejects empty/dot segments, dotfiles, encoded separators, traversal and
 * characters that are invalid or ambiguous in filesystem paths. Returns null
 * for invalid input so the route can answer 400 (or 404).
 */
export function sanitizeUploadSegments(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const segments: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") return null;
    if (!value || value === "." || value === "..") return null;
    if (value.startsWith(".")) return null;
    if (value.includes("..")) return null;
    if (value.includes("/") || value.includes("\\")) return null;
    // NUL and other control characters, plus characters rejected by the old
    // route. Spaces, parentheses and unicode remain valid for legacy files.
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code <= 0x1f || code === 0x7f) return null;
    }
    if (/[<>:"|?*]/.test(value)) return null;
    segments.push(value);
  }

  return segments;
}

/** Private DM attachments must only be served by /api/attachments. */
export function isPrivateMessageUpload(segments: readonly string[]): boolean {
  return segments.some((segment) => segment.toLowerCase() === "messages");
}

/** Prove a resolved candidate stays inside the uploads root. */
export function isWithinUploadRoot(root: string, candidate: string): boolean {
  const relativePath = relative(resolve(root), resolve(candidate));
  return (
    relativePath.length > 0 &&
    !relativePath.startsWith("..") &&
    !isAbsolute(relativePath)
  );
}

export type ParsedByteRange =
  | { kind: "full" }
  | { kind: "partial"; start: number; end: number }
  | { kind: "unsatisfiable" };

/**
 * Parse a single HTTP `Range: bytes=...` request against a known file size.
 *
 * Malformed headers and multi-range requests are ignored (full response per
 * RFC 9110); syntactically valid but unsatisfiable ranges return 416.
 */
export function parseByteRange(
  header: string | null | undefined,
  size: number,
): ParsedByteRange {
  if (!header || !Number.isSafeInteger(size) || size < 0) {
    return { kind: "full" };
  }

  const trimmed = header.trim();
  if (!/^bytes=/i.test(trimmed)) return { kind: "full" };
  const spec = trimmed.slice(6).trim();
  // Only one range is needed for media playback; ignore multi-range requests.
  if (!spec || spec.includes(",")) return { kind: "full" };

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { kind: "full" };

  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { kind: "full" };
  if (size === 0) return { kind: "unsatisfiable" };

  if (!rawStart) {
    // Suffix range: last N bytes.
    const suffixLength = Number(rawEnd);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, size - suffixLength);
    return { kind: "partial", start, end: size - 1 };
  }

  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) {
    return { kind: "unsatisfiable" };
  }

  if (!rawEnd) {
    return { kind: "partial", start, end: size - 1 };
  }

  const requestedEnd = Number(rawEnd);
  if (
    !Number.isSafeInteger(requestedEnd) ||
    requestedEnd < start
  ) {
    return { kind: "unsatisfiable" };
  }

  return {
    kind: "partial",
    start,
    end: Math.min(requestedEnd, size - 1),
  };
}

/** HTTP caching policy matching next.config.mjs for public uploads. */
export function cacheControlForUploadPath(sanitizedPath: string): string {
  if (sanitizedPath.toLowerCase().startsWith("original/")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=86400, stale-while-revalidate=604800";
}

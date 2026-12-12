/**
 * Pure helpers for `src/scripts/backfill-image-hashes.ts` (7.0.0, WS-G).
 *
 * A stored post only carries site-relative media paths (`/uploads/...`).
 * Turning those into local files is the one place where a bad value could
 * escape the upload directory, so it lives here — pure, no I/O, unit-tested.
 */

import path from "node:path";

/** Longest plausible site-relative media path. */
const MAX_MEDIA_PATH_LENGTH = 512;

/**
 * Accepts only site-relative media paths ("/uploads/original/x.webp").
 * Rejects schemes (http:, file:, data:), Windows separators, absolute host
 * paths and any `.`/`..` segment.
 */
export function normalizePublicMediaPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_MEDIA_PATH_LENGTH) return null;
  if (trimmed.includes("\0")) return null;
  // Any URI scheme (http:, https:, file:, data:, ...).
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  // Backslashes never appear in our stored paths and break containment on
  // Windows (".\uploads\..\..\x").
  if (trimmed.includes("\\")) return null;
  if (!trimmed.startsWith("/")) return null;
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }
  return trimmed;
}

/**
 * Resolves a site-relative media path against `publicDir`, asserting strict
 * containment. Returns null for anything that would leave the directory.
 */
export function toPublicFilePath(
  publicDir: string,
  mediaPath: string,
): string | null {
  const base = path.resolve(publicDir);
  const target = path.resolve(base, `.${mediaPath}`);
  const relative = path.relative(base, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return target;
}

export interface PostHashSource {
  imageUrl?: unknown;
  thumbnailUrl?: unknown;
  isVideo?: unknown;
}

/**
 * Local file candidates for a post, most authoritative first:
 * images → the stored original, then the thumbnail; videos → the thumbnail
 * (the only frame we keep), then the original as a fallback.
 */
export function resolveHashSourceFiles(
  publicDir: string,
  post: PostHashSource,
): string[] {
  const ordered =
    post.isVideo === true
      ? [post.thumbnailUrl, post.imageUrl]
      : [post.imageUrl, post.thumbnailUrl];

  const files: string[] = [];
  for (const candidate of ordered) {
    const mediaPath = normalizePublicMediaPath(candidate);
    if (!mediaPath) continue;
    const filePath = toPublicFilePath(publicDir, mediaPath);
    if (filePath && !files.includes(filePath)) files.push(filePath);
  }
  return files;
}

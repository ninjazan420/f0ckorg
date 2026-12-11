/**
 * Single source of truth for upload byte limits (pure module: no I/O
 * imports, safe for client components and vitest).
 *
 * Tier rules:
 *  - GIF uploads: 10 MB free / 50 MB premium (from premium-limits.ts)
 *  - everything else: the hard 100 MB per-upload ceiling
 *
 * Every entry point (URL import, multipart upload, chunked upload, client
 * pre-checks) derives its cap from `maxUploadBytesForTier` so the limits can
 * never disagree again.
 */
import { gifSizeLimitBytes, isGifUpload } from "@/lib/premium-limits";

/**
 * Hard ceiling for one upload (100 MB). Mirrors `MAX_UPLOAD_SIZE` in
 * storage-quota.ts, which stays the last line of defense on the server.
 */
export const HARD_MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** Effective byte limit for an upload of this type on this tier. */
export function maxUploadBytesForTier(
  isPremium: boolean,
  mime?: string | null,
  fileName?: string | null,
): number {
  if (isGifUpload(mime, fileName)) {
    return gifSizeLimitBytes(isPremium);
  }
  return HARD_MAX_UPLOAD_BYTES;
}

/** Human readable size with one decimal, e.g. "26.0 MB". */
export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Actionable rejection message that names the real limit and the upgrade
 * path. Shared by every entry point so users always see the same sentence.
 */
export function uploadLimitMessage(
  fileName: string,
  sizeBytes: number,
  isPremium: boolean,
  mime?: string | null,
): string {
  const label = isGifUpload(mime, fileName) ? "GIF" : "File";
  const limit = maxUploadBytesForTier(isPremium, mime, fileName);
  const upgrade = isPremium
    ? ""
    : " Sign in or go Premium for larger uploads.";
  return `${label} "${fileName}" is ${formatMegabytes(sizeBytes)}, your limit is ${formatMegabytes(limit)}.${upgrade}`;
}

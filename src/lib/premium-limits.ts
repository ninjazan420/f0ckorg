/**
 * Pure premium-tier helpers (no native/I/O imports — safe for vitest).
 *
 * Single source of truth for the three enforced premium features:
 *  1. GIF Upload Size — 10 MB free / 50 MB premium
 *  2. Original Video Quality — free is transcoded down to 720p,
 *     premium (unless opted out) keeps the original resolution
 *  3. Hide Advertisements — premium (unless opted out) sees no ads
 *
 * Flag semantics (opt-OUT for premium-like roles):
 *  A stored value of `false` means the user explicitly disabled the perk.
 *  `true`/`undefined` (never set, e.g. fresh Stripe subscriptions or role
 *  grants) means the perk is ON. Free users never get perks regardless.
 */

export const FREE_GIF_SIZE = 10 * 1024 * 1024; // 10MB
export const PREMIUM_GIF_SIZE = 50 * 1024 * 1024; // 50MB

export const FREE_VIDEO_MAX_HEIGHT = 720;
export const FREE_VIDEO_CRF = 23;
export const PREMIUM_VIDEO_CRF = 18;

export const PREMIUM_ROLES = ["premium", "admin", "moderator"] as const;

/** True for premium subscribers, moderators and admins. */
export function isPremiumRole(role?: string | null): boolean {
  return !!role && (PREMIUM_ROLES as readonly string[]).includes(role);
}

/** Tier GIF byte limit for a viewer/uploader. */
export function gifSizeLimitBytes(isPremium: boolean): number {
  return isPremium ? PREMIUM_GIF_SIZE : FREE_GIF_SIZE;
}

/**
 * Clear, tier-aware rejection message shown BEFORE any upload happens.
 * Free users learn about the Premium upgrade path, premium users see
 * their (higher) hard limit.
 */
export function gifLimitMessage(
  fileName: string,
  isPremium: boolean,
  limitBytes?: number,
): string {
  const sizeMB = Math.round((limitBytes ?? gifSizeLimitBytes(isPremium)) / (1024 * 1024));
  return `GIF "${fileName}" exceeds ${sizeMB}MB limit${isPremium ? "" : " (50MB with Premium)"}.`;
}

/** Heuristic: is this upload a GIF (by MIME type or file extension)? */
export function isGifUpload(mime?: string | null, fileName?: string | null): boolean {
  if (mime === "image/gif") return true;
  if (fileName && /\.gif$/i.test(fileName.trim())) return true;
  return false;
}

/**
 * Effective "hide ads" state for a viewer.
 * Premium-like roles hide ads unless they explicitly opted out
 * (`hideAds === false`). Everyone else always sees ads.
 */
export function viewerHidesAds(
  roleOrPremium?: string | boolean | null,
  hideAdsFlag?: boolean | null,
): boolean {
  const isPremium =
    typeof roleOrPremium === "boolean"
      ? roleOrPremium
      : isPremiumRole(roleOrPremium);
  return isPremium && hideAdsFlag !== false;
}

/**
 * Effective "keep original video quality" state for an uploader.
 * Premium-like roles keep the original resolution unless they explicitly
 * opted out (`keepOriginalVideoQuality === false`). Free uploads are
 * always transcoded down to 720p.
 */
export function viewerKeepsOriginalVideo(
  roleOrPremium?: string | boolean | null,
  keepOriginalFlag?: boolean | null,
): boolean {
  const isPremium =
    typeof roleOrPremium === "boolean"
      ? roleOrPremium
      : isPremiumRole(roleOrPremium);
  return isPremium && keepOriginalFlag !== false;
}

export interface FfmpegQualityOptions {
  /** Cap output height (720p for free tier). Omit to keep input resolution. */
  maxHeight?: number;
  /** Constant Rate Factor — lower is better quality. */
  crf: number;
}

/**
 * Build the ffmpeg transcode argument list.
 * Free tier: downscale to `maxHeight` (720p). Premium keep-original:
 * no `-vf scale` filter at all, higher quality CRF.
 */
export function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  opts: FfmpegQualityOptions,
): string[] {
  const args = [
    "-y",
    "-i",
    inputPath,
    "-c:v",
    "libx264",
    "-preset",
    "superfast",
    "-crf",
    String(opts.crf),
  ];
  if (opts.maxHeight !== undefined) {
    args.push("-vf", `scale=-2:'min(${opts.maxHeight},ih)'`);
  }
  args.push("-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", outputPath);
  return args;
}

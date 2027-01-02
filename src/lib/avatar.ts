import { isEffectivePremium } from "@/lib/premium-entitlement";

/**
 * Avatar upload policy - single source of truth for validation.
 *
 * - Every account: JPEG/PNG/WebP and animated GIF avatars.
 * - Free accounts: static images up to 2 MB, animated GIFs up to 5 MB.
 * - Premium accounts (role premium/admin/moderator or active subscription):
 *   static or animated up to 5 MB.
 *   Only GIF is treated as animated (reliably detectable via magic numbers);
 *   WEBP is always handled as a static image.
 *
 * Server (`src/app/api/user/avatar/route.ts`) and client
 * (`AvatarPicker`) both consume these helpers so validation messages stay
 * consistent. Pure functions - unit tested in `tests/avatar-policy.test.ts`.
 */

export const AVATAR_FREE_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_FREE_ANIMATED_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_PREMIUM_MAX_BYTES = 5 * 1024 * 1024;

export const AVATAR_STATIC_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const AVATAR_ANIMATED_MIMES = ["image/gif"] as const;

export const AVATAR_ALLOWED_MIMES = [
  ...AVATAR_STATIC_MIMES,
  ...AVATAR_ANIMATED_MIMES,
] as const;

export type AvatarMime = (typeof AVATAR_ALLOWED_MIMES)[number];

export interface AvatarUserLike {
  role?: string | null;
  isPremium?: boolean | null;
  premium?: {
    isActive?: boolean | null;
    endDate?: Date | string | number | null;
  } | null;
}

/**
 * True for premium accounts (billing-aware): a lapsed subscription loses the
 * perk even if the role or a stale `premium.isActive` still says premium.
 * Staff (admin/moderator) keeps it through the same predicate.
 */
export function isPremiumAvatarUser(
  user: AvatarUserLike | null | undefined,
): boolean {
  if (!user) return false;
  return isEffectivePremium(user);
}

/** True for mime types that can carry animation. */
export function isAnimatedAvatarMime(mime: string | null | undefined): boolean {
  if (!mime) return false;
  return (AVATAR_ANIMATED_MIMES as readonly string[]).includes(
    mime.toLowerCase(),
  );
}

/**
 * Max upload size in bytes for the given tier and (optional) mime type.
 * GIF avatars get the 5 MB allowance on every tier; free static avatars stay
 * at 2 MB. Premium unlocks 5 MB for static images as well.
 */
export function maxAvatarBytes(
  isPremium: boolean,
  mime?: string | null,
): number {
  if (isPremium) return AVATAR_PREMIUM_MAX_BYTES;
  if (isAnimatedAvatarMime(mime)) return AVATAR_FREE_ANIMATED_MAX_BYTES;
  return AVATAR_FREE_MAX_BYTES;
}

export interface AvatarValidationResult {
  ok: boolean;
  error?: string;
  animated?: boolean;
}

/**
 * Validate an avatar upload by detected mime + byte size + tier.
 * `mime` must be the server-detected (magic number) type, never the
 * client-sent Content-Type header.
 */
export function validateAvatarUpload(input: {
  mime: string | null | undefined;
  sizeBytes: number;
  isPremium: boolean;
}): AvatarValidationResult {
  const mime = (input.mime || "").toLowerCase();

  if (!mime) {
    return { ok: false, error: "Could not detect file type" };
  }

  const animated = isAnimatedAvatarMime(mime);

  if (!(AVATAR_ALLOWED_MIMES as readonly string[]).includes(mime)) {
    return {
      ok: false,
      animated,
      error: "Invalid file type. Please upload JPG, PNG, GIF or WEBP.",
    };
  }

  const maxBytes = maxAvatarBytes(input.isPremium, mime);
  if (input.sizeBytes > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    const scope = animated
      ? "animated GIF limit"
      : input.isPremium
        ? "Premium limit"
        : "free limit";
    return {
      ok: false,
      animated,
      error: `Image must not exceed ${maxMb} MB (${scope}).`,
    };
  }

  return { ok: true, animated };
}

/**
 * Derive the static poster URL for an animated avatar.
 * Convention: `avatar_<.>.gif` -> `avatar_<.>_static.jpg`
 * (query strings like `?t=123` are preserved).
 */
export function avatarStaticUrl(avatarUrl: string | null | undefined): string | null {
  if (!avatarUrl) return null;
  const qIndex = avatarUrl.indexOf("?");
  const base = qIndex >= 0 ? avatarUrl.slice(0, qIndex) : avatarUrl;
  const query = qIndex >= 0 ? avatarUrl.slice(qIndex) : "";
  if (!/\.gif$/i.test(base)) return null;
  return `${base.replace(/\.gif$/i, "_static.jpg")}${query}`;
}

/** True when a URL points at an animated avatar file. */
export function isAnimatedAvatarUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const base = url.split("?")[0];
  return /\.gif$/i.test(base ?? "");
}

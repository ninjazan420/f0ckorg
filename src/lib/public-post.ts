/**
 * Public author projection for post endpoints and server-rendered post pages.
 *
 * Pure helpers (no mongoose / no I/O) so both route handlers and the SSR page
 * can share ONE definition of "what an author looks like in a post response".
 *
 * The rule: post responses only ever expose display data. The raw `premium`
 * subdocument (customerId, subscriptionId, invoices, plan/tier billing state),
 * `email`, `lastSeen` and the social arrays (uploads/likes/favorites/...) must
 * never be serialized. Premium styling is flattened to a real boolean plus the
 * three display fields the UI needs (nicknameStyle / avatarFrame / font).
 */

import {
  normalizeProfileTheme,
  type ProfileHeaderOverlay,
} from "@/lib/premiumStyles";
import { isEffectivePremium } from "@/lib/premium-entitlement";

export type PublicNicknameStyle = {
  type: "solid" | "gradient" | "animated";
  value: string | string[];
};

/**
 * Declared frame type for public author payloads.
 *
 * Kept to the historical set because several page-level shapes (`post/[id]`,
 * `PostDetails`, `Comment`, `PostPreview`, settings state) still declare this
 * narrower union; widening it here alone would not compile. The *runtime*
 * allow-list below already carries every frame from `@/lib/premiumStyles`
 * (`aurora`, `toxic`, `ember`, `frost`, `plasma` included), so newer frames
 * pass through untouched and `PremiumAvatar` renders them from `FRAME_STYLE`.
 * If those page types are widened later, widen this union in the same commit.
 */
export type PublicAvatarFrame =
  | "glow"
  | "fire"
  | "ice"
  | "emerald"
  | "neon"
  | "gold"
  | "rainbow"
  | null;

/** Exactly the fields a post response may expose about an author. */
export interface PublicAuthor {
  username: string;
  avatar: string | null;
  role: string;
  isPremium: boolean;
  nicknameStyle: PublicNicknameStyle | string | null;
  avatarFrame: PublicAvatarFrame;
  font: string | null;
  /**
   * Profile banner, already normalised for rendering on the compact surfaces
   * (/users cards, the uploader box on /post/<id>). `null` when the user has
   * none, the profile is private, or the owner turned
   * `privacySettings.showProfileHeader` off.
   */
  header: PublicProfileHeader | null;
}

/** Banner display data; a strict subset of `ProfileTheme`. */
export interface PublicProfileHeader {
  url: string;
  overlay: ProfileHeaderOverlay;
  opacity: number;
  position: string;
  blur: number;
}

/** Billing-safe subset of the `premium` subdocument. */
export interface PremiumInfoLike {
  isActive?: boolean | null;
  endDate?: Date | string | number | null;
  nicknameStyle?: PublicNicknameStyle | string | null;
  avatarFrame?: string | null;
  font?: string | null;
}

/** Loose on purpose: hydrated docs, lean objects and legacy flags all work. */
export type PremiumLike = boolean | PremiumInfoLike | null | undefined;

/** Loose author source accepted by {@link toPublicAuthor}. */
export interface PublicAuthorSource {
  username?: unknown;
  avatar?: unknown;
  role?: unknown;
  premium?: PremiumLike;
  /** Legacy boolean flag (only honoured when no billing subdocument exists). */
  isPremium?: unknown;
  nicknameStyle?: unknown;
  avatarFrame?: unknown;
  font?: unknown;
  /** Stored profile banner (`User.profileTheme`). */
  profileTheme?: unknown;
  privacySettings?: {
    showProfileHeader?: unknown;
    isProfilePrivate?: unknown;
  } | null;
}

export const PREMIUM_ROLES = ["premium", "admin", "moderator"] as const;

/**
 * Allow-list of avatar frames that may be exposed on a post author.
 * Kept in sync with `AvatarFrameType` in `@/lib/premiumStyles`; unknown values
 * are dropped so a stored junk string never reaches the renderer.
 */
const AVATAR_FRAMES: readonly string[] = [
  "glow",
  "fire",
  "ice",
  "emerald",
  "neon",
  "gold",
  "rainbow",
  "aurora",
  "toxic",
  "ember",
  "frost",
  "plasma",
];

/** True for the premium-like roles (admin/moderator included). */
export function isPremiumRole(role?: string | null): boolean {
  return (
    typeof role === "string" &&
    (PREMIUM_ROLES as readonly string[]).includes(role)
  );
}

function premiumInfo(
  premium?: PremiumLike,
): (PremiumInfoLike & { isActive?: boolean | null }) | null {
  if (!premium || typeof premium !== "object") return null;
  return premium;
}

/**
 * Effective premium state for an author, as a real boolean.
 *
 * Delegates to the canonical `isEffectivePremium` predicate so public author
 * projections can never disagree with feature enforcement:
 * - admin/moderator always pass; banned never passes;
 * - a paid period counts only with `isActive === true` and a future endDate
 *   (or no endDate at all); an expired/unparsable endDate fails closed even
 *   when a stale role or `isActive` flag says premium;
 * - legacy role / `premium === true` grants keep working while no paid period
 *   is on record.
 */
export function effectivePremium(
  role?: string | null,
  premium?: PremiumLike,
  now: number = Date.now(),
): boolean {
  if (premium === true) {
    return isEffectivePremium({ role, isPremium: true }, now);
  }
  const info = premium && typeof premium === "object" ? premium : null;
  return isEffectivePremium(
    info
      ? {
          role,
          premium: { isActive: info.isActive, endDate: info.endDate },
        }
      : { role },
    now,
  );
}

function normalizeFrame(value: unknown): PublicAvatarFrame {
  // Unknown values are dropped (never echoed back), known ones are returned
  // as-is. The cast is deliberate: the declared type above still lists only the
  // historical frames while this allow-list accepts the whole current set.
  return typeof value === "string" && AVATAR_FRAMES.includes(value)
    ? (value as PublicAvatarFrame)
    : null;
}

function normalizeNicknameStyle(
  value: unknown,
): PublicNicknameStyle | string | null {
  if (!value) return null;
  if (typeof value === "string") return value.trim() ? value : null;
  if (typeof value !== "object") return null;
  const style = value as { type?: unknown; value?: unknown };
  if (
    style.type !== "solid" &&
    style.type !== "gradient" &&
    style.type !== "animated"
  ) {
    return null;
  }
  if (typeof style.value !== "string" && !Array.isArray(style.value)) {
    return null;
  }
  // Rebuild instead of passing the stored object through: only the two
  // display fields ever leave this module.
  return {
    type: style.type,
    value: style.value as string | string[],
  };
}

function normalizeString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Anonymous fallback used when a post has no author. */
export function anonymousPublicAuthor(): PublicAuthor {
  return {
    username: "anonymous",
    avatar: null,
    role: "user",
    isPremium: false,
    nicknameStyle: null,
    avatarFrame: null,
    font: null,
    header: null,
  };
}

/**
 * Banner projection for the compact public surfaces.
 *
 * Banners are free for every account. Only `/uploads/profile-headers/*` URLs
 * survive `normalizeProfileTheme`, so a stored junk value can never reach an
 * `<img src>`. The owner's privacy flags (`showProfileHeader`, private
 * profile) still have to allow it; anything else is `null`, and the caller
 * renders the plain card exactly as before.
 */
export function toPublicHeader(
  source: PublicAuthorSource | null | undefined,
): PublicProfileHeader | null {
  if (!source || typeof source !== "object") return null;
  if (source.privacySettings?.showProfileHeader === false) return null;
  if (source.privacySettings?.isProfilePrivate === true) return null;

  const theme = normalizeProfileTheme(source.profileTheme);
  if (!theme.headerUrl) return null;

  return {
    url: theme.headerUrl,
    overlay: theme.headerOverlay,
    opacity: theme.headerOpacity,
    position: theme.headerPosition,
    blur: theme.headerBlur,
  };
}

/** Safe display subset of an author's premium data (billing fields stripped). */
export interface PublicPremiumBadge {
  isActive: true;
  nicknameStyle: PublicNicknameStyle | string | null;
  avatarFrame: PublicAvatarFrame;
  font: string | null;
}

/**
 * Public premium object for API payloads whose existing clients read
 * `premium.nicknameStyle` / `.avatarFrame` / `.font`. Returns `false` when the
 * account has no effective premium, and NEVER exposes billing identifiers,
 * invoices, dates or subscription state.
 */
export function toPublicPremiumBadge(
  role?: string | null,
  premium?: PremiumLike,
): PublicPremiumBadge | false {
  if (!effectivePremium(role, premium)) return false;
  const info = premiumInfo(premium);
  return {
    isActive: true,
    nicknameStyle: normalizeNicknameStyle(info?.nicknameStyle ?? null),
    avatarFrame: normalizeFrame(info?.avatarFrame ?? null),
    font: normalizeString(info?.font ?? null),
  };
}

/**
 * Project any author-ish object (hydrated user, `.lean()` result, populated
 * ref or a legacy response payload) onto the public author shape.
 *
 * The returned object only contains:
 * `username, avatar, role, isPremium, nicknameStyle, avatarFrame, font`.
 * Billing identifiers, invoice metadata, email, lastSeen and social arrays are
 * dropped, not merely hidden.
 */
export function toPublicAuthor(
  user: PublicAuthorSource | null | undefined,
): PublicAuthor {
  if (!user || typeof user !== "object") return anonymousPublicAuthor();

  const role = normalizeString(user.role) ?? "user";
  const info = premiumInfo(user.premium);

  // Legacy boolean grants only apply when no billing subdocument is on record
  // (the subdocument then governs, so an expired one fails closed).
  const legacyPremium = !info && user.isPremium === true;
  const isPremium = effectivePremium(role, user.premium) || legacyPremium;

  return {
    username: normalizeString(user.username) ?? "anonymous",
    avatar: normalizeString(user.avatar),
    role,
    isPremium,
    nicknameStyle: normalizeNicknameStyle(
      info?.nicknameStyle ?? user.nicknameStyle,
    ),
    avatarFrame: normalizeFrame(info?.avatarFrame ?? user.avatarFrame),
    font: normalizeString(info?.font ?? user.font),
    header: toPublicHeader(user),
  };
}

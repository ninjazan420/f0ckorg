/**
 * Pure profile-visit visibility logic (7.1) — no DB, no Mongoose, fully
 * unit-testable.
 *
 * Visibility matrix (the public list is what every function here protects):
 *
 *   visitor premium + invisible browsing ON   -> visit stored hidden,
 *                                                never shown publicly
 *   visitor premium + invisible browsing OFF  -> visit shown publicly
 *   visitor non-premium (invisible flag set)  -> flag has no effect,
 *                                                visit shown publicly
 *   profile `showVisitors === false`          -> no public list at all
 *                                                (owner still sees their own)
 *   profile private                           -> no public list for anyone
 *                                                except the owner
 *   anonymous / self visit                    -> never recorded / never shown
 *
 * Internal storage is permanent and independent of these display rules:
 * non-public visits still exist as rows, they are only filtered out here
 * (and in the server helper) when a public list is built.
 */

import {
  isEffectivePremium,
  type PremiumAccessUser,
} from "@/lib/premium-entitlement";
import {
  toPublicAuthor,
  type PublicAuthor,
  type PublicAuthorSource,
} from "@/lib/public-post";

/** Public lists never expose more than this many visitors. */
export const PUBLIC_VISITOR_LIMIT = 8;

/**
 * A repeat visit by the same visitor to the same profile inside this window
 * refreshes the existing row instead of creating a new one (see
 * `recordProfileVisit` in `profile-visits-server.ts`).
 */
export const PROFILE_VISIT_DEDUPE_WINDOW_MS = 60 * 60 * 1000;

/** Loose visit shape accepted by the pure predicates (lean rows, fixtures). */
export interface ProfileVisitLike {
  visitorId?: unknown;
  profileId?: unknown;
  anonymous?: boolean | null;
  hiddenFromPublic?: boolean | null;
  visitedAt?: Date | string | number | null;
  /** Optional populated visitor; only `role` is consulted here. */
  visitor?: { role?: unknown } | null;
  visitorRole?: unknown;
}

/** Loose profile shape for the list-visibility decision. */
export interface ProfileVisibilityLike {
  profileId?: unknown;
  _id?: unknown;
  id?: unknown;
  privacySettings?: {
    showVisitors?: unknown;
    isProfilePrivate?: unknown;
    invisibleBrowsing?: unknown;
  } | null;
}

/** Someone looking at a list: a bare id, a session-ish object, or nobody. */
export type ProfileVisitViewer =
  | string
  | { id?: unknown; _id?: unknown; userId?: unknown }
  | null
  | undefined;

/** User shape the invisible-browsing decision is made from. */
export interface InvisibleBrowsingUser extends PremiumAccessUser {
  privacySettings?: { invisibleBrowsing?: unknown } | null;
}

/** Exactly the display fields a public visitor entry may expose. */
export interface PublicVisitor {
  username: string;
  avatar: string | null;
  role: string;
  isPremium: boolean;
  nicknameStyle: PublicAuthor["nicknameStyle"];
  avatarFrame: string | null;
  visitedAt: string | null;
}

/** Loose visitor source accepted by {@link sanitizeVisitorForPublic}. */
export type VisitorUserLike = PublicAuthorSource;

/**
 * Normalise any id-ish value (string, ObjectId, `{ id }` session user, …)
 * to a comparable string, or `null` when there is no usable id.
 */
export function toIdString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "object") {
    const maybe = value as { toString?: unknown };
    if (typeof maybe.toString === "function") {
      const text = maybe.toString();
      if (typeof text === "string" && text && text !== "[object Object]") {
        return text;
      }
    }
  }
  return null;
}

/** Normalise a viewer (id string or session-ish object) to an id. */
export function normalizeViewerId(
  viewer: ProfileVisitViewer,
): string | null {
  if (viewer === null || viewer === undefined) return null;
  if (typeof viewer === "string") return toIdString(viewer);
  return (
    toIdString(viewer.id) ??
    toIdString(viewer._id) ??
    toIdString(viewer.userId)
  );
}

function profileIdOf(profile: ProfileVisibilityLike): string | null {
  return (
    toIdString(profile.profileId) ??
    toIdString(profile._id) ??
    toIdString(profile.id)
  );
}

function visitTime(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : null;
  }
  return null;
}

/** True when both ids are present and point at the same user. */
export function isSelfVisit(
  visitorId: unknown,
  profileId: unknown,
): boolean {
  const visitor = toIdString(visitorId);
  const profile = toIdString(profileId);
  return visitor !== null && profile !== null && visitor === profile;
}

/**
 * Should a visit be written at all?
 *
 * Only an identified, different, non-banned visitor counts. Anonymous
 * visits are skipped by design (no IP/user-agent is stored, so there is no
 * aggregatable identity), and self-visits never count.
 */
export function shouldRecordVisit(input: {
  visitorId?: unknown;
  profileId?: unknown;
  anonymous?: boolean | null;
  visitorRole?: unknown;
}): boolean {
  if (!input || typeof input !== "object") return false;
  if (input.anonymous === true) return false;
  if (input.visitorRole === "banned") return false;
  const visitorId = toIdString(input.visitorId);
  const profileId = toIdString(input.profileId);
  if (!visitorId || !profileId) return false;
  if (visitorId === profileId) return false;
  return true;
}

/**
 * Is one stored visit allowed to appear (by identity) in a public list?
 * Fails closed: anonymous, hidden, self, visitor-less and dateless rows
 * are excluded. Banned visitors are excluded when their role is known.
 */
export function isVisitPublic(visit: ProfileVisitLike | null | undefined): boolean {
  if (!visit || typeof visit !== "object") return false;
  if (visit.anonymous === true) return false;
  if (visit.hiddenFromPublic === true) return false;
  const visitorId = toIdString(visit.visitorId);
  if (!visitorId) return false;
  if (toIdString(visit.visitorRole) === "banned") return false;
  if (
    visit.visitor &&
    typeof visit.visitor === "object" &&
    visit.visitor.role === "banned"
  ) {
    return false;
  }
  if (isSelfVisit(visitorId, visit.profileId)) return false;
  if (visitTime(visit.visitedAt) === null) return false;
  return true;
}

/**
 * Effective invisible browsing: the setting only counts together with
 * effective premium (evaluated by the canonical `isEffectivePremium`, so
 * staff count as premium and an expired subscription fails closed). A
 * non-premium user with the flag stored is treated as a normal visitor.
 */
export function isInvisibleBrowsingEffective(
  user: InvisibleBrowsingUser | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!user || typeof user !== "object") return false;
  if (user.privacySettings?.invisibleBrowsing !== true) return false;
  return isEffectivePremium(user, now);
}

/**
 * May `viewer` see this profile's visitor list at all?
 *
 * - The owner always may (their own visits are their data;
 *   `showVisitors` only controls the *public* display).
 * - A private profile or `showVisitors === false` hides the list from
 *   everyone else.
 * - Missing fields (legacy documents) default to visible.
 */
export function canSeeVisitorList(
  profile: ProfileVisibilityLike | null | undefined,
  viewer?: ProfileVisitViewer,
): boolean {
  if (!profile || typeof profile !== "object") return false;

  const viewerId = normalizeViewerId(viewer);
  const profileId = profileIdOf(profile);
  if (viewerId && profileId && viewerId === profileId) return true;

  if (profile.privacySettings?.isProfilePrivate === true) return false;
  if (profile.privacySettings?.showVisitors === false) return false;
  return true;
}

/**
 * Filter to public visits, sort newest first and keep only the newest
 * visit per visitor. No limit applied — callers that need to backfill
 * slots after dropping deleted/banned users use this directly.
 *
 * When `profileId` is given, visits carrying a *different* profileId are
 * excluded; visits without one are treated as belonging to the scoped
 * list (server queries are always scoped, fixtures may omit the field).
 */
export function dedupePublicVisits(
  visits: readonly ProfileVisitLike[] | null | undefined,
  profileId?: unknown,
): ProfileVisitLike[] {
  if (!Array.isArray(visits)) return [];
  const scopedProfileId = toIdString(profileId);

  const candidates = visits.filter((visit) => {
    if (!isVisitPublic(visit)) return false;
    if (scopedProfileId) {
      const ownProfileId = toIdString(visit.profileId);
      if (ownProfileId && ownProfileId !== scopedProfileId) return false;
    }
    return true;
  });

  const sorted = [...candidates].sort(
    (a, b) => (visitTime(b.visitedAt) ?? 0) - (visitTime(a.visitedAt) ?? 0),
  );

  const seen = new Set<string>();
  const result: ProfileVisitLike[] = [];
  for (const visit of sorted) {
    const visitorId = toIdString(visit.visitorId);
    if (!visitorId || seen.has(visitorId)) continue;
    seen.add(visitorId);
    result.push(visit);
  }
  return result;
}

/**
 * The public selection: newest public visit per visitor, newest first,
 * hard-capped at {@link PUBLIC_VISITOR_LIMIT}. An explicit `limit` can
 * only lower the cap, never raise it.
 */
export function selectPublicVisitors(
  visits: readonly ProfileVisitLike[] | null | undefined,
  options?: { limit?: number; profileId?: unknown },
): ProfileVisitLike[] {
  let limit = PUBLIC_VISITOR_LIMIT;
  if (options?.limit !== undefined && options.limit !== null) {
    const parsed = Math.floor(Number(options.limit));
    limit = Number.isFinite(parsed) ? parsed : PUBLIC_VISITOR_LIMIT;
  }
  const effective = Math.max(0, Math.min(limit, PUBLIC_VISITOR_LIMIT));
  if (effective === 0) return [];
  return dedupePublicVisits(visits, options?.profileId).slice(0, effective);
}

/**
 * Project a joined visitor user onto the public visitor shape.
 *
 * Reuses `toPublicAuthor` from `@/lib/public-post` so premium state,
 * nickname style and avatar frame normalisation stay identical to every
 * other public surface; the banner/font fields are dropped. Returns
 * `null` for a missing user, a missing/blank username, or a banned
 * account — an anonymous fallback identity is never invented here.
 */
export function sanitizeVisitorForPublic(
  user: VisitorUserLike | null | undefined,
  visitedAt?: Date | string | number | null,
): PublicVisitor | null {
  if (!user || typeof user !== "object") return null;
  if (user.role === "banned") return null;
  if (typeof user.username !== "string" || !user.username.trim()) return null;

  const author = toPublicAuthor(user);
  const time = visitTime(visitedAt);

  return {
    username: author.username,
    avatar: author.avatar,
    role: author.role,
    isPremium: author.isPremium,
    nicknameStyle: author.nicknameStyle,
    avatarFrame: author.avatarFrame,
    visitedAt: time === null ? null : new Date(time).toISOString(),
  };
}

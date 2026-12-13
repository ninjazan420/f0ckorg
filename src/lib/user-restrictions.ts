/**
 * Time-boxed moderation pipelines (upload suspension, comment ban).
 *
 * Everything in this file is pure — no mongoose, no `next/*`, no filesystem —
 * so the rules can be unit-tested without a database and imported by both the
 * server routes and the client moderation panel.
 *
 * Storage model (see `moderation` in `src/models/User.ts`):
 *   `uploadBanUntil`  Date | null  → future date = suspended
 *   `uploadBanPermanent` boolean   → true = no expiry (the date is a sentinel)
 *   `commentBanUntil` / `commentBanPermanent` → same for comments
 *
 * A legacy document without these fields reads as "not restricted", so no
 * migration is needed.
 */

/** Sentinel end date used when a restriction never expires (year 9999). */
export const PERMANENT_RESTRICTION_UNTIL = new Date("9999-12-31T23:59:59.999Z");

/** The two pipelines that can be restricted independently. */
export type RestrictionKind = "uploads" | "comments";

export const RESTRICTION_KINDS: RestrictionKind[] = ["uploads", "comments"];

/** Presets offered by the UI and accepted by the restrictions endpoint. */
export type RestrictionDuration = "1d" | "7d" | "30d" | "permanent";

export const RESTRICTION_DURATIONS: RestrictionDuration[] = [
  "1d",
  "7d",
  "30d",
  "permanent",
];

const DAY_MS = 24 * 60 * 60 * 1000;

/** Day counts for the timed presets (`permanent` is handled separately). */
export const RESTRICTION_DURATION_DAYS: Record<"1d" | "7d" | "30d", number> = {
  "1d": 1,
  "7d": 7,
  "30d": 30,
};

export function isRestrictionDuration(
  value: unknown,
): value is RestrictionDuration {
  return (
    typeof value === "string" &&
    (RESTRICTION_DURATIONS as string[]).includes(value)
  );
}

export type RestrictionPlan =
  | {
      ok: true;
      /** Absolute end instant (sentinel year 9999 when permanent). */
      until: Date;
      /** True when the restriction has no real expiry. */
      permanent: boolean;
      /** Label written to the ModLog entry. */
      label: string;
    }
  | { ok: false; error: string };

/**
 * Turns a duration preset into the absolute end instant to store.
 * Unknown / missing durations are rejected loudly — never guessed.
 */
export function planRestriction(
  duration: unknown,
  now: number = Date.now(),
): RestrictionPlan {
  if (!isRestrictionDuration(duration)) {
    return {
      ok: false,
      error: 'Invalid duration. Use "1d", "7d", "30d" or "permanent".',
    };
  }

  if (duration === "permanent") {
    return {
      ok: true,
      until: new Date(PERMANENT_RESTRICTION_UNTIL.getTime()),
      permanent: true,
      label: "permanent",
    };
  }

  const days = RESTRICTION_DURATION_DAYS[duration];
  return {
    ok: true,
    until: new Date(now + days * DAY_MS),
    permanent: false,
    label: duration,
  };
}

/** State of one restriction pipeline, in a JSON-friendly shape. */
export interface RestrictionStatus {
  /** True only while the restriction must actually be enforced. */
  active: boolean;
  /** True when the restriction has no expiry. */
  permanent: boolean;
  /** ISO end instant, or `null` when inactive or permanent. */
  until: string | null;
}

export const INACTIVE_RESTRICTION: RestrictionStatus = {
  active: false,
  permanent: false,
  until: null,
};

/** Raw stored fields of one pipeline (a subset of the `moderation` doc). */
export interface RestrictionFields {
  until?: Date | string | null;
  permanent?: boolean | null;
}

/** Date|string → epoch ms, or null when missing/unparsable. */
export function restrictionTimestamp(value: unknown): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "string" || typeof value === "number") {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/**
 * Reads one stored restriction pair into a status object.
 *
 * - permanent flag → active, no end date reported
 * - end date in the future → active until that date
 * - end date in the past / unparsable → inactive (the restriction expired)
 */
export function normalizeRestriction(
  fields: RestrictionFields | null | undefined,
  now: number = Date.now(),
): RestrictionStatus {
  if (!fields) return INACTIVE_RESTRICTION;

  const permanent = fields.permanent === true;
  const untilMs = restrictionTimestamp(fields.until);

  if (permanent) {
    return { active: true, permanent: true, until: null };
  }

  if (untilMs !== null && untilMs > now) {
    return {
      active: true,
      permanent: false,
      until: new Date(untilMs).toISOString(),
    };
  }

  return INACTIVE_RESTRICTION;
}

/** Stored field names per pipeline, so routes never hand-build paths. */
export const RESTRICTION_FIELDS: Record<
  RestrictionKind,
  { until: string; permanent: string; reason: string; by: string; setAt: string }
> = {
  uploads: {
    until: "uploadBanUntil",
    permanent: "uploadBanPermanent",
    reason: "uploadBanReason",
    by: "uploadBanBy",
    setAt: "uploadBanSetAt",
  },
  comments: {
    until: "commentBanUntil",
    permanent: "commentBanPermanent",
    reason: "commentBanReason",
    by: "commentBanBy",
    setAt: "commentBanSetAt",
  },
};

/** Minimal shape of the `moderation` sub-document this module reads. */
export interface ModerationRestrictionState {
  uploadBanUntil?: Date | string | null;
  uploadBanPermanent?: boolean | null;
  commentBanUntil?: Date | string | null;
  commentBanPermanent?: boolean | null;
}

/** Current status of one pipeline, read straight off a user document. */
export function readRestriction(
  moderation: ModerationRestrictionState | null | undefined,
  kind: RestrictionKind,
  now: number = Date.now(),
): RestrictionStatus {
  if (!moderation) return INACTIVE_RESTRICTION;

  if (kind === "uploads") {
    return normalizeRestriction(
      {
        until: moderation.uploadBanUntil ?? null,
        permanent: moderation.uploadBanPermanent ?? false,
      },
      now,
    );
  }

  return normalizeRestriction(
    {
      until: moderation.commentBanUntil ?? null,
      permanent: moderation.commentBanPermanent ?? false,
    },
    now,
  );
}

/** Both pipelines at once — the shape the GET endpoint returns. */
export function readAllRestrictions(
  moderation: ModerationRestrictionState | null | undefined,
  now: number = Date.now(),
): Record<RestrictionKind, RestrictionStatus> {
  return {
    uploads: readRestriction(moderation, "uploads", now),
    comments: readRestriction(moderation, "comments", now),
  };
}

/* ------------------------------------------------------------------------- */
/* Refusal payloads                                                           */
/* ------------------------------------------------------------------------- */

/** Machine-readable reason carried by the 403 response body. */
export type RestrictionErrorCode = "UPLOAD_SUSPENDED" | "COMMENT_BANNED";

export function restrictionErrorCode(
  kind: RestrictionKind,
): RestrictionErrorCode {
  return kind === "uploads" ? "UPLOAD_SUSPENDED" : "COMMENT_BANNED";
}

export interface RestrictionErrorBody {
  error: string;
  code: RestrictionErrorCode;
  /** ISO end instant, `null` when the restriction is permanent. */
  until: string | null;
  permanent: boolean;
}

/**
 * 403 body for a blocked write. The client only ever gets the end instant (or
 * "permanent") — never the internal reason, which stays in the ModLog.
 */
export function restrictionErrorBody(
  kind: RestrictionKind,
  status: RestrictionStatus,
): RestrictionErrorBody {
  const permanent = status.permanent || status.until === null;
  const what = kind === "uploads" ? "uploading" : "commenting";

  return {
    error: permanent
      ? `Your account is permanently blocked from ${what}.`
      : `Your account is blocked from ${what} until ${status.until}.`,
    code: restrictionErrorCode(kind),
    until: permanent ? null : status.until,
    permanent,
  };
}

/** Human-readable status line for the staff panel. */
export function describeRestriction(status: RestrictionStatus): string {
  if (!status.active) return "Not restricted";
  if (status.permanent) return "Permanently restricted";
  return `Suspended until ${status.until}`;
}

/* ------------------------------------------------------------------------- */
/* Staff hierarchy                                                            */
/* ------------------------------------------------------------------------- */

export const STAFF_ROLES = ["moderator", "admin"] as const;

export function isStaffRole(role: string | null | undefined): boolean {
  return role === "moderator" || role === "admin";
}

export interface ModerationActor {
  id?: string | null;
  role?: string | null;
}

export interface ModerationTarget {
  id?: string | null;
  role?: string | null;
}

export interface ModerationPermission {
  allowed: boolean;
  /** Why the action is refused, or `null` when it is allowed. */
  reason: string | null;
}

/**
 * Mirrors the server-side hierarchy of `/api/moderation/actions` so the panel
 * never offers an action that would come back as a 403:
 *   moderator → user, premium
 *   admin     → user, premium, moderator
 *   nobody    → admin accounts, own account
 * A `banned` account is a regular user that is currently locked out, so it is
 * handled like `user` (otherwise nobody could ever un-restrict it).
 */
export function canModerateUser(
  viewer: ModerationActor | null | undefined,
  target: ModerationTarget | null | undefined,
): ModerationPermission {
  const viewerRole = viewer?.role ?? null;

  if (!isStaffRole(viewerRole)) {
    return {
      allowed: false,
      reason: "Only moderators and admins can moderate accounts.",
    };
  }

  if (!viewer?.id || !target?.id) {
    return { allowed: false, reason: "Unknown account." };
  }

  if (String(viewer.id) === String(target.id)) {
    return {
      allowed: false,
      reason: "You cannot moderate your own account.",
    };
  }

  const targetRole = String(target.role || "user");
  if (targetRole === "admin") {
    return {
      allowed: false,
      reason: "Admin accounts cannot be moderated.",
    };
  }

  const targetClass = targetRole === "banned" ? "user" : targetRole;

  if (viewerRole === "admin") {
    if (["user", "premium", "moderator"].includes(targetClass)) {
      return { allowed: true, reason: null };
    }
  } else if (["user", "premium"].includes(targetClass)) {
    return { allowed: true, reason: null };
  }

  return {
    allowed: false,
    reason:
      viewerRole === "admin"
        ? "Admins can only act on user, premium and moderator accounts."
        : "Moderators can only act on regular user and premium accounts.",
  };
}

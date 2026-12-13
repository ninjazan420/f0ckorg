import mongoose from "mongoose";

import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import {
  evaluateUploadGate,
  INACTIVE_RESTRICTION,
  readAllRestrictions,
  readRestriction,
  type ModerationRestrictionState,
  type RestrictionKind,
  type RestrictionStatus,
  type UploadGateDecision,
} from "@/lib/user-restrictions";

/**
 * Database side of the time-boxed restriction pipelines. The rules themselves
 * live in `@/lib/user-restrictions` (pure, unit-tested); this module only
 * reads the `moderation` sub-document (and the `role`, for the coarse account
 * lock) of one user.
 */

/** The only fields these checks need — keeps the query (and the payload) small. */
const RESTRICTION_SELECT = "moderation role";

interface RestrictionContext {
  moderation: ModerationRestrictionState | null;
  role: string | null;
}

async function loadRestrictionContext(
  userId: string | null | undefined,
): Promise<RestrictionContext> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return { moderation: null, role: null };
  }

  await dbConnect();
  const user = await User.findById(userId)
    .select(RESTRICTION_SELECT)
    .lean<{
      moderation?: ModerationRestrictionState | null;
      role?: string | null;
    }>();

  return {
    moderation: user?.moderation ?? null,
    role: user?.role ?? null,
  };
}

async function loadModerationState(
  userId: string | null | undefined,
): Promise<ModerationRestrictionState | null> {
  const context = await loadRestrictionContext(userId);
  return context.moderation;
}

/**
 * Current state of one pipeline.
 *
 * A missing user or a storage hiccup yields "not restricted": uploads and
 * comments already require a working database for everything they write, so a
 * transient read failure must not present itself as a suspension. Nothing is
 * granted here that the rest of the request does not need anyway.
 */
export async function getActiveRestriction(
  userId: string | null | undefined,
  kind: RestrictionKind,
  now: number = Date.now(),
): Promise<RestrictionStatus> {
  try {
    const moderation = await loadModerationState(userId);
    if (!moderation) return INACTIVE_RESTRICTION;
    return readRestriction(moderation, kind, now);
  } catch (error) {
    console.warn(
      `[user-restrictions] Could not read the ${kind} restriction:`,
      error instanceof Error ? error.message : error,
    );
    return INACTIVE_RESTRICTION;
  }
}

/** Both pipelines for one user (used by the restrictions GET endpoint). */
export async function getUserRestrictions(
  userId: string,
  now: number = Date.now(),
): Promise<Record<RestrictionKind, RestrictionStatus>> {
  const moderation = await loadModerationState(userId);
  return readAllRestrictions(moderation, now);
}

/**
 * The full upload gate for one proven identity: `role: "banned"` and an
 * active upload suspension, decided from ONE database read so the two locks
 * can never disagree about which user document was current. The role is read
 * fresh here instead of trusting the session claim, which can lag behind a
 * ban that was applied mid-session.
 *
 * Fail-open mirrors `getActiveRestriction`: a caller with no identity is
 * allowed without a query (anonymous safe uploads stay open), and a storage
 * hiccup yields "allowed" — the upload itself still needs the database for
 * everything it writes, so it cannot succeed against a broken store anyway.
 */
export async function getUploadGate(
  userId: string | null | undefined,
  now: number = Date.now(),
): Promise<UploadGateDecision> {
  if (!userId) return { allowed: true };

  try {
    const context = await loadRestrictionContext(userId);
    return evaluateUploadGate({
      userId,
      role: context.role,
      moderation: context.moderation,
      now,
    });
  } catch (error) {
    console.warn(
      "[user-restrictions] Could not read the upload gate:",
      error instanceof Error ? error.message : error,
    );
    return { allowed: true };
  }
}

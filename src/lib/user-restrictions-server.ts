import mongoose from "mongoose";

import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import {
  INACTIVE_RESTRICTION,
  readAllRestrictions,
  readRestriction,
  type ModerationRestrictionState,
  type RestrictionKind,
  type RestrictionStatus,
} from "@/lib/user-restrictions";

/**
 * Database side of the time-boxed restriction pipelines. The rules themselves
 * live in `@/lib/user-restrictions` (pure, unit-tested); this module only
 * reads the `moderation` sub-document of one user.
 */

/** The only field these checks need — keeps the query (and the payload) small. */
const RESTRICTION_SELECT = "moderation";

async function loadModerationState(
  userId: string | null | undefined,
): Promise<ModerationRestrictionState | null> {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) return null;

  await dbConnect();
  const user = await User.findById(userId)
    .select(RESTRICTION_SELECT)
    .lean<{ moderation?: ModerationRestrictionState | null }>();

  return user?.moderation ?? null;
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
